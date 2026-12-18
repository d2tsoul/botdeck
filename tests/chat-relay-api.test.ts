import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { DB } from "@/db"
import * as schema from "@/db/schema"
// @ts-expect-error -- plain ESM chat-server module, no type declarations
import { createChatServer } from "../chat-server/server.mjs"

const tempDir = await vi.hoisted(async () => {
  const [fsMod, osMod, pathMod] = await Promise.all([
    import("node:fs"),
    import("node:os"),
    import("node:path"),
  ])
  return fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), "ghost-chat-relay-api-"))
})

function openTestDb(): { sqlite: Database.Database; db: DB } {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, {
    migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations"),
  })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | { sqlite: Database.Database; db: DB },
}))

vi.mock("@/db", () => ({
  get db() {
    current.conn ??= openTestDb()
    return current.conn.db
  },
  get sqlite() {
    current.conn ??= openTestDb()
    return current.conn.sqlite
  },
  DATA_DIR: tempDir,
  DB_PATH: ":memory:",
}))

const { getSetting } = await import("@/lib/config")
const { stopChatRelay } = await import("@/lib/chat-relay/bridge")
const { ChatRelayClient } = await import("@/lib/chat-relay/client")
const chatRelayRoute = await import("@/app/api/chat-relay/route")
const roomsRoute = await import("@/app/api/chat-relay/rooms/route")
const roomMessagesRoute =
  await import("@/app/api/chat-relay/rooms/[roomId]/messages/route")
const roomStreamRoute = await import("@/app/api/chat-relay/rooms/[roomId]/stream/route")
const relayMediaRoute = await import("@/app/api/chat-relay/media/[mediaId]/route")

const RELAY_ENV_KEYS = [
  "CHAT_RELAY_ENABLED",
  "CHAT_RELAY_URL",
  "CHAT_RELAY_TOKEN",
  "CHAT_RELAY_ROOM_IDS",
] as const

let savedEnv: Partial<Record<(typeof RELAY_ENV_KEYS)[number], string>> = {}
const cleanups: Array<() => Promise<void> | void> = []

async function startTempServer(options: { bootstrapSecret?: string } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-relay-api-srv-"))
  const server = createChatServer({
    port: 0,
    host: "127.0.0.1",
    dataDir,
    bootstrapSecret: options.bootstrapSecret ?? "",
    heartbeatIntervalMs: 60_000,
  })
  const started = await server.start()
  const close = async () => {
    await server.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
  cleanups.push(close)
  return { ...started, close, server }
}

function seedAgent(name = "Sia") {
  return current
    .conn!.db.insert(schema.agents)
    .values({
      name,
      role: "assistant",
      glyph: "S",
      model: "openai:gpt-5-mini",
      instructions: "Help the user.",
    })
    .returning()
    .get()
}

function postJson(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  savedEnv = {}
  for (const key of RELAY_ENV_KEYS) {
    savedEnv[key] = process.env[key]
    delete process.env[key]
  }
  current.conn?.sqlite.close()
  current.conn = openTestDb()
})

afterEach(async () => {
  await stopChatRelay()
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    if (fn) await fn()
  }
  for (const key of RELAY_ENV_KEYS) {
    if (savedEnv[key] === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = savedEnv[key]
    }
  }
})

afterAll(() => {
  current.conn?.sqlite.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

describe("/api/chat-relay bootstrap, configure, disconnect & token non-leakage", () => {
  it("bootstraps a relay server, persists token server-side, never leaks raw token, and supports configure + disconnect", async () => {
    const srv = await startTempServer({ bootstrapSecret: "boot-sec-123" })

    // Initial GET: unconfigured & disabled
    const initRes = await chatRelayRoute.GET()
    expect(initRes.status).toBe(200)
    const initJson = (await initRes.json()) as {
      configured: boolean
      enabled: boolean
      connected: boolean
      token: { set: boolean; value: string | null }
    }
    expect(initJson.configured).toBe(false)
    expect(initJson.enabled).toBe(false)
    expect(initJson.connected).toBe(false)
    expect(initJson.token.set).toBe(false)

    // Bootstrap action stores token strictly server-side and never returns it raw
    const bootRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "bootstrap",
        serverUrl: `${srv.url}/`,
        handle: "alice",
        displayName: "Alice",
        bootstrapSecret: "boot-sec-123",
      })
    )
    expect(bootRes.status).toBe(201)
    const bootText = await bootRes.text()
    const rawToken = getSetting("chatRelay.token")
    expect(rawToken).toBeTruthy()
    expect(rawToken).toMatch(/^ghost_relay_/)
    expect(bootText).not.toContain(rawToken!)

    const bootJson = JSON.parse(bootText) as {
      user: { handle: string; displayName: string; role: string }
      status: {
        configured: boolean
        enabled: boolean
        serverUrl: string
        token: { set: boolean; value: string }
      }
    }
    expect(bootJson.user.handle).toBe("alice")
    expect(bootJson.user.role).toBe("owner")
    expect(bootJson.status.configured).toBe(true)
    expect(bootJson.status.enabled).toBe(true)
    expect(bootJson.status.serverUrl).toBe(srv.url)
    expect(bootJson.status.token.set).toBe(true)
    expect(bootJson.status.token.value).not.toBe(rawToken)

    // Create a room with a local agent seeded -> auto-syncs bridge & registers local bot
    seedAgent("Sia")
    const roomRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "create-room",
        name: "General",
      })
    )
    expect(roomRes.status).toBe(201)
    const roomText = await roomRes.text()
    expect(roomText).not.toContain(rawToken!)
    const roomJson = JSON.parse(roomText) as {
      room: { id: string; name: string }
      status: {
        connected: boolean
        enabled: boolean
        roomIds: string[]
        status: { bots: Array<{ handle: string; roomId: string }> }
      }
    }
    expect(roomJson.room.name).toBe("General")
    expect(roomJson.status.connected).toBe(true)
    expect(roomJson.status.enabled).toBe(true)
    expect(roomJson.status.roomIds).toEqual([roomJson.room.id])
    expect(roomJson.status.status.bots).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ handle: "sia", roomId: roomJson.room.id }),
      ])
    )

    // Configure action verifies /api/me, keeps existing token when omitted, and never leaks raw token
    const configRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "configure",
        serverUrl: `${srv.url}/`,
        enabled: true,
      })
    )
    expect(configRes.status).toBe(200)
    const configText = await configRes.text()
    expect(configText).not.toContain(rawToken!)
    const configJson = JSON.parse(configText) as {
      configured: boolean
      enabled: boolean
      healthy: boolean
      me: { handle: string } | null
    }
    expect(configJson.configured).toBe(true)
    expect(configJson.enabled).toBe(true)
    expect(configJson.healthy).toBe(true)
    expect(configJson.me?.handle).toBe("alice")

    // Sync enabled=false persists chatRelay.enabled="0" and stops bridge
    const pauseRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "sync",
        enabled: false,
      })
    )
    expect(pauseRes.status).toBe(200)
    const pauseJson = (await pauseRes.json()) as {
      enabled: boolean
      connected: boolean
    }
    expect(pauseJson.enabled).toBe(false)
    expect(pauseJson.connected).toBe(false)
    expect(getSetting("chatRelay.enabled")).toBe("0")

    // Disconnect without clearCredentials stops bridge & keeps credentials
    const softDisconnectRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "disconnect",
      })
    )
    expect(softDisconnectRes.status).toBe(200)
    const softJson = (await softDisconnectRes.json()) as {
      configured: boolean
      enabled: boolean
      connected: boolean
    }
    expect(softJson.configured).toBe(true)
    expect(softJson.enabled).toBe(false)
    expect(softJson.connected).toBe(false)

    // Disconnect with clearCredentials clears serverUrl, token, and roomIds
    const hardDisconnectRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "disconnect",
        clearCredentials: true,
      })
    )
    expect(hardDisconnectRes.status).toBe(200)
    const hardJson = (await hardDisconnectRes.json()) as {
      configured: boolean
      enabled: boolean
      serverUrl: string | null
      roomIds: string[]
      token: { set: boolean }
    }
    expect(hardJson.configured).toBe(false)
    expect(hardJson.enabled).toBe(false)
    expect(hardJson.serverUrl).toBeNull()
    expect(hardJson.roomIds).toEqual([])
    expect(hardJson.token.set).toBe(false)
    expect(getSetting("chatRelay.token")).toBeUndefined()
    expect(getSetting("chatRelay.serverUrl")).toBeUndefined()
    expect(getSetting("chatRelay.roomIds")).toBeUndefined()
  })

  it("joins via a full invite URL in join-invite, auto-syncs, and never leaks raw token", async () => {
    const srv = await startTempServer()
    const owner = new ChatRelayClient({ serverUrl: srv.url })
    await owner.bootstrap({ handle: "owner", displayName: "Owner" })
    const room = await owner.createRoom("Invite Room")
    const { joinUrl } = await owner.createInvite(room.id)

    seedAgent("Nova")

    const joinRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "join-invite",
        code: joinUrl,
        handle: "bob",
      })
    )
    expect(joinRes.status).toBe(200)
    const joinText = await joinRes.text()
    const storedToken = getSetting("chatRelay.token")
    expect(storedToken).toBeTruthy()
    expect(joinText).not.toContain(storedToken!)

    const joinJson = JSON.parse(joinText) as {
      user: { handle: string; displayName: string }
      room: { id: string }
      status: { connected: boolean; enabled: boolean; roomIds: string[] }
    }
    expect(joinJson.user.handle).toBe("bob")
    expect(joinJson.user.displayName).toBe("bob")
    expect(joinJson.room.id).toBe(room.id)
    expect(joinJson.status.connected).toBe(true)
    expect(joinJson.status.enabled).toBe(true)
    expect(joinJson.status.roomIds).toContain(room.id)
  })
})

describe("/api/chat-relay/rooms, messages & stream routes", () => {
  it("returns unconfigured state, live rooms list, and degrades gracefully when server is unreachable", async () => {
    // Unconfigured
    const unconfRes = await roomsRoute.GET()
    expect(unconfRes.status).toBe(200)
    expect(await unconfRes.json()).toEqual({
      configured: false,
      connected: false,
      me: null,
      rooms: [],
      bridgedRoomIds: [],
    })

    // Configure against live server
    const srv = await startTempServer()
    await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "bootstrap",
        serverUrl: srv.url,
        handle: "alice",
        displayName: "Alice",
      })
    )
    const createRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "create-room",
        name: "Design Review",
      })
    )
    const { room } = (await createRes.json()) as { room: { id: string } }
    const rawToken = getSetting("chatRelay.token")!

    const liveRes = await roomsRoute.GET()
    expect(liveRes.status).toBe(200)
    const liveText = await liveRes.text()
    expect(liveText).not.toContain(rawToken)
    const liveJson = JSON.parse(liveText) as {
      configured: boolean
      connected: boolean
      me: { handle: string } | null
      rooms: Array<{ id: string; name: string }>
      bridgedRoomIds: string[]
    }
    expect(liveJson.configured).toBe(true)
    expect(liveJson.connected).toBe(true)
    expect(liveJson.me?.handle).toBe("alice")
    expect(liveJson.rooms).toHaveLength(1)
    expect(liveJson.rooms[0].id).toBe(room.id)
    expect(liveJson.bridgedRoomIds).toEqual([room.id])

    // Shut down server -> graceful HTTP 200 with error string
    await stopChatRelay()
    await srv.close()

    const downRes = await roomsRoute.GET()
    expect(downRes.status).toBe(200)
    const downText = await downRes.text()
    expect(downText).not.toContain(rawToken)
    const downJson = JSON.parse(downText) as {
      configured: boolean
      connected: boolean
      me: null
      rooms: unknown[]
      bridgedRoomIds: string[]
      error?: string
    }
    expect(downJson.configured).toBe(true)
    expect(downJson.connected).toBe(false)
    expect(downJson.me).toBeNull()
    expect(downJson.rooms).toEqual([])
    expect(downJson.bridgedRoomIds).toEqual([room.id])
    expect(typeof downJson.error).toBe("string")
    expect(downJson.error!.length).toBeGreaterThan(0)
  })

  it("supports GET/POST /api/chat-relay/rooms/[roomId]/messages with includeRoom and replyToId", async () => {
    const srv = await startTempServer()
    await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "bootstrap",
        serverUrl: srv.url,
        handle: "alice",
        displayName: "Alice",
      })
    )
    const createRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "create-room",
        name: "War Room",
        autoSync: false,
      })
    )
    const { room } = (await createRes.json()) as { room: { id: string } }
    const rawToken = getSetting("chatRelay.token")!
    const ctx = { params: Promise.resolve({ roomId: room.id }) }

    // Reject empty text
    const badRes = await roomMessagesRoute.POST(
      postJson(`http://127.0.0.1:6796/api/chat-relay/rooms/${room.id}/messages`, {
        text: "   ",
      }),
      ctx
    )
    expect(badRes.status).toBe(400)

    // Send two messages (second replying to first)
    const m1Res = await roomMessagesRoute.POST(
      postJson(`http://127.0.0.1:6796/api/chat-relay/rooms/${room.id}/messages`, {
        text: "Hello everyone!",
      }),
      ctx
    )
    expect(m1Res.status).toBe(201)
    const m1Text = await m1Res.text()
    expect(m1Text).not.toContain(rawToken)
    const m1Json = JSON.parse(m1Text) as {
      message: { id: string; seq: number; text: string; senderType: string }
    }
    expect(m1Json.message.text).toBe("Hello everyone!")
    expect(m1Json.message.senderType).toBe("human")

    const m2Res = await roomMessagesRoute.POST(
      postJson(`http://127.0.0.1:6796/api/chat-relay/rooms/${room.id}/messages`, {
        text: "Replying to myself",
        replyToId: m1Json.message.id,
      }),
      ctx
    )
    expect(m2Res.status).toBe(201)
    const m2Json = (await m2Res.json()) as {
      message: { id: string; seq: number; replyToId: string | null }
    }
    expect(m2Json.message.replyToId).toBe(m1Json.message.id)

    // GET with includeRoom=1
    const listRes = await roomMessagesRoute.GET(
      new Request(
        `http://127.0.0.1:6796/api/chat-relay/rooms/${room.id}/messages?afterSeq=0&limit=50&includeRoom=1`
      ),
      ctx
    )
    expect(listRes.status).toBe(200)
    const listText = await listRes.text()
    expect(listText).not.toContain(rawToken)
    const listJson = JSON.parse(listText) as {
      messages: Array<{ id: string; seq: number }>
      lastSeq: number
      room: { id: string; name: string } | null
      me: { handle: string } | null
    }
    expect(listJson.messages).toHaveLength(2)
    expect(listJson.lastSeq).toBe(m2Json.message.seq)
    expect(listJson.room?.id).toBe(room.id)
    expect(listJson.me?.handle).toBe("alice")

    // GET with afterSeq filtering
    const deltaRes = await roomMessagesRoute.GET(
      new Request(
        `http://127.0.0.1:6796/api/chat-relay/rooms/${room.id}/messages?afterSeq=${m1Json.message.seq}`
      ),
      ctx
    )
    expect(deltaRes.status).toBe(200)
    const deltaJson = (await deltaRes.json()) as {
      messages: Array<{ id: string }>
      room?: unknown
    }
    expect(deltaJson.messages.map((m) => m.id)).toEqual([m2Json.message.id])
    expect(deltaJson.room).toBeUndefined()
  })

  it("streams live room events over SSE and closes WebSocket cleanly on abort", async () => {
    const srv = await startTempServer()
    await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "bootstrap",
        serverUrl: srv.url,
        handle: "alice",
        displayName: "Alice",
      })
    )
    const createRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "create-room",
        name: "Live SSE Room",
        autoSync: false,
      })
    )
    const { room } = (await createRes.json()) as { room: { id: string } }
    const rawToken = getSetting("chatRelay.token")!
    const ctx = { params: Promise.resolve({ roomId: room.id }) }

    const abortController = new AbortController()
    const sseRes = await roomStreamRoute.GET(
      new Request(`http://127.0.0.1:6796/api/chat-relay/rooms/${room.id}/stream`, {
        signal: abortController.signal,
      }),
      ctx
    )
    expect(sseRes.status).toBe(200)
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream")

    const reader = sseRes.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    const events: Array<{ type: string; [key: string]: unknown }> = []

    async function readUntil(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
      const deadline = Date.now() + timeoutMs
      while (!predicate()) {
        if (Date.now() > deadline) {
          throw new Error(
            `Timed out waiting for SSE events. Received: ${JSON.stringify(events)}`
          )
        }
        const chunk = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("SSE read timeout")), 2_000)
          ),
        ])
        if (chunk.done) break
        const decoded = decoder.decode(chunk.value, { stream: true })
        expect(decoded).not.toContain(rawToken)
        buffer += decoded
        const frames = buffer.split("\n\n")
        buffer = frames.pop() ?? ""
        for (const frame of frames) {
          for (const line of frame.split("\n")) {
            if (line.startsWith("data: ")) {
              events.push(JSON.parse(line.slice(6)))
            }
          }
        }
      }
    }

    await readUntil(
      () =>
        events.some((e) => e.type === "connected") &&
        events.some((e) => e.type === "subscribed")
    )

    // Send a live message through the messages POST route and verify SSE delivers it
    await roomMessagesRoute.POST(
      postJson(`http://127.0.0.1:6796/api/chat-relay/rooms/${room.id}/messages`, {
        text: "Live via SSE!",
      }),
      ctx
    )

    await readUntil(() =>
      events.some(
        (e) =>
          e.type === "message" &&
          (e.message as { text?: string })?.text === "Live via SSE!"
      )
    )

    // Abort request -> stream ends cleanly
    abortController.abort()
    const end = await reader.read()
    expect(end.done).toBe(true)
  })

  it("uploads local bot avatars during sync and proxies relay media safely without leaking token", async () => {
    const srv = await startTempServer()
    await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "bootstrap",
        serverUrl: srv.url,
        handle: "alice",
        displayName: "Alice",
      })
    )
    const rawToken = getSetting("chatRelay.token")!

    const uploadsDir = path.join(tempDir, "uploads")
    fs.mkdirSync(uploadsDir, { recursive: true })
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5,
    ])
    fs.writeFileSync(path.join(uploadsDir, "sia-avatar.png"), pngBytes)

    current
      .conn!.db.insert(schema.agents)
      .values({
        name: "Sia",
        role: "assistant",
        glyph: "sia-glyph",
        model: "openai:gpt-5-mini",
        instructions: "Help.",
        avatarUrl: "/api/media/uploads/sia-avatar.png",
      })
      .run()

    const createRes = await chatRelayRoute.POST(
      postJson("http://127.0.0.1:6796/api/chat-relay", {
        action: "create-room",
        name: "Avatar Sync Room",
      })
    )
    expect(createRes.status).toBe(201)
    const createJson = (await createRes.json()) as {
      room: { id: string }
      status: {
        status: {
          bots: Array<{
            handle: string
            avatarMediaId?: string | null
            avatarUrl?: string | null
          }>
        }
      }
    }
    const syncedBot = createJson.status.status.bots.find((b) => b.handle === "sia")
    expect(syncedBot?.avatarMediaId).toMatch(/^med_[a-f0-9]+$/)
    expect(syncedBot?.avatarUrl).toBe(`/api/media/${syncedBot!.avatarMediaId}`)

    // Proxy serves image inline with nosniff and exact bytes
    const proxyRes = await relayMediaRoute.GET(
      new Request(
        `http://127.0.0.1:6796/api/chat-relay/media/${syncedBot!.avatarMediaId}`
      ),
      { params: Promise.resolve({ mediaId: syncedBot!.avatarMediaId! }) }
    )
    expect(proxyRes.status).toBe(200)
    expect(proxyRes.headers.get("content-type")).toBe("image/png")
    expect(proxyRes.headers.get("content-disposition")).toContain("inline")
    expect(proxyRes.headers.get("x-content-type-options")).toBe("nosniff")
    const proxiedBytes = Buffer.from(await proxyRes.arrayBuffer())
    expect(proxiedBytes.equals(pngBytes)).toBe(true)

    // Invalid mediaId rejected with 400
    const badRes = await relayMediaRoute.GET(
      new Request("http://127.0.0.1:6796/api/chat-relay/media/not-valid"),
      { params: Promise.resolve({ mediaId: "not-valid" }) }
    )
    expect(badRes.status).toBe(400)

    // Non-image media forced to attachment + octet-stream, never leaking token
    const client = new ChatRelayClient({ serverUrl: srv.url, token: rawToken })
    const svg = await client.uploadMedia(createJson.room.id, {
      filename: "x.svg",
      mediaType: "image/svg+xml",
      data: Buffer.from("<svg><script>alert(1)</script></svg>"),
    })
    const svgProxyRes = await relayMediaRoute.GET(
      new Request(`http://127.0.0.1:6796/api/chat-relay/media/${svg.id}`),
      { params: Promise.resolve({ mediaId: svg.id }) }
    )
    expect(svgProxyRes.status).toBe(200)
    expect(svgProxyRes.headers.get("content-type")).toBe("application/octet-stream")
    expect(svgProxyRes.headers.get("content-disposition")).toContain("attachment")
    expect(await svgProxyRes.text()).not.toContain(rawToken)
  })
})

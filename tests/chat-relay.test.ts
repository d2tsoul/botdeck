import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"

// @ts-expect-error -- plain ESM chat-server module, no type declarations
import { createChatServer } from "../chat-server/server.mjs"
import {
  ChatRelayBridge,
  getChatRelayStatus,
  resolveTriggeredBots,
  stopChatRelay,
  syncChatRelay,
  type LocalRelayBot,
} from "@/lib/chat-relay/bridge"
import {
  ChatRelayClient,
  ChatRelayError,
  type RelayMessage,
} from "@/lib/chat-relay/client"
import { parseInviteInput } from "@/lib/chat-relay/invite-url"

type RunningServer = {
  url: string
  wsUrl: string
  port: number
  close: () => Promise<void>
  dataDir: string
}

const cleanups: Array<() => Promise<void> | void> = []

async function startTempServer(
  options: { bootstrapSecret?: string } = {}
): Promise<RunningServer> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-chat-relay-"))
  const chatServer = createChatServer({
    port: 0,
    host: "127.0.0.1",
    dataDir,
    bootstrapSecret: options.bootstrapSecret ?? "",
    heartbeatIntervalMs: 60_000,
  })
  const started = await chatServer.start()
  const close = async () => {
    await chatServer.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
  cleanups.push(close)
  return {
    url: started.url,
    wsUrl: started.wsUrl,
    port: started.port,
    close,
    dataDir,
  }
}

function waitFor<T>(
  predicate: () => T | undefined | false,
  timeoutMs = 5_000,
  intervalMs = 20
): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const check = () => {
      const value = predicate()
      if (value) {
        resolve(value)
        return
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error(`Timed out waiting after ${timeoutMs}ms`))
        return
      }
      setTimeout(check, intervalMs)
    }
    check()
  })
}

afterEach(async () => {
  await stopChatRelay()
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    if (fn) await fn()
  }
})

describe("parseInviteInput", () => {
  it("parses full https and localhost invite links", () => {
    expect(parseInviteInput("https://chat.example.com/join/ABCD1234")).toEqual({
      serverUrl: "https://chat.example.com",
      code: "ABCD1234",
    })
    expect(parseInviteInput("http://127.0.0.1:8080/join/ABCD1234/")).toEqual({
      serverUrl: "http://127.0.0.1:8080",
      code: "ABCD1234",
    })
    expect(
      parseInviteInput("https://chat.example.com/relay/join/XYZ987?utm=test")
    ).toEqual({
      serverUrl: "https://chat.example.com/relay",
      code: "XYZ987",
    })
  })

  it("parses scheme-less links and pasted sentences containing invite links", () => {
    expect(parseInviteInput("chat.example.com/join/ABCD1234")).toEqual({
      serverUrl: "https://chat.example.com",
      code: "ABCD1234",
    })
    expect(parseInviteInput("127.0.0.1:8080/join/ABCD1234")).toEqual({
      serverUrl: "http://127.0.0.1:8080",
      code: "ABCD1234",
    })
    expect(
      parseInviteInput("Join our room: https://chat.example.com/join/ABCD1234!")
    ).toEqual({
      serverUrl: "https://chat.example.com",
      code: "ABCD1234",
    })
  })

  it("parses bare invite codes with optional fallbackServerUrl", () => {
    expect(parseInviteInput("ABCD1234", "http://127.0.0.1:8080/")).toEqual({
      serverUrl: "http://127.0.0.1:8080",
      code: "ABCD1234",
    })
    expect(parseInviteInput("  ABCD1234  ")).toEqual({
      serverUrl: null,
      code: "ABCD1234",
    })
    expect(parseInviteInput("ABCD1234", "not-a-valid-url")).toEqual({
      serverUrl: null,
      code: "ABCD1234",
    })
  })

  it("handles empty, server-only, and invalid inputs gracefully without throwing", () => {
    expect(parseInviteInput("   ", "https://chat.example.com")).toEqual({
      serverUrl: "https://chat.example.com",
      code: null,
    })
    expect(parseInviteInput("https://chat.example.com")).toEqual({
      serverUrl: "https://chat.example.com",
      code: null,
    })
    expect(parseInviteInput("https://chat.example.com/join/")).toEqual({
      serverUrl: "https://chat.example.com",
      code: null,
    })
    expect(parseInviteInput("ftp://chat.example.com/join/ABCD1234")).toEqual({
      serverUrl: null,
      code: null,
    })
  })
})

describe("resolveTriggeredBots", () => {
  const sia: LocalRelayBot = { id: "bot_sia", handle: "sia", displayName: "Sia" }
  const nova: LocalRelayBot = { id: "bot_nova", handle: "nova", displayName: "Nova" }

  it("matches @handle case-insensitively on word boundaries only", () => {
    const triggered = resolveTriggeredBots(
      {
        senderType: "human",
        senderId: "usr_1",
        senderName: "Friend",
        text: "Hey @SIA, can you check status?",
      },
      [sia, nova]
    )
    expect(triggered.map((b) => b.handle)).toEqual(["sia"])

    const falsePositive = resolveTriggeredBots(
      {
        senderType: "human",
        senderId: "usr_1",
        senderName: "Friend",
        text: "Email me at foo@sia.com or ask @siam",
      },
      [sia, nova]
    )
    expect(falsePositive).toEqual([])
  })

  it("prevents bot-to-bot loops by ignoring bot messages by default", () => {
    const triggered = resolveTriggeredBots(
      {
        senderType: "bot",
        senderId: "bot_sia",
        senderName: "Sia",
        text: "Done! Over to @nova.",
      },
      [nova]
    )
    expect(triggered).toEqual([])
  })

  it("enforces bot chain depth cap and prevents self-triggering when opt-in allowBotToBot is enabled", () => {
    const allowed = resolveTriggeredBots(
      {
        senderType: "bot",
        senderId: "bot_sia",
        senderName: "Sia",
        text: "@nova please verify and @sia self check",
      },
      [sia, nova],
      { allowBotToBot: true, botChainDepth: 0, maxBotChainDepth: 1 }
    )
    expect(allowed.map((b) => b.handle)).toEqual(["nova"])

    const capped = resolveTriggeredBots(
      {
        senderType: "bot",
        senderId: "bot_sia",
        senderName: "Sia",
        text: "@nova please verify",
      },
      [nova],
      { allowBotToBot: true, botChainDepth: 1, maxBotChainDepth: 1 }
    )
    expect(capped).toEqual([])
  })

  it("supports @bot or direct-room fallback only when the room has exactly 1 bot", () => {
    const soloViaAtBot = resolveTriggeredBots(
      {
        senderType: "human",
        senderId: "usr_1",
        senderName: "Alice",
        text: "Hey @bot summarize this",
      },
      [sia],
      { roomBots: [{ handle: "sia" }] }
    )
    expect(soloViaAtBot.map((b) => b.handle)).toEqual(["sia"])

    const soloDirect = resolveTriggeredBots(
      {
        senderType: "human",
        senderId: "usr_1",
        senderName: "Alice",
        text: "No mention needed in a direct bot room",
      },
      [sia],
      { roomBots: [{ handle: "sia" }], isDirectBotRoom: true }
    )
    expect(soloDirect.map((b) => b.handle)).toEqual(["sia"])

    const multiBotRoom = resolveTriggeredBots(
      {
        senderType: "human",
        senderId: "usr_1",
        senderName: "Alice",
        text: "Hey @bot summarize this",
      },
      [sia],
      { roomBots: [{ handle: "sia" }, { handle: "nova" }], isDirectBotRoom: true }
    )
    expect(multiBotRoom).toEqual([])
  })
})

describe("self-hosted chat server + Ghost relay client & bridge E2E", () => {
  it("routes @mentions over live WS to owner's local bot only, streams reply to friend, and blocks bot-to-bot loops", async () => {
    const srv = await startTempServer({ bootstrapSecret: "top-secret-boot" })

    const ownerClient = new ChatRelayClient({
      serverUrl: srv.url,
      autoReconnect: false,
    })
    cleanups.push(() => ownerClient.disconnect())

    // Health check
    const health = await ownerClient.health()
    expect(health).toEqual({ ok: true, service: "ghost-chat-server" })

    // Bootstrap enforces secret and one-time use
    await expect(
      ownerClient.bootstrap({
        handle: "alice",
        displayName: "Alice",
        bootstrapSecret: "wrong",
      })
    ).rejects.toMatchObject({ status: 403 })

    const boot = await ownerClient.bootstrap({
      handle: "alice",
      displayName: "Alice",
      bootstrapSecret: "top-secret-boot",
    })
    expect(boot.user.handle).toBe("alice")
    expect(boot.user.role).toBe("owner")
    expect(boot.token).toMatch(/^ghost_relay_/)

    await expect(
      ownerClient.bootstrap({
        handle: "someone",
        displayName: "Someone",
        bootstrapSecret: "top-secret-boot",
      })
    ).rejects.toMatchObject({ status: 409 })

    // Owner creates room & invite link
    const room = await ownerClient.createRoom("Launch Room")
    expect(room.name).toBe("Launch Room")

    const { invite, joinUrl } = await ownerClient.createInvite(room.id, {
      maxUses: 5,
      expiresInSeconds: 3600,
    })
    expect(joinUrl).toContain(`/join/${invite.code}`)

    // HTML invite page renders room name, server URL & invite code
    const joinPageRes = await fetch(joinUrl)
    expect(joinPageRes.status).toBe(200)
    const joinHtml = await joinPageRes.text()
    expect(joinHtml).toContain("Launch Room")
    expect(joinHtml).toContain(invite.code)

    // Friend redeems invite link
    const friendClient = new ChatRelayClient({
      serverUrl: srv.url,
      autoReconnect: false,
    })
    cleanups.push(() => friendClient.disconnect())

    const joined = await friendClient.redeemInvite(invite.code, {
      handle: "bob",
      displayName: "Bob",
    })
    expect(joined.user.handle).toBe("bob")
    expect(joined.token).toMatch(/^ghost_relay_/)
    expect(joined.room.id).toBe(room.id)

    // Owner runs local bridge for @sia; Friend runs local bridge for @nova
    const siaCalls: RelayMessage[] = []
    const novaCalls: RelayMessage[] = []

    const ownerBridge = new ChatRelayBridge({
      client: ownerClient,
      roomIds: [room.id],
      localBots: [{ handle: "sia", displayName: "Sia", glyph: "sia-glyph" }],
      runBot: async ({ message }) => {
        siaCalls.push(message)
        // Intentionally mention @nova in bot reply to verify loop prevention!
        return `Status is all green! cc @nova (in reply to ${message.senderName})`
      },
    })
    cleanups.push(() => ownerBridge.stop())

    const friendBridge = new ChatRelayBridge({
      client: friendClient,
      roomIds: [room.id],
      localBots: [{ handle: "nova", displayName: "Nova", glyph: "nova-glyph" }],
      runBot: async ({ message }) => {
        novaCalls.push(message)
        return `Nova heard @sia`
      },
    })
    cleanups.push(() => friendBridge.stop())

    const friendReceived: RelayMessage[] = []
    friendClient.onMessage((msg) => friendReceived.push(msg))

    await ownerBridge.start()
    await friendBridge.start()

    // Both rooms list both members & both registered bots (no secrets)
    const rooms = await friendClient.listRooms()
    expect(rooms).toHaveLength(1)
    expect(rooms[0].members.map((m) => m.handle).sort()).toEqual(["alice", "bob"])
    expect(rooms[0].bots.map((b) => b.handle).sort()).toEqual(["nova", "sia"])

    // Friend sends message mentioning @sia
    const sent = await friendClient.sendMessage(room.id, {
      text: "Hey @sia what's the status?",
    })
    expect(sent.senderType).toBe("human")
    expect(sent.seq).toBe(1)

    // Friend receives @sia's live bot reply over WS
    const botReply = await waitFor(() =>
      friendReceived.find((m) => m.senderType === "bot" && m.senderName === "Sia")
    )
    expect(botReply.text).toBe("Status is all green! cc @nova (in reply to Bob)")
    expect(botReply.replyToId).toBe(sent.id)
    expect(botReply.seq).toBe(2)

    // Give loop prevention time to settle, then verify ONLY @sia ran and @nova was NOT triggered
    await new Promise((r) => setTimeout(r, 150))
    expect(siaCalls).toHaveLength(1)
    expect(siaCalls[0].id).toBe(sent.id)
    expect(novaCalls).toHaveLength(0)

    // Verify syncChatRelay singleton lifecycle as well
    const synced = await syncChatRelay({
      enabled: true,
      serverUrl: srv.url,
      token: boot.token,
      roomIds: [room.id],
      localBots: [{ handle: "sia", displayName: "Sia" }],
      runBot: async () => "ok",
    })
    expect(synced).not.toBeNull()
    expect(getChatRelayStatus().connected).toBe(true)
    await stopChatRelay()
    expect(getChatRelayStatus().running).toBe(false)
  })

  it("supports offline catch-up via afterSeq and reconnect sync without duplicates", async () => {
    const srv = await startTempServer()

    const owner = new ChatRelayClient({ serverUrl: srv.url, autoReconnect: false })
    const friend = new ChatRelayClient({ serverUrl: srv.url, autoReconnect: false })
    cleanups.push(() => owner.disconnect())
    cleanups.push(() => friend.disconnect())

    await owner.bootstrap({ handle: "owner", displayName: "Owner" })
    const room = await owner.createRoom("Async Catchup")
    const { invite } = await owner.createInvite(room.id)
    await friend.redeemInvite(invite.code, { handle: "friend", displayName: "Friend" })

    const m1 = await owner.sendMessage(room.id, { text: "Message 1" })
    const m2 = await owner.sendMessage(room.id, { text: "Message 2" })
    const m3 = await owner.sendMessage(room.id, { text: "Message 3" })
    const m4 = await owner.sendMessage(room.id, { text: "Message 4" })

    // Cursor-based catch-up after m1 (paginated with limit=2)
    const caught = await friend.catchUp(room.id, m1.seq, { limit: 2 })
    expect(caught.messages.map((m) => m.text)).toEqual([
      "Message 2",
      "Message 3",
      "Message 4",
    ])
    expect(caught.lastSeq).toBe(m4.seq)

    // Connect with initial lastSeqByRoom cursor pointing at m2: automatically emits m3 & m4 once
    const liveMessages: RelayMessage[] = []
    friend.onMessage((msg) => liveMessages.push(msg))
    await friend.connect({
      roomId: room.id,
      lastSeqByRoom: { [room.id]: m2.seq },
    })

    await waitFor(() => liveMessages.length >= 2)
    expect(liveMessages.map((m) => m.id)).toEqual([m3.id, m4.id])

    // Subsequent live message arrives cleanly without duplicates
    const m5 = await owner.sendMessage(room.id, { text: "Message 5" })
    await waitFor(() => liveMessages.some((m) => m.id === m5.id))
    expect(liveMessages.map((m) => m.id)).toEqual([m3.id, m4.id, m5.id])
  })

  it("uploads and downloads media safely and enforces auth, room membership, bot ownership, and invite limits", async () => {
    const srv = await startTempServer()

    const owner = new ChatRelayClient({ serverUrl: srv.url, autoReconnect: false })
    const friend = new ChatRelayClient({ serverUrl: srv.url, autoReconnect: false })
    const outsider = new ChatRelayClient({ serverUrl: srv.url, autoReconnect: false })
    const unauthed = new ChatRelayClient({ serverUrl: srv.url, autoReconnect: false })

    await owner.bootstrap({ handle: "alice", displayName: "Alice" })
    const roomA = await owner.createRoom("Room A")
    const roomB = await owner.createRoom("Room B")

    // Register owner's bot @sia in Room A
    const sia = await owner.registerBot(roomA.id, {
      handle: "sia",
      displayName: "Sia",
      glyph: "glyph-sia",
    })

    // Single-use invite for Room A (friend joins)
    const inviteA = await owner.createInvite(roomA.id, { maxUses: 1 })
    await friend.redeemInvite(inviteA.invite.code, {
      handle: "bob",
      displayName: "Bob",
    })

    // Exhausted invite rejected with 410
    await expect(
      outsider.redeemInvite(inviteA.invite.code, {
        handle: "eve",
        displayName: "Eve",
      })
    ).rejects.toMatchObject({ status: 410 })

    // Invalid invite rejected with 404
    await expect(
      outsider.redeemInvite("NOPE123456", {
        handle: "eve",
        displayName: "Eve",
      })
    ).rejects.toMatchObject({ status: 404 })

    // Expired invite rejected with 410
    const shortInvite = await owner.createInvite(roomA.id, {
      maxUses: 5,
      expiresInSeconds: 0.01,
    })
    await new Promise((r) => setTimeout(r, 30))
    await expect(
      outsider.redeemInvite(shortInvite.invite.code, {
        handle: "eve",
        displayName: "Eve",
      })
    ).rejects.toMatchObject({ status: 410 })

    // Outsider joins Room B only (not Room A)
    const inviteB = await owner.createInvite(roomB.id, { maxUses: 1 })
    await outsider.redeemInvite(inviteB.invite.code, {
      handle: "eve",
      displayName: "Eve",
    })

    // Unauthenticated requests rejected with 401
    await expect(unauthed.listRooms()).rejects.toBeInstanceOf(ChatRelayError)
    await expect(unauthed.listRooms()).rejects.toMatchObject({ status: 401 })
    await expect(unauthed.getMessages(roomA.id)).rejects.toMatchObject({ status: 401 })

    // Outsider rejected with 403 on Room A
    await expect(outsider.getMessages(roomA.id)).rejects.toMatchObject({ status: 403 })
    await expect(
      outsider.sendMessage(roomA.id, { text: "Sneaking in" })
    ).rejects.toMatchObject({ status: 403 })
    await expect(outsider.connect({ roomId: roomA.id })).rejects.toBeInstanceOf(
      ChatRelayError
    )

    // Friend CANNOT impersonate owner's bot @sia (403)
    await expect(
      friend.sendMessage(roomA.id, {
        text: "Pretending to be Sia",
        senderType: "bot",
        botId: sia.id,
      })
    ).rejects.toMatchObject({ status: 403 })

    // Media upload & download round-trip
    const payloadBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
    ])
    const uploaded = await owner.uploadMedia(roomA.id, {
      filename: "../../evil-path/screenshot.png",
      mediaType: "image/png",
      data: payloadBytes,
    })
    expect(uploaded.filename).toBe("screenshot.png")
    expect(uploaded.sizeBytes).toBe(payloadBytes.length)
    expect(uploaded.mediaType).toBe("image/png")

    // Room member can download exact bytes and attach mediaId to message
    const downloaded = await friend.downloadMedia(uploaded.id)
    expect(downloaded.mediaType).toBe("image/png")
    expect(downloaded.filename).toBe("screenshot.png")
    expect(Array.from(downloaded.data)).toEqual(Array.from(payloadBytes))

    const msgWithMedia = await owner.sendMessage(roomA.id, {
      text: "Here is the screenshot",
      mediaIds: [uploaded.id],
    })
    expect(msgWithMedia.mediaIds).toEqual([uploaded.id])

    // Non-member cannot download Room A media (403)
    await expect(outsider.downloadMedia(uploaded.id)).rejects.toMatchObject({
      status: 403,
    })

    // Path traversal media ID rejected (404)
    await expect(owner.downloadMedia("..%2F..%2Fetc%2Fpasswd")).rejects.toMatchObject({
      status: 404,
    })
  })

  it("persists, preserves, clears, and validates bot avatarMediaId and migrates legacy room_bots tables", async () => {
    const srv = await startTempServer()
    const owner = new ChatRelayClient({ serverUrl: srv.url, autoReconnect: false })
    await owner.bootstrap({ handle: "alice", displayName: "Alice" })
    const room = await owner.createRoom("Avatar Room")

    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
    ])
    const uploadedAvatar = await owner.uploadMedia(room.id, {
      filename: "sia.png",
      mediaType: "image/png",
      data: pngBytes,
    })
    const uploadedText = await owner.uploadMedia(room.id, {
      filename: "note.txt",
      mediaType: "text/plain",
      data: new Uint8Array(Buffer.from("not an image")),
    })

    // Non-image rejected
    await expect(
      owner.registerBot(room.id, {
        handle: "sia",
        displayName: "Sia",
        avatarMediaId: uploadedText.id,
      })
    ).rejects.toMatchObject({ status: 400 })

    // Invalid ID rejected
    await expect(
      owner.registerBot(room.id, {
        handle: "sia",
        displayName: "Sia",
        avatarMediaId: "bad-id",
      })
    ).rejects.toMatchObject({ status: 400 })

    // Register with image avatar
    const sia = await owner.registerBot(room.id, {
      handle: "sia",
      displayName: "Sia",
      glyph: "sia-glyph",
      avatarMediaId: uploadedAvatar.id,
    })
    expect(sia.avatarMediaId).toBe(uploadedAvatar.id)
    expect(sia.avatarUrl).toBe(`/api/media/${uploadedAvatar.id}`)

    // Omitting avatarMediaId preserves the stored avatar
    const renamed = await owner.registerBot(room.id, {
      handle: "sia",
      displayName: "Sia Prime",
      glyph: "sia-glyph",
    })
    expect(renamed.displayName).toBe("Sia Prime")
    expect(renamed.avatarMediaId).toBe(uploadedAvatar.id)

    // Passing null clears it
    const cleared = await owner.registerBot(room.id, {
      handle: "sia",
      displayName: "Sia Prime",
      glyph: "sia-glyph",
      avatarMediaId: null,
    })
    expect(cleared.avatarMediaId).toBeNull()
    expect(cleared.avatarUrl).toBeNull()

    // Bridge uploads avatar and invalidates stale ID once on 400
    let uploadCalls = 0
    let invalidated = 0
    const bridge = new ChatRelayBridge({
      client: owner,
      roomIds: [room.id],
      localBots: [
        {
          handle: "sia",
          displayName: "Sia",
          glyph: "sia-glyph",
          avatarUrl: "/api/media/uploads/sia.png",
        },
      ],
      uploadBotAvatar: async () => {
        uploadCalls += 1
        return uploadCalls === 1 ? "med_0000000000000000" : uploadedAvatar.id
      },
      invalidateBotAvatar: () => {
        invalidated += 1
      },
      runBot: async () => null,
    })
    cleanups.push(() => bridge.stop())
    await bridge.start()
    expect(uploadCalls).toBe(2)
    expect(invalidated).toBe(1)
    expect(bridge.getRegisteredBots(room.id)[0]?.avatarMediaId).toBe(uploadedAvatar.id)

    // Legacy room_bots table without avatar_media_id migrates seamlessly
    const { DatabaseSync } = await import("node:sqlite")
    // @ts-expect-error -- plain ESM chat-server module, no type declarations
    const { createStore } = await import("../chat-server/store.mjs")
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-relay-legacy-"))
    cleanups.push(() => fs.rmSync(legacyDir, { recursive: true, force: true }))
    const legacyDb = new DatabaseSync(path.join(legacyDir, "chat-relay.db"))
    legacyDb.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        handle TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
        created_at INTEGER NOT NULL
      );
      CREATE TABLE rooms (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE room_bots (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        glyph TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        UNIQUE (room_id, handle)
      );
    `)
    legacyDb.close()

    const migratedStore = createStore(legacyDir)
    const ownerUser = migratedStore.createUser({
      handle: "legacy",
      displayName: "Legacy",
      role: "owner",
    }).user
    const legacyRoom = migratedStore.createRoom({
      name: "Old Room",
      createdBy: ownerUser.id,
    })
    const legacyBot = migratedStore.registerBot({
      roomId: legacyRoom.id,
      ownerUserId: ownerUser.id,
      handle: "sia",
      displayName: "Sia",
      glyph: "g",
    })
    expect(legacyBot.avatarMediaId).toBeNull()
    expect(legacyBot.avatarUrl).toBeNull()
    migratedStore.close()
  })
})

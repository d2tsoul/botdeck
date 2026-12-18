import fs from "node:fs"
import path from "node:path"

import type { LanguageModel } from "ai"
import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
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
  return fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), "ghost-openbot-wiring-"))
})

function openTestDb(): { sqlite: Database.Database; db: DB } {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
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

const { insertBotMemory, updateMemoryContent } = await import("@/lib/memory")
const { writeBotAgentsMd } = await import("@/lib/agent/bot-workspace")
const { memoryPrompt, selectMemories } = await import("@/lib/agent/instructions")
const { computeThreadContext } = await import("@/lib/agent/context")
const { learnFromTurn, parseLearnResponse } = await import("@/lib/agent/learn")
const { agentTools, createMemoryTools } = await import("@/lib/agent/tools")
const { isLocalApiPath, LOCAL_API_PREFIXES } = await import("@/lib/local-api-token")
const { describeSetting, getSetting, setSetting } = await import("@/lib/config")
const { ChatRelayClient } = await import("@/lib/chat-relay/client")
const { stopChatRelay } = await import("@/lib/chat-relay/bridge")
const chatRelayRoute = await import("@/app/api/chat-relay/route")

const fakeModel = { specificationVersion: "v3" } as unknown as LanguageModel
const toolCtx = { toolCallId: "tc_1", messages: [], context: {} as never }

const cleanups: Array<() => Promise<void> | void> = []

const RELAY_ENV_KEYS = [
  "CHAT_RELAY_URL",
  "CHAT_RELAY_TOKEN",
  "CHAT_RELAY_ROOM_IDS",
] as const
let savedEnv: Partial<Record<(typeof RELAY_ENV_KEYS)[number], string>> = {}

beforeEach(() => {
  savedEnv = {}
  for (const key of RELAY_ENV_KEYS) {
    if (process.env[key] !== undefined) savedEnv[key] = process.env[key]
    delete process.env[key]
  }
  current.conn = openTestDb()
})

afterEach(async () => {
  await stopChatRelay()
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    if (fn) await fn()
  }
  current.conn?.sqlite.close()
  current.conn = null
  for (const key of RELAY_ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  // Remove any bot AGENTS.md created inside tempDir between tests
  fs.rmSync(path.join(tempDir, "bots"), { recursive: true, force: true })
})

afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true })
})

function seedAgent(name = "Nova") {
  return current
    .conn!.db.insert(schema.agents)
    .values({ name, role: "Assistant" })
    .returning()
    .get()
}

function seedThread(agentId: string) {
  return current.conn!.db.insert(schema.threads).values({ agentId }).returning().get()
}

describe("layered memory tier & AGENTS.md wiring", () => {
  it("supports optional tier in insertBotMemory and updateMemoryContent", () => {
    const database = current.conn!.db
    const agent = seedAgent()

    const essential = insertBotMemory(
      { agentId: agent.id, content: "Owner prefers concise answers" },
      database
    )
    expect(essential.tier).toBe("essential")

    const searchable = insertBotMemory(
      {
        agentId: agent.id,
        content: "Deployed staging cluster on eu-west-1 in May",
        tier: "searchable",
      },
      database
    )
    expect(searchable.tier).toBe("searchable")

    const promoted = updateMemoryContent(
      searchable.id,
      "Production cluster runs in eu-west-1",
      { agentId: agent.id, tier: "essential" },
      database
    )
    expect(promoted?.tier).toBe("essential")
    expect(promoted?.content).toBe("Production cluster runs in eu-west-1")
  })

  it("keeps essential memories always loaded in selectMemories and reserves searchable memories for memory_search", () => {
    const database = current.conn!.db
    const agent = seedAgent()

    const ess = insertBotMemory(
      {
        agentId: agent.id,
        content: "Always use TypeScript strict mode",
        tier: "essential",
      },
      database
    )
    const arch1 = insertBotMemory(
      {
        agentId: agent.id,
        content: "Legacy billing migration ran on SQLite 3.45",
        tier: "searchable",
      },
      database
    )
    const arch2 = insertBotMemory(
      {
        agentId: agent.id,
        content: "Old Redis cache key prefix was v1-alpha",
        tier: "searchable",
      },
      database
    )

    // Default selection loads essential only and reports searchableCount
    const defaultSel = selectMemories(agent.id, database)
    expect(defaultSel.selected.map((m) => m.id)).toEqual([ess.id])
    expect(defaultSel.dropped).toBe(0)
    expect(defaultSel.searchableCount).toBe(2)

    // includeSearchable: true includes searchable notes AFTER essential notes
    const expanded = selectMemories(agent.id, database, {
      query: "Redis billing",
      includeSearchable: true,
    })
    expect(expanded.selected[0].id).toBe(ess.id)
    expect(expanded.selected.map((m) => m.id)).toContain(arch1.id)
    expect(expanded.selected.map((m) => m.id)).toContain(arch2.id)
    expect(expanded.searchableCount).toBe(0)

    // memoryPrompt excludes searchable body text and adds a concise recall hint
    const prompt = memoryPrompt(agent.id, database)
    expect(prompt).toContain("Always use TypeScript strict mode")
    expect(prompt).not.toContain("Legacy billing migration")
    expect(prompt).not.toContain("v1-alpha")
    expect(prompt).toContain("2 older searchable memories")
    expect(prompt).toContain("memory_search")
  })

  it("appends bot AGENTS.md in memoryPrompt and accounts for its tokens in computeThreadContext", () => {
    const database = current.conn!.db
    const agent = seedAgent("Atlas")
    const thread = seedThread(agent.id)

    insertBotMemory(
      {
        agentId: agent.id,
        content: "Use pnpm for package management",
        tier: "essential",
      },
      database
    )

    const beforePrompt = memoryPrompt(agent.id, database)
    expect(beforePrompt).not.toContain("# Bot Workspace Notes (AGENTS.md)")
    const beforeSnapshot = computeThreadContext(thread.id, database)!

    writeBotAgentsMd(
      agent.id,
      "# Atlas Notes\n\nAlways run `npm run check` before opening a PR.\nPrefer small focused diffs."
    )

    const afterPrompt = memoryPrompt(agent.id, database)
    expect(afterPrompt).toContain("# Bot Workspace Notes (AGENTS.md)")
    expect(afterPrompt).toContain("Always run `npm run check` before opening a PR.")

    const afterSnapshot = computeThreadContext(thread.id, database)!
    expect(afterSnapshot.breakdown.memory).toBeGreaterThan(
      beforeSnapshot.breakdown.memory
    )
    expect(afterSnapshot.total).toBeGreaterThan(beforeSnapshot.total)
  })

  it("parses and persists optional tier in learnFromTurn", async () => {
    const database = current.conn!.db
    const agent = seedAgent("Learner")
    const thread = seedThread(agent.id)
    database
      .insert(schema.messages)
      .values({
        id: "u-1",
        threadId: thread.id,
        role: "user",
        parts: [{ type: "text", text: "Remember my project details" }],
      })
      .run()

    const parsed = parseLearnResponse(
      JSON.stringify({
        items: [
          { content: "Prefers dark theme", tier: "essential" },
          { content: "Demo repo lives under ~/sandbox/demo", tier: "searchable" },
        ],
      })
    )
    expect(parsed).toEqual([
      { content: "Prefers dark theme", tier: "essential" },
      { content: "Demo repo lives under ~/sandbox/demo", tier: "searchable" },
    ])

    await learnFromTurn({
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: "u-1",
      userText: "Remember my project details",
      replyText: "Saved.",
      modelSpec: "openai/gpt-test",
      via: "web",
      turnStatus: "completed",
      database,
      generate: vi.fn(async () => ({
        text: JSON.stringify({
          items: [
            { content: "Prefers dark theme" },
            { content: "Demo repo lives under ~/sandbox/demo", tier: "searchable" },
          ],
        }),
      })) as never,
      resolveModel: () => fakeModel,
      emitEvent: () => {},
    })

    const rows = database
      .select()
      .from(schema.memories)
      .where(eq(schema.memories.agentId, agent.id))
      .all()
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.content === "Prefers dark theme")?.tier).toBe("essential")
    expect(
      rows.find((r) => r.content === "Demo repo lives under ~/sandbox/demo")?.tier
    ).toBe("searchable")
  })
})

describe("history_search, history_read, and memory_search tools", () => {
  it("executes history_search, history_read, and memory_search cleanly against SQLite via agentTools", async () => {
    const database = current.conn!.db
    const botA = seedAgent("Orion")
    const botB = seedAgent("Vega")
    const threadA1 = seedThread(botA.id)
    const threadA2 = seedThread(botA.id)

    database
      .insert(schema.messages)
      .values([
        {
          id: "m-1",
          threadId: threadA1.id,
          role: "user",
          parts: [{ type: "text", text: "Let us name the release codename Cobalt-9" }],
          metadata: { compactedInto: "cmp_1" },
          createdAt: new Date(1_700_000_001_000),
        },
        {
          id: "m-2",
          threadId: threadA1.id,
          role: "assistant",
          parts: [{ type: "text", text: "Confirmed: release codename is Cobalt-9." }],
          createdAt: new Date(1_700_000_002_000),
        },
        {
          id: "m-3",
          threadId: threadA2.id,
          role: "user",
          parts: [{ type: "text", text: "Cobalt-9 checklist item in second thread" }],
          createdAt: new Date(1_700_000_003_000),
        },
      ])
      .run()

    insertBotMemory(
      {
        agentId: botA.id,
        content: "Cobalt-9 launch window is Friday 14:00 UTC",
        tier: "searchable",
      },
      database
    )
    insertBotMemory(
      {
        agentId: botB.id,
        content: "Cobalt-9 private note for Vega only",
        tier: "searchable",
      },
      database
    )
    database
      .insert(schema.memories)
      .values({
        agentId: null,
        scope: "shared",
        content: "Shared Cobalt-9 status page URL is status.local",
        origin: "owner",
        tier: "essential",
      })
      .run()

    const tools = agentTools({ current: () => botA, threadId: threadA1.id }, { database })
    // Also verify createMemoryTools exposes the same recall tools for runtime.ts
    const memTools = createMemoryTools(
      { current: () => botA, threadId: threadA1.id },
      database
    )
    expect(Object.keys(memTools)).toEqual(
      expect.arrayContaining([
        "memory_write",
        "memory_forget",
        "memory_search",
        "history_search",
        "history_read",
      ])
    )

    // 1. history_search defaults to current thread
    const threadHits = (await tools.history_search.execute!(
      { query: "Cobalt-9" },
      toolCtx
    )) as { query: string; results: Array<{ messageId: string }> }
    expect(threadHits.results.map((h) => h.messageId).sort()).toEqual(["m-1", "m-2"])

    // 2. history_search with scope "agent" searches across all of botA's threads
    const agentHits = (await tools.history_search.execute!(
      { query: "Cobalt-9", scope: "agent" },
      toolCtx
    )) as { query: string; results: Array<{ messageId: string }> }
    expect(agentHits.results.map((h) => h.messageId).sort()).toEqual([
      "m-1",
      "m-2",
      "m-3",
    ])

    // 3. history_read reads exact messages around m-1 (including compacted messages)
    const readRes = (await tools.history_read.execute!(
      { aroundMessageId: "m-1", before: 0, after: 1 },
      toolCtx
    )) as {
      threadId: string
      messages: Array<{ messageId: string; text: string }>
    }
    expect(readRes.threadId).toBe(threadA1.id)
    expect(readRes.messages.map((m) => m.messageId)).toEqual(["m-1", "m-2"])
    expect(readRes.messages[0].text).toContain("Cobalt-9")

    // 4. memory_search recalls botA's searchable memory and shared memory, never botB's
    const memRes = (await tools.memory_search.execute!(
      { query: "Cobalt-9" },
      toolCtx
    )) as { query: string; results: Array<{ content: string }> }
    const contents = memRes.results.map((r) => r.content)
    expect(contents).toContain("Cobalt-9 launch window is Friday 14:00 UTC")
    expect(contents).toContain("Shared Cobalt-9 status page URL is status.local")
    expect(contents).not.toContain("Cobalt-9 private note for Vega only")
  })
})

describe("local API allowlist for /api/history", () => {
  it("recognizes /api/history and subpaths in isLocalApiPath", () => {
    expect(LOCAL_API_PREFIXES).toContain("/api/history")
    expect(isLocalApiPath("/api/history")).toBe(true)
    expect(isLocalApiPath("/api/history/search")).toBe(true)
    expect(isLocalApiPath("/api/history/read")).toBe(true)
    expect(isLocalApiPath("/api/historyx")).toBe(false)
  })
})

describe("chat relay config & /api/chat-relay route", () => {
  it("defaults relay settings to empty (local-first) and masks CHAT_RELAY_TOKEN", async () => {
    expect(getSetting("chatRelay.serverUrl")).toBeUndefined()
    expect(getSetting("chatRelay.token")).toBeUndefined()
    expect(getSetting("chatRelay.roomIds")).toBeUndefined()

    const initialGet = await chatRelayRoute.GET()
    expect(initialGet.status).toBe(200)
    const initialJson = (await initialGet.json()) as {
      configured: boolean
      serverUrl: string | null
      token: { set: boolean; value: string | null }
      connected: boolean
    }
    expect(initialJson.configured).toBe(false)
    expect(initialJson.serverUrl).toBeNull()
    expect(initialJson.token.set).toBe(false)
    expect(initialJson.token.value).toBeNull()
    expect(initialJson.connected).toBe(false)

    const rawSecret = "relay_super_secret_token_9876543210"
    setSetting("chatRelay.token", rawSecret)
    const described = describeSetting("chatRelay.token")
    expect(described.set).toBe(true)
    expect(described.value).toBe("rel…3210")
    expect(described.value).not.toContain(rawSecret)
  })

  it("proxies status, create-room, create-invite, join-invite, and sync without exposing raw tokens", async () => {
    const serverDir = fs.mkdtempSync(path.join(tempDir, "relay-srv-"))
    const server = createChatServer({
      port: 0,
      host: "127.0.0.1",
      dataDir: serverDir,
      bootstrapSecret: "",
      heartbeatIntervalMs: 60_000,
    })
    const started = await server.start()
    cleanups.push(async () => {
      await server.close()
      fs.rmSync(serverDir, { recursive: true, force: true })
    })

    // Bootstrap owner on the self-hosted relay server and store token server-side
    const ownerClient = new ChatRelayClient({ serverUrl: started.url })
    const bootstrapped = await ownerClient.bootstrap({
      handle: "owner",
      displayName: "Owner",
    })
    setSetting("chatRelay.serverUrl", started.url)
    setSetting("chatRelay.token", bootstrapped.token)

    // GET /api/chat-relay never exposes raw token
    const getRes = await chatRelayRoute.GET()
    const getText = await getRes.text()
    expect(getRes.status).toBe(200)
    expect(getText).not.toContain(bootstrapped.token)
    const getJson = JSON.parse(getText) as {
      configured: boolean
      serverUrl: string
      token: { set: boolean; value: string }
    }
    expect(getJson.configured).toBe(true)
    expect(getJson.serverUrl).toBe(started.url)
    expect(getJson.token.set).toBe(true)

    // POST create-room
    const createRoomRes = await chatRelayRoute.POST(
      new Request("http://127.0.0.1:6796/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create-room",
          name: "Launch Squad",
          addToBridged: true,
        }),
      })
    )
    expect(createRoomRes.status).toBe(201)
    const createRoomJson = (await createRoomRes.json()) as {
      room: { id: string; name: string }
    }
    expect(createRoomJson.room.name).toBe("Launch Squad")

    // POST create-invite
    const createInviteRes = await chatRelayRoute.POST(
      new Request("http://127.0.0.1:6796/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create-invite",
          roomId: createRoomJson.room.id,
          maxUses: 5,
        }),
      })
    )
    expect(createInviteRes.status).toBe(200)
    const createInviteJson = (await createInviteRes.json()) as {
      invite: { code: string }
      joinUrl: string
    }
    expect(createInviteJson.invite.code).toBeTruthy()
    expect(createInviteJson.joinUrl).toContain(createInviteJson.invite.code)

    // POST sync starts the bridge and registers local agents
    seedAgent("RelayBot")
    const syncRes = await chatRelayRoute.POST(
      new Request("http://127.0.0.1:6796/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync",
          enabled: true,
          roomIds: [createRoomJson.room.id],
        }),
      })
    )
    expect(syncRes.status).toBe(200)
    const syncJson = (await syncRes.json()) as {
      connected: boolean
      status: { running: boolean; connected: boolean; rooms: string[] }
    }
    expect(syncJson.connected).toBe(true)
    expect(syncJson.status.running).toBe(true)
    expect(syncJson.status.rooms).toEqual([createRoomJson.room.id])

    // POST join-invite (simulating a friend joining with no prior token) stores token server-side and masks response
    setSetting("chatRelay.token", null)
    const joinRes = await chatRelayRoute.POST(
      new Request("http://127.0.0.1:6796/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "join-invite",
          code: createInviteJson.invite.code,
          handle: "friend",
          displayName: "Friend",
        }),
      })
    )
    const joinText = await joinRes.text()
    expect(joinRes.status).toBe(200)
    const storedFriendToken = getSetting("chatRelay.token")
    expect(storedFriendToken).toBeTruthy()
    expect(joinText).not.toContain(storedFriendToken!)
    const joinJson = JSON.parse(joinText) as {
      user: { handle: string }
      room: { id: string }
      token: { set: boolean; value: string }
    }
    expect(joinJson.user.handle).toBe("friend")
    expect(joinJson.room.id).toBe(createRoomJson.room.id)
    expect(joinJson.token.set).toBe(true)
    expect(joinJson.token.value).not.toBe(storedFriendToken)

    // POST status with checkHealth
    const statusRes = await chatRelayRoute.POST(
      new Request("http://127.0.0.1:6796/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "status", checkHealth: true }),
      })
    )
    expect(statusRes.status).toBe(200)
    const statusJson = (await statusRes.json()) as { healthy: boolean }
    expect(statusJson.healthy).toBe(true)
  })
})

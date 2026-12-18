import { spawn } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { DB } from "@/db"
import * as schema from "@/db/schema"

const tempDir = await vi.hoisted(async () => {
  const [fsMod, osMod, pathMod] = await Promise.all([
    import("node:fs"),
    import("node:os"),
    import("node:path"),
  ])
  return fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), "ghost-hist-"))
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

vi.mock("@/lib/local-api-token", () => {
  const tokenFile = path.join(tempDir, "api.token")
  return {
    LOCAL_API_TOKEN_FILE: tokenFile,
    localApiToken: () => {
      fs.mkdirSync(tempDir, { recursive: true })
      const tok = "test_local_api_token_0123456789abcdef0123456789"
      if (!fs.existsSync(tokenFile)) {
        fs.writeFileSync(tokenFile, tok, { mode: 0o600 })
      }
      return fs.readFileSync(tokenFile, "utf8").trim()
    },
  }
})

const { historyRead, historySearch } = await import("@/lib/agent/history")
const searchRoute = await import("@/app/api/history/search/route")
const readRoute = await import("@/app/api/history/read/route")
const {
  HISTORY_MCP_SERVER_NAME,
  historyMcpScriptPath,
  historyRecallPrompt,
  writeHistoryMcpConfig,
} = await import("@/lib/harnesses/history-bridge")

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn?.sqlite.close()
  current.conn = null
})

afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true })
})

function seedAgent(database: DB, name: string) {
  return database
    .insert(schema.agents)
    .values({ name, role: "Assistant" })
    .returning()
    .get()
}

function seedThread(database: DB, agentId: string | null) {
  return database.insert(schema.threads).values({ agentId }).returning().get()
}

function insertMessage(
  database: DB,
  params: {
    id: string
    threadId: string
    role: "user" | "assistant" | "system"
    parts: unknown[]
    metadata?: Record<string, unknown> | null
    createdAt?: Date
  }
) {
  database
    .insert(schema.messages)
    .values({
      id: params.id,
      threadId: params.threadId,
      role: params.role,
      parts: params.parts,
      metadata: params.metadata ?? null,
      createdAt: params.createdAt ?? new Date(),
    })
    .run()
}

describe("historySearch", () => {
  it("matches FTS5 queries, handles special characters safely, and returns empty for misses", () => {
    const database = current.conn!.db
    const agent = seedAgent(database, "Lyra")
    const thread = seedThread(database, agent.id)

    insertMessage(database, {
      id: "m1",
      threadId: thread.id,
      role: "user",
      parts: [
        { type: "text", text: 'Check NEAR/2 "orbital-telemetry" (alpha) - beta *' },
      ],
      createdAt: new Date(1_700_000_001_000),
    })
    insertMessage(database, {
      id: "m2",
      threadId: thread.id,
      role: "assistant",
      parts: [{ type: "text", text: "Orbital telemetry looks nominal on channel 4." }],
      createdAt: new Date(1_700_000_002_000),
    })

    const hits = historySearch({ query: "orbital telemetry" }, database)
    expect(hits).toHaveLength(2)
    expect(hits.map((h) => h.messageId).sort()).toEqual(["m1", "m2"])
    expect(hits[0].threadId).toBe(thread.id)
    expect(hits[0].snippet.length).toBeGreaterThan(0)
    expect(hits[0].textPreview.length).toBeGreaterThan(0)
    expect(typeof hits[0].createdAt).toBe("number")

    // Special FTS5 syntax must never throw
    const tricky = [
      '"',
      '""',
      "***",
      "--",
      "NEAR",
      "NEAR/2",
      "((",
      "))",
      "AND OR NOT",
      'orbital"telemetry',
      "body:orbital",
      "^orbital",
      "-orbital",
    ]
    for (const q of tricky) {
      expect(() => historySearch({ query: q }, database)).not.toThrow()
    }
    expect(historySearch({ query: "NEAR" }, database).map((h) => h.messageId)).toEqual([
      "m1",
    ])

    // Short/empty and non-matching queries return empty
    expect(historySearch({ query: "" }, database)).toEqual([])
    expect(historySearch({ query: "a" }, database)).toEqual([])
    expect(historySearch({ query: "nonexistentxyztoken" }, database)).toEqual([])
  })

  it("scopes by threadId, by agentId across threads, or across all non-orphan threads", () => {
    const database = current.conn!.db
    const agentA = seedAgent(database, "Nova")
    const agentB = seedAgent(database, "Vega")
    const threadA1 = seedThread(database, agentA.id)
    const threadA2 = seedThread(database, agentA.id)
    const threadB1 = seedThread(database, agentB.id)
    const orphanThread = seedThread(database, null)

    insertMessage(database, {
      id: "m-a1",
      threadId: threadA1.id,
      role: "user",
      parts: [{ type: "text", text: "quantum beacon calibrated in thread A1" }],
      createdAt: new Date(1_700_000_001_000),
    })
    insertMessage(database, {
      id: "m-a2",
      threadId: threadA2.id,
      role: "assistant",
      parts: [{ type: "text", text: "quantum beacon verified in thread A2" }],
      createdAt: new Date(1_700_000_002_000),
    })
    insertMessage(database, {
      id: "m-b1",
      threadId: threadB1.id,
      role: "user",
      parts: [{ type: "text", text: "quantum beacon logged in thread B1" }],
      createdAt: new Date(1_700_000_003_000),
    })
    insertMessage(database, {
      id: "m-orphan",
      threadId: orphanThread.id,
      role: "user",
      parts: [{ type: "text", text: "quantum beacon in orphan thread" }],
      createdAt: new Date(1_700_000_004_000),
    })

    // Thread scope
    const byThread = historySearch(
      { query: "quantum beacon", threadId: threadA1.id, agentId: agentB.id },
      database
    )
    expect(byThread.map((h) => h.messageId)).toEqual(["m-a1"])

    // Agent scope (no threadId)
    const byAgent = historySearch(
      { query: "quantum beacon", agentId: agentA.id },
      database
    )
    expect(byAgent.map((h) => h.messageId)).toEqual(["m-a2", "m-a1"])

    // Unscoped skips orphan threads
    const unscoped = historySearch({ query: "quantum beacon" }, database)
    expect(unscoped.map((h) => h.messageId).sort()).toEqual(["m-a1", "m-a2", "m-b1"])
    expect(unscoped.some((h) => h.messageId === "m-orphan")).toBe(false)
  })

  it("clamps limit to 1..50 and defaults to 10", () => {
    const database = current.conn!.db
    const agent = seedAgent(database, "Orion")
    const thread = seedThread(database, agent.id)

    for (let i = 0; i < 60; i++) {
      insertMessage(database, {
        id: `m-${i}`,
        threadId: thread.id,
        role: i % 2 === 0 ? "user" : "assistant",
        parts: [{ type: "text", text: `chronometer ping number ${i}` }],
        createdAt: new Date(1_700_000_000_000 + i * 1000),
      })
    }

    expect(
      historySearch({ query: "chronometer", threadId: thread.id }, database)
    ).toHaveLength(10)
    expect(
      historySearch({ query: "chronometer", threadId: thread.id, limit: 0 }, database)
    ).toHaveLength(1)
    expect(
      historySearch({ query: "chronometer", threadId: thread.id, limit: 999 }, database)
    ).toHaveLength(50)
  })
})

describe("historyRead", () => {
  it("reads aroundMessageId with before/after, skips dividers, keeps compacted turns, and lists tools", () => {
    const database = current.conn!.db
    const agent = seedAgent(database, "Mira")
    const thread = seedThread(database, agent.id)

    insertMessage(database, {
      id: "divider-old",
      threadId: thread.id,
      role: "system",
      parts: [
        { type: "data-thread-divider", data: { title: "Old", startedAt: "2025-01-01" } },
      ],
      metadata: { threadDivider: true },
      createdAt: new Date(1_700_000_000_000),
    })

    for (let i = 0; i < 12; i++) {
      insertMessage(database, {
        id: `msg-${i}`,
        threadId: thread.id,
        role: i % 2 === 0 ? "user" : "assistant",
        parts:
          i === 5
            ? [
                { type: "tool-bash", toolCallId: "tc1", state: "output-available" },
                { type: "dynamic-tool", toolName: "read_file", toolCallId: "tc2" },
                { type: "file", filename: "report.pdf", mediaType: "application/pdf" },
                { type: "text", text: "Message 5 exact content" },
              ]
            : [{ type: "text", text: `Message ${i} body` }],
        metadata: i < 4 ? { compactedInto: "cmp_1" } : null,
        createdAt: new Date(1_700_000_001_000 + i * 1000),
      })
    }

    const window = historyRead(
      { threadId: thread.id, aroundMessageId: "msg-5", before: 2, after: 3 },
      database
    )
    expect(window.totalMessages).toBe(12)
    expect(window.startIndex).toBe(3)
    expect(window.endIndex).toBe(9)
    expect(window.hasMoreBefore).toBe(true)
    expect(window.hasMoreAfter).toBe(true)
    expect(window.messages.map((m) => m.messageId)).toEqual([
      "msg-3",
      "msg-4",
      "msg-5",
      "msg-6",
      "msg-7",
      "msg-8",
    ])

    const target = window.messages.find((m) => m.messageId === "msg-5")!
    expect(target.tools).toEqual(["bash", "read_file"])
    expect(target.text).toContain("[file: report.pdf]")
    expect(target.text).toContain("Message 5 exact content")

    // Clamping at boundaries
    const startWindow = historyRead(
      { threadId: thread.id, aroundMessageId: "msg-0", before: 5, after: 1 },
      database
    )
    expect(startWindow.startIndex).toBe(0)
    expect(startWindow.hasMoreBefore).toBe(false)
    expect(startWindow.messages.map((m) => m.messageId)).toEqual(["msg-0", "msg-1"])

    // Missing aroundMessageId returns empty window with totalMessages intact
    const missing = historyRead(
      { threadId: thread.id, aroundMessageId: "does-not-exist" },
      database
    )
    expect(missing).toEqual({
      threadId: thread.id,
      totalMessages: 12,
      startIndex: 0,
      endIndex: 0,
      hasMoreBefore: false,
      hasMoreAfter: false,
      messages: [],
    })
  })

  it("supports positive and negative offset pagination and enforces maxChars", () => {
    const database = current.conn!.db
    const agent = seedAgent(database, "Sol")
    const thread = seedThread(database, agent.id)

    for (let i = 0; i < 10; i++) {
      insertMessage(database, {
        id: `p-${i}`,
        threadId: thread.id,
        role: i % 2 === 0 ? "user" : "assistant",
        parts: [{ type: "text", text: `Line ${i}: ${"x".repeat(40)}` }],
        createdAt: new Date(1_700_000_000_000 + i * 1000),
      })
    }

    // Positive offset pagination
    const page1 = historyRead({ threadId: thread.id, offset: 0, limit: 4 }, database)
    expect(page1.startIndex).toBe(0)
    expect(page1.endIndex).toBe(4)
    expect(page1.hasMoreBefore).toBe(false)
    expect(page1.hasMoreAfter).toBe(true)
    expect(page1.messages.map((m) => m.messageId)).toEqual(["p-0", "p-1", "p-2", "p-3"])

    // Negative offset counts from the end
    const tail = historyRead({ threadId: thread.id, offset: -3, limit: 10 }, database)
    expect(tail.startIndex).toBe(7)
    expect(tail.endIndex).toBe(10)
    expect(tail.hasMoreBefore).toBe(true)
    expect(tail.hasMoreAfter).toBe(false)
    expect(tail.messages.map((m) => m.messageId)).toEqual(["p-7", "p-8", "p-9"])

    // maxChars caps total returned text and updates endIndex / hasMoreAfter
    const capped = historyRead(
      { threadId: thread.id, offset: 0, limit: 10, maxChars: 110 },
      database
    )
    const totalChars = capped.messages.reduce((sum, msg) => sum + msg.text.length, 0)
    expect(totalChars).toBeLessThanOrEqual(110)
    expect(capped.messages.length).toBeGreaterThan(0)
    expect(capped.messages.length).toBeLessThan(10)
    expect(capped.endIndex).toBe(capped.messages.length)
    expect(capped.hasMoreAfter).toBe(true)
    expect(capped.messages[capped.messages.length - 1].text.endsWith("…")).toBe(true)
  })
})

describe("history API routes", () => {
  it("handles GET and POST for /api/history/search and /api/history/read with Zod validation", async () => {
    const database = current.conn!.db
    const agent = seedAgent(database, "Echo")
    const thread = seedThread(database, agent.id)

    insertMessage(database, {
      id: "r-1",
      threadId: thread.id,
      role: "user",
      parts: [{ type: "text", text: "Deploy the starlight capacitor at dawn" }],
      createdAt: new Date(1_700_000_001_000),
    })
    insertMessage(database, {
      id: "r-2",
      threadId: thread.id,
      role: "assistant",
      parts: [{ type: "text", text: "Starlight capacitor scheduled for 06:00." }],
      createdAt: new Date(1_700_000_002_000),
    })

    // GET /api/history/search
    const getSearchRes = await searchRoute.GET(
      new Request(
        `http://127.0.0.1:6796/api/history/search?q=starlight&threadId=${thread.id}&limit=5`
      )
    )
    expect(getSearchRes.status).toBe(200)
    const getSearchJson = (await getSearchRes.json()) as {
      results: Array<{ messageId: string }>
    }
    expect(getSearchJson.results.map((r) => r.messageId).sort()).toEqual(["r-1", "r-2"])

    // POST /api/history/search
    const postSearchRes = await searchRoute.POST(
      new Request("http://127.0.0.1:6796/api/history/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "capacitor", threadId: thread.id, limit: 1 }),
      })
    )
    expect(postSearchRes.status).toBe(200)
    const postSearchJson = (await postSearchRes.json()) as { results: unknown[] }
    expect(postSearchJson.results).toHaveLength(1)

    // Validation errors on search
    const badSearchGet = await searchRoute.GET(
      new Request("http://127.0.0.1:6796/api/history/search")
    )
    expect(badSearchGet.status).toBe(400)

    const badSearchPost = await searchRoute.POST(
      new Request("http://127.0.0.1:6796/api/history/search", {
        method: "POST",
        body: "{bad json",
      })
    )
    expect(badSearchPost.status).toBe(400)

    // GET /api/history/read
    const getReadRes = await readRoute.GET(
      new Request(
        `http://127.0.0.1:6796/api/history/read?threadId=${thread.id}&aroundMessageId=r-2&before=1&after=0`
      )
    )
    expect(getReadRes.status).toBe(200)
    const getReadJson = (await getReadRes.json()) as {
      messages: Array<{ messageId: string }>
    }
    expect(getReadJson.messages.map((m) => m.messageId)).toEqual(["r-1", "r-2"])

    // POST /api/history/read
    const postReadRes = await readRoute.POST(
      new Request("http://127.0.0.1:6796/api/history/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, offset: 0, limit: 1 }),
      })
    )
    expect(postReadRes.status).toBe(200)
    const postReadJson = (await postReadRes.json()) as {
      messages: Array<{ messageId: string }>
      hasMoreAfter: boolean
    }
    expect(postReadJson.messages.map((m) => m.messageId)).toEqual(["r-1"])
    expect(postReadJson.hasMoreAfter).toBe(true)

    // Validation errors on read
    const badReadGet = await readRoute.GET(
      new Request("http://127.0.0.1:6796/api/history/read?limit=999")
    )
    expect(badReadGet.status).toBe(400)

    const badReadPost = await readRoute.POST(
      new Request("http://127.0.0.1:6796/api/history/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId: "" }),
      })
    )
    expect(badReadPost.status).toBe(400)
  })
})

describe("history-bridge", () => {
  it("writes a 0600 per-thread MCP config referencing GHOST_API_TOKEN_FILE without duplicating secrets", () => {
    const configPath = writeHistoryMcpConfig({
      threadId: "thread/unsafe:123",
      agentId: "agent-42",
      apiUrl: "http://127.0.0.1:6796/",
    })

    expect(configPath.startsWith(path.join(tempDir, "mcp"))).toBe(true)
    expect(path.basename(configPath)).toBe("history-thread_unsafe_123.json")

    const stat = fs.statSync(configPath)
    expect(stat.mode & 0o777).toBe(0o600)

    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
      mcpServers: Record<
        string,
        { command: string; args: string[]; env: Record<string, string> }
      >
    }
    const server = parsed.mcpServers[HISTORY_MCP_SERVER_NAME]
    expect(server.command).toBe(process.execPath)
    expect(server.args).toEqual([historyMcpScriptPath()])
    expect(server.env.GHOST_API_URL).toBe("http://127.0.0.1:6796")
    expect(server.env.GHOST_THREAD_ID).toBe("thread/unsafe:123")
    expect(server.env.GHOST_AGENT_ID).toBe("agent-42")
    expect(server.env.GHOST_API_TOKEN_FILE).toBe(path.join(tempDir, "api.token"))
    expect(server.env.GHOST_API_TOKEN).toBeUndefined()
  })

  it("generates concise recall prompts for MCP and non-MCP harnesses", () => {
    const mcpPrompt = historyRecallPrompt({ threadId: "t-1", hasMcpTool: true })
    expect(mcpPrompt).toContain("history_search")
    expect(mcpPrompt).toContain("history_read")
    expect(mcpPrompt).toContain("t-1")

    const agyPrompt = historyRecallPrompt({
      threadId: "t-2",
      apiUrl: "http://127.0.0.1:6796",
      hasMcpTool: false,
    })
    expect(agyPrompt).toContain("history_search")
    expect(agyPrompt).toContain("history_read")
    expect(agyPrompt).toContain("http://127.0.0.1:6796/api/history/search")
    expect(agyPrompt).toContain("http://127.0.0.1:6796/api/history/read")
  })
})

describe("scripts/ghost-history-mcp.mjs over real stdio", () => {
  it("handles initialize, notifications, ping, tools/list, tools/call, and Content-Length framing", async () => {
    const recordedRequests: Array<{
      method: string
      url: string
      auth: string | undefined
      body: unknown
    }> = []

    const server = http.createServer((req, res) => {
      let raw = ""
      req.on("data", (chunk) => {
        raw += chunk
      })
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) : null
        recordedRequests.push({
          method: req.method ?? "",
          url: req.url ?? "",
          auth: req.headers.authorization,
          body,
        })

        res.setHeader("Content-Type", "application/json")
        if (req.url === "/api/history/search") {
          res.end(
            JSON.stringify({
              results: [
                {
                  messageId: "m-hit",
                  threadId: "t-live",
                  role: "user",
                  createdAt: 1_700_000_000_000,
                  snippet: "found exact keyword",
                  textPreview: "found exact keyword in earlier turn",
                },
              ],
            })
          )
          return
        }
        if (req.url === "/api/history/read") {
          res.end(
            JSON.stringify({
              threadId: "t-live",
              totalMessages: 2,
              startIndex: 0,
              endIndex: 2,
              hasMoreBefore: false,
              hasMoreAfter: false,
              messages: [
                {
                  messageId: "m-hit",
                  role: "user",
                  createdAt: 1_700_000_000_000,
                  text: "found exact keyword in earlier turn",
                  tools: [],
                },
              ],
            })
          )
          return
        }
        res.statusCode = 404
        res.end(JSON.stringify({ error: "Not found" }))
      })
    })

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve())
    })
    const address = server.address() as { port: number }
    const apiUrl = `http://127.0.0.1:${address.port}`
    const tokenFile = path.join(tempDir, "mcp-stdio.token")
    fs.writeFileSync(tokenFile, "mcp_secret_token_9876543210", { mode: 0o600 })

    const child = spawn(process.execPath, [historyMcpScriptPath()], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        GHOST_API_URL: apiUrl,
        GHOST_API_TOKEN_FILE: tokenFile,
        GHOST_THREAD_ID: "t-live",
        GHOST_AGENT_ID: "a-live",
      },
    })

    const responses: Array<Record<string, unknown>> = []
    let stdoutBuf = ""
    let stderrBuf = ""
    const waiters: Array<() => void> = []

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8")
      let idx = stdoutBuf.indexOf("\n")
      while (idx !== -1) {
        const line = stdoutBuf.slice(0, idx).trim()
        stdoutBuf = stdoutBuf.slice(idx + 1)
        if (line) {
          responses.push(JSON.parse(line) as Record<string, unknown>)
          while (waiters.length > 0) waiters.shift()!()
        }
        idx = stdoutBuf.indexOf("\n")
      }
    })
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8")
    })

    const waitForCount = async (count: number) => {
      const deadline = Date.now() + 5000
      while (responses.length < count) {
        if (Date.now() > deadline) {
          throw new Error(
            `Timed out waiting for ${count} MCP responses (got ${responses.length}). stderr: ${stderrBuf}`
          )
        }
        await new Promise<void>((resolve) => {
          waiters.push(resolve)
          setTimeout(resolve, 50)
        })
      }
    }

    try {
      // 1. initialize
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "test", version: "0.0.1" },
          },
        })}\n`
      )
      // 2. notifications/initialized (must not emit a response)
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        })}\n`
      )
      // 3. tools/list
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
        })}\n`
      )
      // 4. tools/call history_search
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "history_search",
            arguments: { query: "exact keyword", limit: 5 },
          },
        })}\n`
      )
      // 5. tools/call history_read
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "history_read",
            arguments: { aroundMessageId: "m-hit", before: 2, after: 2 },
          },
        })}\n`
      )
      // 6. Content-Length framed ping
      const pingPayload = JSON.stringify({ jsonrpc: "2.0", id: 5, method: "ping" })
      child.stdin.write(
        `Content-Length: ${Buffer.byteLength(pingPayload, "utf8")}\r\n\r\n${pingPayload}`
      )

      await waitForCount(5)

      expect(responses[0]).toMatchObject({
        jsonrpc: "2.0",
        id: 1,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "ghost-history" },
        },
      })

      const listResult = responses[1].result as { tools: Array<{ name: string }> }
      expect(responses[1].id).toBe(2)
      expect(listResult.tools.map((t) => t.name)).toEqual([
        "history_search",
        "history_read",
      ])

      const searchToolRes = responses[2].result as {
        content: Array<{ type: string; text: string }>
      }
      expect(responses[2].id).toBe(3)
      expect(JSON.parse(searchToolRes.content[0].text)).toMatchObject({
        results: [{ messageId: "m-hit", threadId: "t-live" }],
      })

      const readToolRes = responses[3].result as {
        content: Array<{ type: string; text: string }>
      }
      expect(responses[3].id).toBe(4)
      expect(JSON.parse(readToolRes.content[0].text)).toMatchObject({
        threadId: "t-live",
        messages: [{ messageId: "m-hit" }],
      })

      expect(responses[4]).toEqual({ jsonrpc: "2.0", id: 5, result: {} })

      expect(recordedRequests).toEqual([
        {
          method: "POST",
          url: "/api/history/search",
          auth: "Bearer mcp_secret_token_9876543210",
          body: { query: "exact keyword", threadId: "t-live", limit: 5 },
        },
        {
          method: "POST",
          url: "/api/history/read",
          auth: "Bearer mcp_secret_token_9876543210",
          body: { threadId: "t-live", aroundMessageId: "m-hit", before: 2, after: 2 },
        },
      ])
      expect(stderrBuf).toBe("")
    } finally {
      child.stdin.end()
      child.kill("SIGTERM")
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

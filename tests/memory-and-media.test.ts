import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
  dataDir: "",
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  get DATA_DIR() {
    return current.dataDir
  },
  DB_PATH: ":memory:",
}))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
vi.mock("@/lib/agent/runtime", () => ({
  stopRun: () => false,
  stopRunAndWait: async () => {},
  loadMessages: () => [],
  activeThreadIds: () => [],
}))
vi.mock("@/lib/docker", () => ({ engineSnapshot: () => null }))
vi.mock("@/lib/workstation", () => ({
  deleteWorkstation: async () => {},
  isWorkstationConfigured: () => false,
}))

const { createAgent, updateAgent } = await import("@/actions/agents")
const memory = await import("@/actions/memory")
const { clearAllThreads } = await import("@/actions/threads")
// An older install's extra thread (before each bot kept one chat)
const createAgentThread = async (agentId: string) =>
  current.conn!.db.insert(schema.threads).values({ agentId }).returning().get().id
const { greetingText, memoryPrompt } = await import("@/lib/agent/instructions")
const { POST: upload } = await import("@/app/api/uploads/route")
const { GET: media } = await import("@/app/api/media/[...path]/route")
const { parseExaMcpResponse } = await import("@/lib/web")

beforeEach(() => {
  current.conn = openTestDb()
  current.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "xiryn-media-"))
})

afterEach(() => {
  current.conn?.sqlite.close()
  fs.rmSync(current.dataDir, { recursive: true, force: true })
})

const newBot = (name: string, model = "harness:claude") =>
  createAgent({ name, role: "Helps out", instructions: null, model })

describe("bot creation", () => {
  it("opens the first thread with a greeting asking what to work on", async () => {
    const { agent, threadId } = await newBot("Scout")
    const rows = current
      .conn!.db.select()
      .from(schema.messages)
      .where(eq(schema.messages.threadId, threadId))
      .all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      role: "assistant",
      parts: [{ type: "text", text: greetingText("Scout") }],
      metadata: { agentId: agent.id },
    })
    expect(greetingText("Scout")).toMatch(/what would you like me to work on/i)
    expect(agent).toMatchObject({
      voice: "Female · English",
      avatarUrl: null,
      keepOnDesktop: false,
      permissionMode: "auto",
    })
  })

  it("clears resume sessions only when the bot switches between claude and agy", async () => {
    const { agent, threadId } = await newBot("Scout")
    const second = await createAgentThread(agent.id)
    const { db } = current.conn!
    db.update(schema.threads).set({ externalSessionId: "claude-session" }).run()
    const sessions = () =>
      db
        .select({ id: schema.threads.externalSessionId })
        .from(schema.threads)
        .all()
        .map((t) => t.id)

    await updateAgent(agent.id, {
      name: "Scout",
      role: "Helps out",
      instructions: null,
      model: "harness:claude/opus",
    })
    expect(sessions()).toEqual(["claude-session", "claude-session"])

    await updateAgent(agent.id, {
      name: "Scout",
      role: "Helps out",
      instructions: null,
      model: "harness:agy",
    })
    expect(sessions()).toEqual([null, null])
    expect(second).not.toBe(threadId)
  })

  it("clears every thread but keeps bots and memory", async () => {
    const { agent } = await newBot("Scout")
    await createAgentThread(agent.id)
    await memory.addMemory(agent.id, "Likes tea")
    expect(await clearAllThreads()).toEqual({ removed: 2 })
    const { db } = current.conn!
    expect(db.select().from(schema.threads).all()).toEqual([])
    expect(db.select().from(schema.agents).all()).toHaveLength(1)
    expect(await memory.listMemories(agent.id)).toHaveLength(1)
  })
})

describe("2-level memory", () => {
  it("keeps bot memory private across all of that bot's threads", async () => {
    const { agent: a } = await newBot("Ada")
    const { agent: b } = await newBot("Bo")
    await createAgentThread(a.id)

    await memory.addMemory(a.id, "Ada's project is Atlas")
    expect((await memory.listMemories(a.id)).map((m) => m.content)).toEqual([
      "Ada's project is Atlas",
    ])
    expect(await memory.listMemories(b.id)).toEqual([])
    // The prompt is per bot, not per thread: every thread of Ada gets it
    expect(memoryPrompt(a.id)).toContain("Ada's project is Atlas")
    expect(memoryPrompt(b.id)).not.toContain("Atlas")
  })

  it("shares level-2 memory across every bot, separately from bot memory", async () => {
    const { agent: a } = await newBot("Ada")
    const { agent: b } = await newBot("Bo", "harness:agy")

    const shared = await memory.addSharedMemory("The person is called Sam")
    expect(shared).toMatchObject([{ scope: "shared", agentId: null }])
    for (const id of [a.id, b.id]) {
      expect(memoryPrompt(id)).toContain("The person is called Sam")
      expect(await memory.listMemories(id)).toEqual([])
    }

    // A bot-scoped delete can't remove a shared note, a shared delete can
    await memory.deleteMemory(a.id, shared[0].id)
    expect(await memory.listSharedMemory()).toHaveLength(1)
    expect(await memory.deleteSharedMemory(shared[0].id)).toEqual([])
  })

  it("can't delete another bot's note", async () => {
    const { agent: a } = await newBot("Ada")
    const { agent: b } = await newBot("Bo")
    const [note] = await memory.addMemory(a.id, "secret")
    await memory.deleteMemory(b.id, note.id)
    expect(await memory.listMemories(a.id)).toHaveLength(1)
    await memory.clearMemories(b.id)
    expect(await memory.listMemories(a.id)).toHaveLength(1)
  })
})

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("rest-of-png"),
])

const get = (...segments: string[]) =>
  media(new Request("http://x/api/media"), {
    params: Promise.resolve({ path: segments }),
  })

describe("/api/uploads and /api/media", () => {
  it("saves a multipart PNG and serves it back with its content type", async () => {
    const form = new FormData()
    form.append("file", new Blob([new Uint8Array(PNG)], { type: "image/png" }), "a.png")
    const res = await upload(
      new Request("http://x/api/uploads", { method: "POST", body: form })
    )
    expect(res.status).toBe(201)
    const { url } = (await res.json()) as { url: string }
    expect(url).toMatch(/^\/api\/media\/uploads\/[\w-]+\.png$/)

    const served = await get(...url.split("/").slice(3))
    expect(served.status).toBe(200)
    expect(served.headers.get("content-type")).toBe("image/png")
    expect(Buffer.from(await served.arrayBuffer()).equals(PNG)).toBe(true)
  })

  it("accepts a base64 data URL and rejects non-images and oversize uploads", async () => {
    const post = (data: string) =>
      upload(
        new Request("http://x/api/uploads", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ data }),
        })
      )
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
    const ok = await post(`data:image/jpeg;base64,${jpg.toString("base64")}`)
    expect(ok.status).toBe(201)
    expect(((await ok.json()) as { url: string }).url).toMatch(/\.jpg$/)

    expect((await post(Buffer.from("<svg/>").toString("base64"))).status).toBe(415)
    expect((await post("A".repeat(7 * 1024 * 1024))).status).toBe(400)
  })

  it("rejects traversal and anything outside uploads/ and generated/", async () => {
    fs.writeFileSync(path.join(current.dataDir, "xiryn.db"), "secret")
    for (const segments of [
      ["uploads", "..", "xiryn.db"],
      ["..", "xiryn.db"],
      ["uploads", "../xiryn.db"],
      ["uploads", "..%2Fxiryn.db"],
      ["vault", "a.png"],
      ["uploads", "a.svg"],
      ["uploads"],
      ["uploads", "sub", "a.png"],
    ]) {
      expect((await get(...segments)).status).toBe(400)
    }
    expect((await get("generated", "missing.png")).status).toBe(404)
  })

  it("does not follow a symlink out of the media folder", async () => {
    const dir = path.join(current.dataDir, "generated")
    fs.mkdirSync(dir, { recursive: true })
    const outside = path.join(current.dataDir, "outside.png")
    fs.writeFileSync(outside, PNG)
    fs.symlinkSync(outside, path.join(dir, "link.png"))
    expect((await get("generated", "link.png")).status).toBe(404)
  })
})

describe("Exa MCP search", () => {
  it("parses an SSE answer with plain-text results", () => {
    const text = [
      "Title: Ghost docs",
      "URL: https://ghost.example/docs",
      "Text: How   the ghost works.",
      "Title: Second",
      "URL: https://second.example",
      "Summary: Another page",
    ].join("\n")
    const body = `event: message\ndata: ${JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: { content: [{ type: "text", text }] },
    })}\n\n`
    expect(parseExaMcpResponse(body)).toEqual([
      {
        title: "Ghost docs",
        url: "https://ghost.example/docs",
        snippet: "How the ghost works.",
      },
      { title: "Second", url: "https://second.example", snippet: "Another page" },
    ])
  })

  it("parses a JSON answer with JSON results and reports errors", () => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [
          {
            type: "text",
            text: JSON.stringify({ results: [{ url: "https://a.example", text: "A" }] }),
          },
        ],
      },
    })
    expect(parseExaMcpResponse(body)).toEqual([
      { title: "https://a.example", url: "https://a.example", snippet: "A" },
    ])
    expect(() =>
      parseExaMcpResponse(
        JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: "rate" } })
      )
    ).toThrow("Exa search failed: rate")
  })
})

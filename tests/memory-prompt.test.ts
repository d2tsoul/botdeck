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
  DATA_DIR: os.tmpdir(),
  DB_PATH: ":memory:",
}))

vi.mock("@/lib/harnesses/detect", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/harnesses/detect")>()),
  harnessAuthStatus: async () => ({ signedIn: true, plan: null }),
}))

const { MEMORY_TOKEN_BUDGET, memoryPrompt, selectMemories } =
  await import("@/lib/agent/instructions")
const { computeThreadContext } = await import("@/lib/agent/context")
const { learnFromTurn } = await import("@/lib/agent/learn")
const { harnessSystemPrompt } = await import("@/lib/agent/runtime")

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn?.sqlite.close()
  current.conn = null
})

function insertAgent(name = "Nova", model = "harness:claude") {
  return current
    .conn!.db.insert(schema.agents)
    .values({ name, role: "Helps out", model })
    .returning()
    .get()
}

function insertMemory(values: {
  id: string
  agentId: string | null
  scope: "bot" | "shared"
  content: string
  origin?: "bot" | "owner"
  createdAt: Date
}) {
  return current.conn!.db.insert(schema.memories).values(values).returning().get()
}

describe("memoryPrompt", () => {
  it("ranks notes by distinct 3+ char lowercase query words, then createdAt newest first, then rowid highest first", () => {
    const agent = insertAgent()
    const t1 = new Date("2026-12-01T10:00:00.000Z")
    const t2 = new Date("2026-12-02T10:00:00.000Z")
    const t3 = new Date("2026-12-03T10:00:00.000Z")

    // Distinct word count: "docker" repeated should count as 1, not 2; "to"/"on" (<3 chars) ignored
    insertMemory({
      id: "m-repeat",
      agentId: agent.id,
      scope: "bot",
      content: "Docker docker to on setup",
      createdAt: t3,
    })
    insertMemory({
      id: "m-two-hits",
      agentId: agent.id,
      scope: "bot",
      content: "Always deploy Docker containers using Compose",
      createdAt: t1,
    })
    insertMemory({
      id: "m-tie-row1",
      agentId: agent.id,
      scope: "bot",
      content: "Unrelated note first row",
      createdAt: t2,
    })
    insertMemory({
      id: "m-tie-row2",
      agentId: agent.id,
      scope: "bot",
      content: "Unrelated note second row",
      createdAt: t2,
    })
    insertMemory({
      id: "m-shared-hit",
      agentId: null,
      scope: "shared",
      content: "Shared Docker Compose registry",
      createdAt: t2,
    })

    const query = "How to deploy DOCKER compose on prod?"
    const prompt = memoryPrompt(agent.id, current.conn!.db, { query })

    // Inside bot section: m-two-hits (score 3: deploy, docker, compose) > m-repeat (score 1: docker)
    // > m-tie-row2 (score 0, t2, higher rowid) > m-tie-row1 (score 0, t2, lower rowid)
    const idxTwoHits = prompt.indexOf("- [m-two-hits]")
    const idxRepeat = prompt.indexOf("- [m-repeat]")
    const idxRow2 = prompt.indexOf("- [m-tie-row2]")
    const idxRow1 = prompt.indexOf("- [m-tie-row1]")
    expect(idxTwoHits).toBeGreaterThan(-1)
    expect(idxTwoHits).toBeLessThan(idxRepeat)
    expect(idxRepeat).toBeLessThan(idxRow2)
    expect(idxRow2).toBeLessThan(idxRow1)

    // Shared section keeps its heading and includes the shared hit
    expect(prompt).toContain(
      "## Your memory (private to you, shared across all your threads)"
    )
    expect(prompt).toContain("## Shared memory (seen by every bot in this app)")
    expect(prompt).toContain("- [m-shared-hit] Shared Docker Compose registry")

    // With no query, order is newest first (createdAt desc, then rowid desc)
    const noQuery = memoryPrompt(agent.id, current.conn!.db)
    expect(noQuery.indexOf("- [m-repeat]")).toBeLessThan(
      noQuery.indexOf("- [m-tie-row2]")
    )
    expect(noQuery.indexOf("- [m-tie-row2]")).toBeLessThan(
      noQuery.indexOf("- [m-tie-row1]")
    )
    expect(noQuery.indexOf("- [m-tie-row1]")).toBeLessThan(
      noQuery.indexOf("- [m-two-hits]")
    )
  })

  it("caps rendered notes at MEMORY_TOKEN_BUDGET (1,500), keeping query matches and dropping oldest non-matches", () => {
    expect(MEMORY_TOKEN_BUDGET).toBe(1_500)
    const agent = insertAgent()
    const baseTime = new Date("2026-12-01T00:00:00.000Z").getTime()

    // 50 notes of 200 characters each; note 0 is oldest but matches the query
    for (let i = 0; i < 50; i++) {
      const prefix =
        i === 0
          ? "Prefers answers in Russian for every reply "
          : `General background note number ${String(i).padStart(2, "0")} `
      const content = prefix.padEnd(200, "x")
      insertMemory({
        id: `mem-${String(i).padStart(2, "0")}`,
        agentId: agent.id,
        scope: "bot",
        content,
        createdAt: new Date(baseTime + i * 1_000),
      })
    }

    const prompt = memoryPrompt(agent.id, current.conn!.db, {
      query: "Please reply in Russian",
    })

    // Query-matching oldest note is kept
    expect(prompt).toContain("- [mem-00]")
    // Newest non-matching note is kept
    expect(prompt).toContain("- [mem-49]")
    // Oldest non-matching notes are dropped
    expect(prompt).not.toContain("- [mem-01]")
    expect(prompt).not.toContain("- [mem-02]")

    // Rendered note lines stay within MEMORY_TOKEN_BUDGET
    const noteLines = prompt.split("\n").filter((line) => line.startsWith("- [mem-"))
    const totalTokens = noteLines.reduce(
      (sum, line) => sum + Math.ceil(line.length / 4),
      0
    )
    expect(totalTokens).toBeLessThanOrEqual(MEMORY_TOKEN_BUDGET)
    expect(noteLines.length).toBeLessThan(50)

    const dropped = 50 - noteLines.length
    expect(prompt).toContain(`(${dropped} less relevant notes are not shown.)`)
  })

  it("skips a note that doesn't fit the remaining budget and still adds later smaller notes", () => {
    const agent = insertAgent()
    const baseTime = new Date("2026-12-01T00:00:00.000Z").getTime()

    // Small older note (~10 tokens)
    insertMemory({
      id: "m-small",
      agentId: agent.id,
      scope: "bot",
      content: "Tiny note that fits",
      createdAt: new Date(baseTime),
    })
    // Oversize middle note (~400 tokens)
    insertMemory({
      id: "m-too-big",
      agentId: agent.id,
      scope: "bot",
      content: "B".repeat(1_600),
      createdAt: new Date(baseTime + 1_000),
    })
    // Large newest note (~1,300 tokens)
    insertMemory({
      id: "m-large",
      agentId: agent.id,
      scope: "bot",
      content: "A".repeat(5_200),
      createdAt: new Date(baseTime + 2_000),
    })

    const prompt = memoryPrompt(agent.id, current.conn!.db)
    expect(prompt).toContain("- [m-large]")
    expect(prompt).not.toContain("- [m-too-big]")
    expect(prompt).toContain("- [m-small]")
    expect(prompt).toContain("(1 less relevant notes are not shown.)")
  })

  it("removes a deleted memory immediately on the next memoryPrompt and harnessSystemPrompt call", () => {
    const agent = insertAgent()
    insertMemory({
      id: "m-ru",
      agentId: agent.id,
      scope: "bot",
      content: "Prefers answers in Russian",
      createdAt: new Date("2026-12-10T10:00:00.000Z"),
    })

    expect(memoryPrompt(agent.id, current.conn!.db)).toContain(
      "Prefers answers in Russian"
    )
    expect(harnessSystemPrompt(agent, "Hello")).toContain("Prefers answers in Russian")

    current.conn!.db.delete(schema.memories).where(eq(schema.memories.id, "m-ru")).run()

    expect(memoryPrompt(agent.id, current.conn!.db)).not.toContain(
      "Prefers answers in Russian"
    )
    expect(memoryPrompt(agent.id, current.conn!.db)).toContain(
      "Your memory is empty. Nothing has been saved yet."
    )
    expect(harnessSystemPrompt(agent, "Hello")).not.toContain(
      "Prefers answers in Russian"
    )
  })

  it("instructs the bot to apply memories naturally without listing, quoting, or mentioning them", () => {
    const agent = insertAgent()
    const prompt = memoryPrompt(agent.id, current.conn!.db)
    expect(prompt).toMatch(/apply them naturally/i)
    expect(prompt).toMatch(/do not list, quote, or mention/i)
    expect(prompt).toMatch(/ids/i)
    expect(prompt).toMatch(/unless the owner asks about your memory/i)
  })

  it("includes saved memory in harnessSystemPrompt(agent, query) and ranks by query", () => {
    const agent = insertAgent("RusBot", "harness:agy")
    insertMemory({
      id: "m-pref",
      agentId: agent.id,
      scope: "bot",
      content: "Prefers answers in Russian",
      createdAt: new Date("2026-12-10T10:00:00.000Z"),
    })

    const sysPrompt = harnessSystemPrompt(agent, "Say hello in Russian")
    expect(sysPrompt).toContain("You are RusBot, Helps out.")
    expect(sysPrompt).toContain("- [m-pref] Prefers answers in Russian")
  })

  it("counts only selected memories in computeThreadContext breakdown.memory", () => {
    const agent = insertAgent()
    const thread = current
      .conn!.db.insert(schema.threads)
      .values({ agentId: agent.id })
      .returning()
      .get()
    const baseTime = new Date("2026-12-01T00:00:00.000Z").getTime()

    for (let i = 0; i < 50; i++) {
      insertMemory({
        id: `ctx-${String(i).padStart(2, "0")}`,
        agentId: agent.id,
        scope: "bot",
        content: `Context note ${i} `.padEnd(200, "z"),
        createdAt: new Date(baseTime + i * 1_000),
      })
    }

    const { selected } = selectMemories(agent.id, current.conn!.db)
    expect(selected.length).toBeLessThan(50)

    const snapshot = computeThreadContext(thread.id, current.conn!.db)!
    const expectedMemoryTokens = selected.reduce(
      (sum, note) => sum + Math.max(1, Math.ceil(note.content.trim().length / 4)) + 6,
      0
    )
    expect(snapshot.breakdown.memory).toBe(expectedMemoryTokens)
    // Uncapped 50 notes would be 50 * 56 = 2800 tokens
    expect(snapshot.breakdown.memory).toBeLessThan(2_000)
  })

  it("skips bot-origin legacy checkpoint notes before ranking and dropped count, keeps owner notes, and deletes nothing", async () => {
    const agent = insertAgent()
    const t1 = new Date("2026-12-01T10:00:00.000Z")
    const t2 = new Date("2026-12-02T10:00:00.000Z")

    insertMemory({
      id: "m-legacy-bot",
      agentId: agent.id,
      scope: "bot",
      origin: "bot",
      content: "Compacted thread checkpoint (12 turns): Docker setup notes",
      createdAt: t2,
    })
    insertMemory({
      id: "m-owner-same-prefix",
      agentId: agent.id,
      scope: "bot",
      origin: "owner",
      content: "Compacted thread checkpoint (manual): owner-written note",
      createdAt: t2,
    })
    insertMemory({
      id: "m-normal",
      agentId: agent.id,
      scope: "bot",
      origin: "bot",
      content: "Prefers concise TypeScript examples",
      createdAt: t1,
    })

    const { selected, dropped } = selectMemories(agent.id, current.conn!.db, {
      query: "Docker setup",
    })
    expect(selected.map((n) => n.id)).toEqual(["m-owner-same-prefix", "m-normal"])
    expect(dropped).toBe(0)

    const prompt = memoryPrompt(agent.id, current.conn!.db, { query: "Docker setup" })
    expect(prompt).not.toContain("m-legacy-bot")
    expect(prompt).toContain("m-owner-same-prefix")
    expect(prompt).not.toContain("less relevant notes are not shown")

    // Nothing was deleted from the database
    const allRows = current
      .conn!.db.select()
      .from(schema.memories)
      .where(eq(schema.memories.agentId, agent.id))
      .all()
    expect(allRows).toHaveLength(3)

    // learnFromTurn also filters out bot-origin legacy checkpoint notes from its prompt
    let capturedPrompt = ""
    await learnFromTurn({
      threadId: "thr_learn",
      agentId: agent.id,
      sourceMessageId: "msg_1",
      userText: "I prefer tabs over spaces.",
      replyText: "Got it, I will use tabs.",
      modelSpec: "openai/gpt-6-luna",
      via: "web",
      turnStatus: "completed",
      database: current.conn!.db,
      resolveModel: () => ({}) as never,
      generate: (async (opts: { prompt?: string }) => {
        capturedPrompt = String(opts.prompt ?? "")
        return { text: '{"items":[]}' }
      }) as never,
    })
    expect(capturedPrompt).not.toContain("m-legacy-bot")
    expect(capturedPrompt).toContain("m-owner-same-prefix")
    expect(capturedPrompt).toContain("m-normal")
  })
})

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { asc, eq, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import { buildHarnessArgs, type HarnessTurnInput } from "@/lib/harnesses/runner"

const root = path.resolve(import.meta.dirname, "..")

function openDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.join(root, "db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openDb>,
  calls: [] as HarnessTurnInput[],
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  DATA_DIR: os.tmpdir(),
  DB_PATH: ":memory:",
}))
vi.mock("@/lib/workstation", () => ({
  closeTakeoverLink: () => {},
  isWorkstationConfigured: () => false,
}))
vi.mock("@/lib/harnesses/detect", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/harnesses/detect")>()),
  harnessAuthStatus: async () => ({ signedIn: true, plan: null }),
}))
vi.mock("@/lib/harnesses/runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/harnesses/runner")>()),
  findHarnessBinary: () => "/fake/claude",
  runHarnessTurn: async (input: HarnessTurnInput) => {
    current.calls.push(input)
    input.onText?.("Done.")
    return {
      text: "Done.",
      sessionId: input.externalSessionId ?? null,
      exitCode: 0,
      error: null,
      images: [],
    }
  },
}))

const { mergeIntoOneChat, unmergeOneChat } = await import("@/lib/one-chat")
const { ensureCanonicalAgentThread, ensureCanonicalSquadThread, createWorker } =
  await import("@/lib/workers")
const { startTurn } = await import("@/lib/agent/runtime")
const { autoCompactThread, AUTO_COMPACT_RATIO, computeThreadContext } =
  await import("@/lib/agent/context")
const { CONTEXT_WARNING_RATIO } = await import("@/components/ghost/context-meter")

beforeEach(() => {
  current.conn = openDb()
  current.calls = []
})
afterEach(() => {
  current.conn?.sqlite.close()
  current.conn = null
})

const T0 = 1_750_000_000_000
const at = (minutes: number) => new Date(T0 + minutes * 60_000)

function seedOwner(owner: { agentId: string } | { squadId: string }) {
  const { db } = current.conn!
  // An older thread and a newer one, each with two messages
  db.insert(schema.threads)
    .values([
      { id: "old", ...owner, title: "Trip", createdAt: at(0), activeAt: at(5) },
      {
        id: "new",
        ...owner,
        title: "Taxes",
        externalSessionId: "sess-new",
        createdAt: at(10),
        activeAt: at(20),
      },
    ])
    .run()
  db.insert(schema.messages)
    .values([
      { id: "o1", threadId: "old", role: "user", parts: [], createdAt: at(1) },
      { id: "o2", threadId: "old", role: "assistant", parts: [], createdAt: at(2) },
      { id: "n1", threadId: "new", role: "user", parts: [], createdAt: at(11) },
      { id: "n2", threadId: "new", role: "assistant", parts: [], createdAt: at(12) },
    ])
    .run()
}

function seedAgent(id = "mira", model: string | null = null) {
  current
    .conn!.db.insert(schema.agents)
    .values({ id, name: "Mira", role: "Helps", model })
    .run()
}

function chat(threadId: string) {
  return current
    .conn!.db.select()
    .from(schema.messages)
    .where(eq(schema.messages.threadId, threadId))
    .orderBy(asc(schema.messages.createdAt), asc(sql`rowid`))
    .all()
}

function snapshot() {
  const { db } = current.conn!
  return {
    threads: db.select().from(schema.threads).orderBy(asc(schema.threads.id)).all(),
    messages: db.select().from(schema.messages).orderBy(asc(schema.messages.id)).all(),
  }
}

describe("mergeIntoOneChat", () => {
  it("merges two threads in time order with a divider at each thread's start", () => {
    seedAgent()
    seedOwner({ agentId: "mira" })
    expect(mergeIntoOneChat(current.conn!.db)).toEqual({ merged: 1 })

    const rows = chat("new")
    expect(rows.map((row) => row.id)).toEqual([
      "divider-old",
      "o1",
      "o2",
      "divider-new",
      "n1",
      "n2",
    ])
    const divider = rows[0]
    expect(divider.role).toBe("system")
    expect(divider.createdAt.getTime()).toBe(at(1).getTime() - 1)
    expect(divider.metadata).toEqual({ threadDivider: true })
    expect(divider.parts).toEqual([
      {
        type: "data-thread-divider",
        data: { title: "Trip", startedAt: at(0).toISOString() },
      },
    ])
    expect(rows.find((row) => row.id === "o1")?.originalThreadId).toBe("old")
    expect(rows.find((row) => row.id === "n1")?.originalThreadId).toBeNull()

    // The old row stays, marked merged; the kept chat keeps its session
    const { threads } = snapshot()
    expect(threads.find((t) => t.id === "old")?.mergedIntoThreadId).toBe("new")
    expect(threads.find((t) => t.id === "new")?.externalSessionId).toBe("sess-new")
    expect(ensureCanonicalAgentThread("mira").id).toBe("new")
  })

  it("changes nothing when run a second time", () => {
    seedAgent()
    seedOwner({ agentId: "mira" })
    mergeIntoOneChat(current.conn!.db)
    const once = snapshot()
    expect(mergeIntoOneChat(current.conn!.db)).toEqual({ merged: 0 })
    expect(snapshot()).toEqual(once)
  })

  it("leaves worker threads out of the merge", () => {
    seedAgent()
    seedOwner({ agentId: "mira" })
    const worker = createWorker({ agentId: "mira", title: "Fix auth" })
    const { db } = current.conn!
    // The worker's thread is the newest, but never becomes the chat
    db.update(schema.threads)
      .set({ activeAt: at(60) })
      .where(eq(schema.threads.id, worker.threadId))
      .run()
    db.insert(schema.messages)
      .values({ id: "w1", threadId: worker.threadId, role: "user", parts: [] })
      .run()

    mergeIntoOneChat(db)
    expect(chat(worker.threadId).map((row) => row.id)).toEqual(["w1"])
    const workerThread = snapshot().threads.find((t) => t.id === worker.threadId)
    expect(workerThread?.mergedIntoThreadId).toBeNull()
    expect(ensureCanonicalAgentThread("mira").id).toBe("new")
  })

  it("points routines at the kept chat", () => {
    seedAgent()
    seedOwner({ agentId: "mira" })
    const { db } = current.conn!
    db.insert(schema.routines)
      .values({
        id: "r1",
        name: "Daily",
        agentId: "mira",
        prompt: "Hi",
        schedule: { kind: "daily", time: "09:00" } as never,
        threadId: "old",
      })
      .run()
    mergeIntoOneChat(db)
    expect(db.select().from(schema.routines).get()?.threadId).toBe("new")
  })

  it("is undone by unmergeOneChat, which restores the original threads", () => {
    seedAgent()
    seedOwner({ agentId: "mira" })
    const before = snapshot()
    mergeIntoOneChat(current.conn!.db)
    unmergeOneChat(current.conn!.db)
    expect(snapshot()).toEqual(before)
  })

  it("merges a squad's threads the same way", () => {
    const { db } = current.conn!
    seedAgent("a1")
    seedAgent("a2")
    db.insert(schema.squads).values({ id: "sq", name: "Crew" }).run()
    seedOwner({ squadId: "sq" })
    mergeIntoOneChat(db)
    expect(chat("new").map((row) => row.id)).toEqual([
      "divider-old",
      "o1",
      "o2",
      "divider-new",
      "n1",
      "n2",
    ])
    expect(ensureCanonicalSquadThread("sq").id).toBe("new")
  })
})

describe("the one chat at runtime", () => {
  it("keeps the newest thread's session and resumes it on the next Claude Code turn", async () => {
    seedAgent("mira", "harness:claude")
    seedOwner({ agentId: "mira" })
    mergeIntoOneChat(current.conn!.db)

    const threadId = ensureCanonicalAgentThread("mira").id
    const run = await startTurn({
      threadId,
      agentId: "mira",
      message: { id: "u-next", role: "user", parts: [{ type: "text", text: "hi" }] },
    })
    await run.ended
    expect(current.calls.map((call) => call.externalSessionId)).toEqual(["sess-new"])
    const args = buildHarnessArgs({
      harness: "claude",
      prompt: "hi",
      externalSessionId: current.calls[0].externalSessionId,
    } as Parameters<typeof buildHarnessArgs>[0])
    expect(args.join(" ")).toContain("--resume sess-new")
  })

  it("sends Telegram messages to the target's one chat and /new creates nothing", () => {
    const bridge = fs.readFileSync(path.join(root, "lib/telegram/bridge.ts"), "utf8")
    const converse = bridge.slice(bridge.indexOf("async function converse("))
    expect(converse.slice(0, converse.indexOf("startTurn("))).toContain(
      "const threadId = oneChat(target)"
    )
    expect(bridge).not.toMatch(/insert\(threads\)/)
    expect(bridge).toContain("Each bot keeps one ongoing chat")
    expect(bridge).not.toContain("/new — start a fresh thread")
    // The one chat a Telegram message lands in is the merged chat
    seedAgent()
    seedOwner({ agentId: "mira" })
    mergeIntoOneChat(current.conn!.db)
    expect(ensureCanonicalAgentThread("mira").id).toBe("new")
  })

  it("auto-compacts API-model threads at 80% without deleting rows, and skips Claude and Antigravity bots", () => {
    expect(AUTO_COMPACT_RATIO).toBe(CONTEXT_WARNING_RATIO)
    seedAgent("mira", "openai/gpt-6-luna")
    const { db } = current.conn!
    db.insert(schema.threads)
      .values({ id: "t", agentId: "mira", externalSessionId: "sess-keep" })
      .run()
    // ~40K tokens per message, 4 of them below 80%, 5 above
    const big = "x".repeat(160_000)
    const add = (threadId: string, i: number) =>
      db
        .insert(schema.messages)
        .values({
          id: `${threadId}-m${i}`,
          threadId,
          role: i % 2 ? "assistant" : "user",
          parts: [{ type: "text", text: big }],
          createdAt: at(i),
        })
        .run()
    for (let i = 0; i < 3; i++) add("t", i)
    expect(autoCompactThread("t")).toBeNull()
    for (let i = 3; i < 6; i++) add("t", i)
    const before = computeThreadContext("t")!.total
    expect(before).toBeGreaterThanOrEqual(0.8 * 200_000)

    const result = autoCompactThread("t")
    expect(result?.compacted).toBe(true)
    const rows = chat("t")
    expect(rows).toHaveLength(7)
    expect(
      rows.filter((row) => row.metadata?.compactedInto === result!.summaryId)
    ).toHaveLength(2)
    expect(computeThreadContext("t")!.total).toBeLessThan(before)
    expect(
      db.select().from(schema.threads).where(eq(schema.threads.id, "t")).get()
        ?.externalSessionId
    ).toBe("sess-keep")

    // Claude and Antigravity bots: autoCompactThread returns null and writes nothing
    for (const [id, model] of [
      ["claude-bot", "harness:claude"],
      ["agy-bot", "harness:agy"],
    ] as const) {
      seedAgent(id, model)
      const tid = `t-${id}`
      db.insert(schema.threads)
        .values({ id: tid, agentId: id, externalSessionId: `sess-${id}` })
        .run()
      for (let i = 0; i < 6; i++) add(tid, i)
      expect(autoCompactThread(tid)).toBeNull()
      expect(chat(tid)).toHaveLength(6)
    }

    // Switched off in Settings, it leaves the API chat alone too
    db.insert(schema.settings).values({ key: "ghost.auto_compact", value: "off" }).run()
    for (let i = 6; i < 12; i++) add("t", i)
    expect(autoCompactThread("t")).toBeNull()
  })
})

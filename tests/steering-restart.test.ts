import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type {
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider"
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test"
import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import type { XirynMessage } from "@/lib/agent/tools"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
  model: null as unknown,
  failCreateModel: false,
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

vi.mock("@/lib/providers/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/providers/registry")>()),
  resolveModelSpec: (spec?: string | null) =>
    spec?.startsWith("harness:") ? spec : "openai/mock",
  createModel: () => {
    if (current.failCreateModel) throw new Error("provider unavailable")
    return current.model
  },
}))

const runtime = await import("@/lib/agent/runtime")
const { getActiveRun, loadMessages, recoverSteers, startTurn, steerRun } = runtime
const { PATCH: steerRoute } = await import("@/app/api/threads/[threadId]/turn/route")

const userMessage = (id: string, value: string): XirynMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text: value }],
})

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
const finish = (unified: "stop" | "tool-calls"): LanguageModelV4StreamPart => ({
  type: "finish",
  finishReason: { unified, raw: unified },
  usage,
})
const reply = (value: string): LanguageModelV4StreamPart[] => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: value },
  { type: "text-end", id: "t" },
  finish("stop"),
]
const toolCall: LanguageModelV4StreamPart[] = [
  { type: "tool-call", toolCallId: "call-1", toolName: "routine_list", input: "{}" },
  finish("tool-calls"),
]

function scriptedModel(
  steps: { parts: LanguageModelV4StreamPart[]; gate?: Promise<void> }[]
) {
  const prompts: LanguageModelV4CallOptions["prompt"][] = []
  const called: (() => void)[] = []
  const calls = steps.map(
    (_, index) => new Promise<void>((resolve) => (called[index] = resolve))
  )
  current.model = new MockLanguageModelV4({
    doStream: async (options) => {
      const index = prompts.length
      prompts.push(options.prompt)
      called[index]?.()
      const step = steps[index] ?? { parts: reply("(unscripted)") }
      await step.gate
      return { stream: convertArrayToReadableStream(step.parts) }
    },
  })
  return { prompts, calls }
}

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { opened, open }
}

const promptText = (message: { content: unknown }) =>
  typeof message.content === "string"
    ? message.content
    : (message.content as { type: string; text?: string }[])
        .map((part) => part.text ?? "")
        .join("")

function createUploadedPicture() {
  const name = `steer-restart-${Date.now()}-${Math.random().toString(36).slice(2)}.png`
  const file = path.join(os.tmpdir(), "uploads", name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7])
  fs.writeFileSync(file, bytes)
  return {
    file,
    part: {
      type: "file" as const,
      mediaType: "image/png",
      url: `/api/media/uploads/${name}`,
    },
  }
}

let threadId: string
let agentId: string
const tempFiles: string[] = []

const patchSteer = (body: unknown) =>
  steerRoute(
    new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ threadId }) }
  )

const allPendingSteers = () => current.conn!.db.select().from(schema.pendingSteers).all()

const batchMsBefore = process.env.XIRYN_STEER_BATCH_MS

beforeEach(() => {
  process.env.XIRYN_STEER_BATCH_MS = "0"
  current.failCreateModel = false
  current.conn = openTestDb()
  const agent = current.conn.db
    .insert(schema.agents)
    .values({ name: "Verdia", role: "Engineer", model: "openai/mock" })
    .returning()
    .get()
  agentId = agent.id
  threadId = current.conn.db
    .insert(schema.threads)
    .values({ agentId: agent.id })
    .returning()
    .get().id
})

afterEach(async () => {
  for (let i = 0; i < 50 && getActiveRun(threadId); i++) {
    await getActiveRun(threadId)?.ended
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  const runsMap = (globalThis as unknown as { __xirynRuns?: Map<string, unknown> })
    .__xirynRuns
  runsMap?.clear()
  current.conn?.sqlite.close()
  current.conn = null
  for (const file of tempFiles.splice(0)) {
    fs.rmSync(file, { force: true })
  }
  if (batchMsBefore === undefined) delete process.env.XIRYN_STEER_BATCH_MS
  else process.env.XIRYN_STEER_BATCH_MS = batchMsBefore
})

describe("steering persistence across restarts", () => {
  it("(a) saves the steer row to pending_steers right after PATCH returns 202 and ignores retried PATCH with same id", async () => {
    const pic = createUploadedPicture()
    tempFiles.push(pic.file)
    const hold = gate()
    const model = scriptedModel([
      { parts: reply("first"), gate: hold.opened },
      { parts: reply("second") },
    ])
    const run = await startTurn({
      threadId,
      message: userMessage("u1", "start"),
      model: "openai/mock",
      effort: "high",
    })
    await model.calls[0]
    run.hasText = true

    const response = await patchSteer({
      id: "steer-a1",
      text: "look at this screenshot",
      images: [pic.part],
    })
    expect(response.status).toBe(202)

    const rows = allPendingSteers()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: "steer-a1",
      threadId,
      text: "look at this screenshot",
      images: [pic.part],
      agentId,
      model: "openai/mock",
      effort: "high",
      readAt: null,
    })

    // Retried PATCH with the same id does not add a second row
    const retry = await patchSteer({
      id: "steer-a1",
      text: "look at this screenshot",
      images: [pic.part],
    })
    expect(retry.status).toBe(202)
    expect(allPendingSteers()).toHaveLength(1)

    // Let the run finish and settle cleanly, leaving no pending rows behind
    hold.open()
    await run.ended
    await model.calls[1]
    await getActiveRun(threadId)?.ended
    expect(allPendingSteers()).toEqual([])
  })

  it("(b) recovers unread steers after a simulated restart and delivers them exactly once", async () => {
    const pic = createUploadedPicture()
    tempFiles.push(pic.file)
    const hold = gate()
    const model = scriptedModel([
      { parts: reply("interrupted"), gate: hold.opened },
      { parts: reply("handled after restart") },
    ])

    const run = await startTurn({ threadId, message: userMessage("u1", "start") })
    await model.calls[0]
    run.hasText = true

    const response = await patchSteer({
      id: "steer-b1",
      text: "don't lose this",
      images: [pic.part],
    })
    expect(response.status).toBe(202)
    expect(allPendingSteers()).toHaveLength(1)

    // Simulate a quit: drop in-memory runs without settling or releasing the gate
    const g = globalThis as unknown as { __xirynRuns?: Map<string, unknown> }
    g.__xirynRuns?.clear()
    expect(getActiveRun(threadId)).toBeUndefined()

    await recoverSteers()
    await model.calls[1]
    await getActiveRun(threadId)?.ended

    // Row is gone, user message is in the transcript with text + picture,
    // and the scripted model received it exactly once
    expect(allPendingSteers()).toEqual([])
    const saved = loadMessages(threadId)
    const recoveredUser = saved.find(
      (message) =>
        message.role === "user" &&
        message.parts.some(
          (part) => part.type === "text" && part.text === "don't lose this"
        )
    )
    expect(recoveredUser).toBeDefined()
    expect(recoveredUser?.parts).toEqual([
      { type: "text", text: "don't lose this" },
      pic.part,
    ])
    expect(model.prompts).toHaveLength(2)
    const lastUser = model.prompts[1].at(-1)!
    expect(lastUser.role).toBe("user")
    expect(promptText(lastUser)).toBe("don't lose this")

    // A second recoverSteers() call does nothing
    await recoverSteers()
    expect(model.prompts).toHaveLength(2)
    expect(
      loadMessages(threadId).filter(
        (message) =>
          message.role === "user" &&
          message.parts.some(
            (part) => part.type === "text" && part.text === "don't lose this"
          )
      )
    ).toHaveLength(1)
  })

  it("(c) deletes the row when a mid-turn steer's reply is saved, so recoverSteers() does not redeliver it", async () => {
    const hold = gate()
    const model = scriptedModel([
      { parts: toolCall, gate: hold.opened },
      { parts: reply("done, logs checked") },
    ])
    const run = await startTurn({ threadId, message: userMessage("u1", "build it") })
    await model.calls[0]
    run.hasText = true

    expect((await patchSteer({ id: "steer-c1", text: "check the logs" })).status).toBe(
      202
    )
    expect(allPendingSteers()).toHaveLength(1)

    hold.open()
    await model.calls[1]
    await run.ended

    // Reply saved and pending row deleted in the same transaction
    expect(allPendingSteers()).toEqual([])
    const messagesBefore = loadMessages(threadId)
    expect(messagesBefore.some((message) => message.id === "steer-c1")).toBe(true)

    // Calling recoverSteers() after restart does nothing
    await recoverSteers()
    expect(model.prompts).toHaveLength(2)
    expect(loadMessages(threadId)).toHaveLength(messagesBefore.length)
  })

  it("(d) saves a read steer whose reply was never saved as a plain user message without starting a turn", async () => {
    const pic = createUploadedPicture()
    tempFiles.push(pic.file)
    const holdStep1 = gate()
    const holdStep2 = gate()
    const model = scriptedModel([
      { parts: toolCall, gate: holdStep1.opened },
      { parts: reply("never saved"), gate: holdStep2.opened },
    ])

    const run = await startTurn({ threadId, message: userMessage("u1", "build it") })
    await model.calls[0]
    run.hasText = true

    expect(
      (
        await patchSteer({
          id: "steer-d1",
          text: "read before crash",
          images: [pic.part],
        })
      ).status
    ).toBe(202)

    // Release step 1 so step 2's prepareStep reads the steer and sets read_at,
    // then hold step 2 so the reply is never saved
    holdStep1.open()
    await model.calls[1]

    const pending = allPendingSteers()
    expect(pending).toHaveLength(1)
    expect(pending[0].readAt).toBeInstanceOf(Date)

    // Simulate a quit before saveReply runs
    const g = globalThis as unknown as { __xirynRuns?: Map<string, unknown> }
    g.__xirynRuns?.clear()

    await recoverSteers()

    // No new turn started, row deleted, steer saved as a plain user message
    expect(getActiveRun(threadId)).toBeUndefined()
    expect(model.prompts).toHaveLength(2)
    expect(allPendingSteers()).toEqual([])
    const recovered = loadMessages(threadId).find((message) => message.id === "steer-d1")
    expect(recovered).toBeDefined()
    expect(recovered?.role).toBe("user")
    expect(recovered?.parts).toEqual([
      { type: "text", text: "read before crash" },
      pic.part,
    ])
  })

  it("(e) returns 500 and queues nothing in memory when the pending_steers insert throws", async () => {
    const hold = gate()
    const model = scriptedModel([{ parts: reply("ok"), gate: hold.opened }])
    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await model.calls[0]
    run.hasText = true

    // Force inserts into pending_steers to throw
    const spy = vi.spyOn(current.conn!.db, "insert").mockImplementationOnce(() => {
      throw new Error("SQLITE_FULL: database or disk is full")
    })
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const response = await patchSteer({ id: "steer-e1", text: "should fail" })
      expect(response.status).toBe(500)
      const body = await response.json()
      expect(body).toEqual({ error: expect.stringContaining("SQLITE_FULL") })
      expect(run.steers).toEqual([])
      expect(run.sent).toEqual([])
      expect(allPendingSteers()).toEqual([])
    } finally {
      spy.mockRestore()
      errorLog.mockRestore()
    }

    hold.open()
    await run.ended
    expect(steerRun(threadId, "after end")).toBeNull()
  })

  it("falls back to saving unread steers as a chat message and deletes rows when startTurn fails during recovery", async () => {
    current
      .conn!.db.insert(schema.pendingSteers)
      .values([
        {
          id: "steer-f1",
          threadId,
          text: "first note",
          images: null,
          agentId,
          model: "openai/mock",
          effort: null,
          readAt: null,
          createdAt: new Date(1000),
        },
        {
          id: "steer-f2",
          threadId,
          text: "second note",
          images: null,
          agentId,
          model: "openai/mock",
          effort: null,
          readAt: null,
          createdAt: new Date(2000),
        },
      ])
      .run()

    current.failCreateModel = true
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      await recoverSteers()
    } finally {
      errorLog.mockRestore()
    }

    expect(allPendingSteers()).toEqual([])
    const saved = loadMessages(threadId)
    expect(saved).toHaveLength(1)
    expect(saved[0].role).toBe("user")
    expect(saved[0].parts).toEqual([{ type: "text", text: "first note\n\nsecond note" }])
  })

  it("applies 0017_pending_steers when upgrading a database already at 0016_turn_context", () => {
    const sqlite = new Database(":memory:")
    try {
      sqlite.exec(
        "CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)"
      )
      sqlite.exec(
        "CREATE TABLE memories (id text PRIMARY KEY NOT NULL, agent_id text, scope text DEFAULT 'bot' NOT NULL, content text NOT NULL, created_at integer NOT NULL)"
      )
      sqlite.exec(
        "CREATE TABLE messages (id text PRIMARY KEY NOT NULL, thread_id text NOT NULL, role text NOT NULL, parts text NOT NULL, metadata text, original_thread_id text, created_at integer NOT NULL)"
      )
      sqlite.exec(
        "CREATE TABLE threads (id text PRIMARY KEY NOT NULL, agent_id text, squad_id text, title text, preview text, active_at integer NOT NULL, created_at integer NOT NULL)"
      )
      sqlite.exec(
        "CREATE TABLE agents (id text PRIMARY KEY NOT NULL, name text NOT NULL, role text NOT NULL, created_at integer NOT NULL, updated_at integer NOT NULL)"
      )
      sqlite
        .prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)")
        .run("0016_turn_context", 1797900000000)

      const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
      migrate(db, {
        migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations"),
      })

      const table = sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pending_steers'"
        )
        .get() as { name: string } | undefined
      expect(table?.name).toBe("pending_steers")

      const cols = (
        sqlite.prepare("PRAGMA table_info(pending_steers)").all() as { name: string }[]
      ).map((col) => col.name)
      expect(cols).toEqual(
        expect.arrayContaining([
          "side_reply_status",
          "side_reply_text",
          "side_reply_summary",
        ])
      )
    } finally {
      sqlite.close()
    }
  })
})

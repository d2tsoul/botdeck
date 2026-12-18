import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import type { XirynMessage } from "@/lib/agent/tools"
import { subscribe as subscribeEvents, type XirynEvent } from "@/lib/events"
import { clearHarnessBinaryCache } from "@/lib/harnesses/runner"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
  fakeBinary: null as string | null,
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

vi.mock("@/lib/harnesses/runner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/harnesses/runner")>()
  return {
    ...actual,
    findHarnessBinary: (harness: "claude" | "agy") =>
      harness === "claude" && current.fakeBinary
        ? current.fakeBinary
        : actual.findHarnessBinary(harness),
    runHarnessTurn: (input: Parameters<typeof actual.runHarnessTurn>[0]) =>
      actual.runHarnessTurn(
        input.harness === "claude" && current.fakeBinary && !input.binaryPath
          ? { ...input, binaryPath: current.fakeBinary }
          : input
      ),
  }
})

const runtime = await import("@/lib/agent/runtime")
const {
  activeThreadIds,
  getActiveRun,
  loadMessages,
  startTurn,
  stopRun,
  stopRunAndWait,
  subscribe,
} = runtime
const {
  DELETE: stopRoute,
  PATCH: steerRoute,
  POST: sendRoute,
} = await import("@/app/api/threads/[threadId]/turn/route")

const SESSION_ID = "1a2b3c4d-5e6f-4789-9abc-def012345678"

const userMessage = (id: string, text: string): XirynMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
})

async function drainStream(stream: ReadableStream<{ type: string }>) {
  const chunks: { type: string; [key: string]: unknown }[] = []
  const reader = stream.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) return chunks
    chunks.push(value)
  }
}

async function waitFor(check: () => boolean, what: string, timeoutMs = 4_000) {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function writeFakeClaude(dir: string, script: string) {
  const file = path.join(dir, "claude")
  fs.writeFileSync(file, `#!${process.execPath}\n${script}`, { mode: 0o755 })
  current.fakeBinary = file
  return file
}

describe.skipIf(process.platform === "win32")("harness idle settle (GHO-302)", () => {
  let dir: string
  let threadId: string
  let agentId: string
  const idleBefore = process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
  const shutdownBefore = process.env.XIRYN_CLAUDE_LINGERING_SHUTDOWN_MS
  const batchBefore = process.env.XIRYN_STEER_BATCH_MS

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-idle-settle-"))
    process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = "10000"
    process.env.XIRYN_STEER_BATCH_MS = "0"
    delete process.env.XIRYN_CLAUDE_LINGERING_SHUTDOWN_MS
    current.conn = openTestDb()
    const agent = current.conn.db
      .insert(schema.agents)
      .values({
        name: "Claude Bot",
        role: "Engineer",
        model: "harness:claude",
        permissionMode: "default",
      })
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
    await stopRunAndWait(threadId, 2_000)
    current.fakeBinary = null
    clearHarnessBinaryCache()
    current.conn?.sqlite.close()
    current.conn = null
    fs.rmSync(dir, { recursive: true, force: true })
    if (idleBefore === undefined) delete process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
    else process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = idleBefore
    if (shutdownBefore === undefined)
      delete process.env.XIRYN_CLAUDE_LINGERING_SHUTDOWN_MS
    else process.env.XIRYN_CLAUDE_LINGERING_SHUTDOWN_MS = shutdownBefore
    if (batchBefore === undefined) delete process.env.XIRYN_STEER_BATCH_MS
    else process.env.XIRYN_STEER_BATCH_MS = batchBefore
  })

  it("settles within 500 ms of result while stdin stays open for 10 s, matching close-path turns and event payloads", async () => {
    const resultTimeFile = path.join(dir, "result-at.txt")
    const usageLine = {
      input_tokens: 120,
      output_tokens: 45,
      cache_read_input_tokens: 30,
      cache_creation_input_tokens: 10,
    }
    const modelUsage = {
      "claude-opus-5-5": { contextWindow: 200_000 },
    }
    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
let started = false
rl.on("line", () => {
  if (started) return
  started = true
  out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION_ID)} })
  out({ type: "assistant", message: { content: [{ type: "text", text: "Quick answer." }] } })
  fs.writeFileSync(${JSON.stringify(resultTimeFile)}, String(Date.now()))
  out({
    type: "result",
    subtype: "success",
    result: "Quick answer.",
    session_id: ${JSON.stringify(SESSION_ID)},
    total_cost_usd: 0.0125,
    usage: ${JSON.stringify(usageLine)},
    modelUsage: ${JSON.stringify(modelUsage)},
  })
})
rl.on("close", () => process.exit(0))
`
    )

    const events: XirynEvent[] = []
    const unsub = subscribeEvents((event) => {
      if ("threadId" in event && event.threadId === threadId) events.push(event)
    })

    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    const chunks = await drainStream(subscribe(run))
    const closedAt = Date.now()
    await run.ended
    unsub()

    const resultAt = Number(fs.readFileSync(resultTimeFile, "utf8"))
    expect(closedAt - resultAt).toBeLessThan(500)
    expect(getActiveRun(threadId)).toBeUndefined()
    expect(activeThreadIds()).not.toContain(threadId)
    expect(chunks.some((c) => c.type === "text-end")).toBe(true)
    expect(chunks.some((c) => c.type === "finish")).toBe(true)

    const saved = loadMessages(threadId)
    expect(saved.map((m) => m.role)).toEqual(["user", "assistant"])
    expect(saved[1].parts).toEqual([{ type: "text", text: "Quick answer." }])

    const turnRows = current
      .conn!.db.select()
      .from(schema.turns)
      .where(eq(schema.turns.threadId, threadId))
      .all()
    expect(turnRows).toHaveLength(1)
    expect(turnRows[0]).toMatchObject({
      id: run.id,
      threadId,
      agentId,
      model: "harness:claude",
      inputTokens: 160,
      outputTokens: 45,
      reasoningTokens: 0,
      cachedTokens: 30,
      steps: 1,
      toolCalls: 0,
      costMicros: 12_500,
      contextTokens: 160,
      contextWindow: 200_000,
      status: "completed",
      error: null,
    })

    const finishedEvents = events.filter((e) => e.type === "turn-finished")
    expect(finishedEvents).toHaveLength(1)
    expect(finishedEvents[0]).toMatchObject({
      type: "turn-finished",
      threadId,
      href: `/a/${agentId}/${threadId}`,
      name: "Claude Bot",
      via: "web",
      preview: "Quick answer.",
      ok: true,
      model: "harness:claude",
    })
  })

  it("reuses the warm process on POST during the idle window without cold-spawning", async () => {
    const logFile = path.join(dir, "invocations.log")
    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
const resumed = process.argv.includes("--resume")
  ? process.argv[process.argv.indexOf("--resume") + 1]
  : null
let turn = 0
rl.on("line", (line) => {
  turn += 1
  const prompt = JSON.parse(line).message?.content ?? ""
  fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ event: "turn", pid: process.pid, turn, resumed, prompt }) + "\\n")
  if (turn === 1) {
    out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION_ID)} })
  }
  const reply = "Answer to: " + prompt
  out({ type: "assistant", message: { content: [{ type: "text", text: reply }] } })
  out({ type: "result", subtype: "success", result: reply, session_id: ${JSON.stringify(SESSION_ID)} })
})
rl.on("close", () => {
  fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ event: "exit", pid: process.pid }) + "\\n")
  process.exit(0)
})
`
    )

    const run1 = await startTurn({ threadId, message: userMessage("u1", "first") })
    await run1.ended
    expect(getActiveRun(threadId)).toBeUndefined()

    // POST during the idle window reuses the warm process directly on stdin
    const postRes = await sendRoute(
      new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
        method: "POST",
        body: JSON.stringify({ message: userMessage("u2", "second") }),
      }),
      { params: Promise.resolve({ threadId }) }
    )
    expect(postRes.status).toBe(200)
    await getActiveRun(threadId)?.ended

    const saved = loadMessages(threadId)
    expect(saved.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"])
    expect(saved[1].parts).toEqual([{ type: "text", text: "Answer to: first" }])
    expect(saved[3].parts).toEqual([{ type: "text", text: "Answer to: second" }])

    const log = fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l))
    // Both turns ran on the exact same warm PID with zero process exit/respawn
    expect(log).toHaveLength(2)
    expect(log[0]).toMatchObject({
      event: "turn",
      turn: 1,
      resumed: null,
      prompt: "first",
    })
    expect(log[1]).toMatchObject({
      event: "turn",
      pid: log[0].pid,
      turn: 2,
      resumed: null,
      prompt: "second",
    })
  })

  it("sends SIGTERM to a lingering process that ignores stdin close when config changes", async () => {
    process.env.XIRYN_CLAUDE_LINGERING_SHUTDOWN_MS = "120"
    const sigFile = path.join(dir, "sig.log")
    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
const resumed = process.argv.includes("--resume")
let started = false
rl.on("line", (line) => {
  if (started) return
  started = true
  const prompt = JSON.parse(line).message?.content ?? ""
  out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION_ID)} })
  out({ type: "assistant", message: { content: [{ type: "text", text: "ok:" + prompt }] } })
  out({ type: "result", subtype: "success", result: "ok:" + prompt, session_id: ${JSON.stringify(SESSION_ID)} })
})
// First process stubbornly ignores stdin close until SIGTERM
if (!resumed) {
  setInterval(() => {}, 1000)
  process.on("SIGTERM", () => {
    fs.appendFileSync(${JSON.stringify(sigFile)}, "SIGTERM\\n")
    process.exit(143)
  })
} else {
  rl.on("close", () => process.exit(0))
}
`
    )

    const run1 = await startTurn({ threadId, message: userMessage("u1", "first") })
    await run1.ended

    // Switching effort invalidates the warm process, forcing drain + SIGTERM fallback
    const run2 = await startTurn({
      threadId,
      message: userMessage("u2", "second"),
      effort: "high",
    })
    await run2.ended

    expect(fs.readFileSync(sigFile, "utf8").trim()).toBe("SIGTERM")
    const saved = loadMessages(threadId)
    expect(saved.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"])
    expect(saved[3].parts).toEqual([{ type: "text", text: "ok:second" }])
  })

  it("returns 409 for PATCH steer during the idle window", async () => {
    writeFakeClaude(
      dir,
      `
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
let started = false
rl.on("line", () => {
  if (started) return
  started = true
  out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION_ID)} })
  out({ type: "assistant", message: { content: [{ type: "text", text: "Done." }] } })
  out({ type: "result", subtype: "success", result: "Done.", session_id: ${JSON.stringify(SESSION_ID)} })
})
rl.on("close", () => process.exit(0))
`
    )

    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await run.ended

    const patchRes = await steerRoute(
      new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
        method: "PATCH",
        body: JSON.stringify({ text: "late steer" }),
      }),
      { params: Promise.resolve({ threadId }) }
    )
    expect(patchRes.status).toBe(409)
  })

  it("sends SIGTERM on DELETE/stopRun during the idle window, returns true, and saves nothing else", async () => {
    const sigFile = path.join(dir, "stopped.log")
    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
let started = false
rl.on("line", () => {
  if (started) return
  started = true
  out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION_ID)} })
  out({ type: "assistant", message: { content: [{ type: "text", text: "First reply." }] } })
  out({ type: "result", subtype: "success", result: "First reply.", session_id: ${JSON.stringify(SESSION_ID)} })
})
process.on("SIGTERM", () => {
  fs.writeFileSync(${JSON.stringify(sigFile)}, "SIGTERM")
  process.exit(143)
})
rl.on("close", () => process.exit(0))
`
    )

    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await run.ended

    const delRes = await stopRoute(
      new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ threadId }) }
    )
    expect(delRes.status).toBe(200)
    expect(await delRes.json()).toEqual({ stopped: true })
    // Second stop returns false now that the lingering process is gone
    expect(stopRun(threadId)).toBe(false)

    await waitFor(() => fs.existsSync(sigFile), "SIGTERM to reach lingering claude")
    expect(fs.readFileSync(sigFile, "utf8")).toBe("SIGTERM")

    // Give close handler a moment to run and confirm nothing extra is saved
    await new Promise((resolve) => setTimeout(resolve, 60))
    const saved = loadMessages(threadId)
    expect(saved.map((m) => m.role)).toEqual(["user", "assistant"])
    const turnRows = current
      .conn!.db.select()
      .from(schema.turns)
      .where(eq(schema.turns.threadId, threadId))
      .all()
    expect(turnRows).toHaveLength(1)
  })

  it("wakes a new Run and emits turn-started when the lingering process produces late stdout", async () => {
    const triggerFile = path.join(dir, "emit-late")
    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
let started = false
rl.on("line", () => {
  if (started) return
  started = true
  out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION_ID)} })
  out({ type: "assistant", message: { content: [{ type: "text", text: "Started background task." }] } })
  out({
    type: "result",
    subtype: "success",
    result: "Started background task.",
    session_id: ${JSON.stringify(SESSION_ID)},
    usage: { input_tokens: 10, output_tokens: 5 },
  })
  const check = () => {
    if (fs.existsSync(${JSON.stringify(triggerFile)})) {
      out({ type: "assistant", message: { content: [{ type: "text", text: "Background task finished!" }] } })
      out({
        type: "result",
        subtype: "success",
        result: "Background task finished!",
        session_id: ${JSON.stringify(SESSION_ID)},
        usage: { input_tokens: 20, output_tokens: 8 },
      })
      return
    }
    setTimeout(check, 15)
  }
  check()
})
rl.on("close", () => process.exit(0))
`
    )

    const events: XirynEvent[] = []
    const unsub = subscribeEvents((event) => {
      if ("threadId" in event && event.threadId === threadId) events.push(event)
    })

    const run1 = await startTurn({ threadId, message: userMessage("u1", "run bg") })
    await run1.ended
    expect(getActiveRun(threadId)).toBeUndefined()

    // Trigger late background output during the idle window
    fs.writeFileSync(triggerFile, "1")

    await waitFor(
      () => events.filter((e) => e.type === "turn-finished").length === 2,
      "second turn-finished from late stdout"
    )
    await getActiveRun(threadId)?.ended
    unsub()

    const startedEvents = events.filter((e) => e.type === "turn-started")
    const finishedEvents = events.filter((e) => e.type === "turn-finished")
    expect(startedEvents).toHaveLength(2)
    expect(finishedEvents).toHaveLength(2)
    expect(finishedEvents[0]).toMatchObject({
      preview: "Started background task.",
      ok: true,
    })
    expect(finishedEvents[1]).toMatchObject({
      preview: "Background task finished!",
      ok: true,
    })

    const saved = loadMessages(threadId)
    expect(saved.map((m) => m.role)).toEqual(["user", "assistant", "assistant"])
    expect(saved[1].parts).toEqual([{ type: "text", text: "Started background task." }])
    expect(saved[2].parts).toEqual([{ type: "text", text: "Background task finished!" }])

    const turnRows = current
      .conn!.db.select()
      .from(schema.turns)
      .where(eq(schema.turns.threadId, threadId))
      .all()
    expect(turnRows).toHaveLength(2)
    expect(turnRows[0].id).toBe(run1.id)
    expect(turnRows[1].id).not.toBe(run1.id)
    expect(turnRows[0]).toMatchObject({
      inputTokens: 10,
      outputTokens: 5,
      status: "completed",
    })
    expect(turnRows[1]).toMatchObject({
      inputTokens: 20,
      outputTokens: 8,
      status: "completed",
    })
  })

  it("settles once on close when claude crashes without a result", async () => {
    writeFakeClaude(
      dir,
      `
process.stderr.write("boom\\n")
process.exit(2)
`
    )

    const events: XirynEvent[] = []
    const unsub = subscribeEvents((event) => {
      if ("threadId" in event && event.threadId === threadId) events.push(event)
    })

    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await run.ended
    unsub()

    const finishedEvents = events.filter((e) => e.type === "turn-finished")
    expect(finishedEvents).toHaveLength(1)
    expect(finishedEvents[0]).toMatchObject({ ok: false, error: "boom" })
    const turnRows = current
      .conn!.db.select()
      .from(schema.turns)
      .where(eq(schema.turns.threadId, threadId))
      .all()
    expect(turnRows).toHaveLength(1)
    expect(turnRows[0]).toMatchObject({ status: "failed", error: "boom" })
  })
})

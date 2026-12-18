import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import type { XirynMessage } from "@/lib/agent/tools"
import {
  clearHarnessBinaryCache,
  SIDE_REPLY_SYSTEM_NOTE,
  STEER_SYSTEM_NOTE,
} from "@/lib/harnesses/runner"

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

const runtime = await import("@/lib/agent/runtime")
const {
  getActiveRun,
  loadMessages,
  recoverSteers,
  runningTurnNote,
  sideReplyMessageId,
  sideReplySummary,
  splitSteers,
  startTurn,
  steerRun,
  stopRun,
} = runtime
const { splitAtSteers } = await import("@/components/thread/transcript")

const userMessage = (id: string, value: string): XirynMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text: value }],
})

async function waitFor(check: () => boolean, what: string, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  throw new Error(`timed out waiting for ${what}`)
}

const MAIN_SESSION = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
const FORK_SESSION = "11111111-2222-3333-4444-555555555555"

type StubOptions = {
  // Delay emitting the main session_id until `<dir>/release-session` exists
  holdSessionId?: boolean
  // Make forked side-reply processes exit non-zero
  failSideReply?: boolean
  // Hold forked side-reply processes until `<dir>/release-side-<n>` or `release-side-all`
  holdSideReply?: boolean
  // After echoing buffered steers on `release("main")`, wait for `release("main-end")`
  holdAfterEcho?: boolean
  // Steer ids to keep buffered on `release("main")` and echo only on `release("main-end")`
  deferEchoIds?: string[]
  // Extra delay (ms) inside each side reply so concurrency can be detected
  sideDelayMs?: number
  // Custom text for side replies
  sideReplyText?: string
  // Emit an assistant tool_use line after "Main started"
  mainToolUse?: string
  // Skip emitting "Main started" so the main turn has no text and no tools yet
  silentStart?: boolean
  // After `<dir>/release-mid` exists, emit extra text/tool before waiting for `main`
  midMainEvent?: { text: string; tool?: string }
}

// Writes a stub `claude` binary into `dir` that:
// - for main turns: simulates a 60 s tool call (releasable early via `release("main")`),
//   buffering stdin steers until the tool call ends, then echoing them and finishing
// - for `--fork-session` side replies: logs args & prompt, streams text, and exits
function createSideReplyStub(dir: string, options: StubOptions = {}) {
  const file = path.join(dir, "claude")
  const mainStdinLog = path.join(dir, "main-stdin.log")
  const sideLog = path.join(dir, "side-calls.log")
  const sideKilledLog = path.join(dir, "side-killed.log")
  const activeSideFile = path.join(dir, "side-active.txt")
  const overlapFile = path.join(dir, "side-overlap.txt")
  fs.writeFileSync(mainStdinLog, "")
  fs.writeFileSync(sideLog, "")
  fs.writeFileSync(sideKilledLog, "")

  const script = `
const fs = require("node:fs")
const path = require("node:path")
const readline = require("node:readline")

const dir = ${JSON.stringify(dir)}
const opts = ${JSON.stringify(options)}
const mainStdinLog = ${JSON.stringify(mainStdinLog)}
const sideLog = ${JSON.stringify(sideLog)}
const sideKilledLog = ${JSON.stringify(sideKilledLog)}
const activeSideFile = ${JSON.stringify(activeSideFile)}
const overlapFile = ${JSON.stringify(overlapFile)}
const MAIN_SESSION = ${JSON.stringify(MAIN_SESSION)}
const FORK_SESSION = ${JSON.stringify(FORK_SESSION)}

const args = process.argv.slice(2)
const out = (event) => process.stdout.write(JSON.stringify(event) + "\\n")
const released = (name) =>
  fs.existsSync(path.join(dir, "release-" + name)) ||
  fs.existsSync(path.join(dir, "release-all"))
const until = (name, maxMs = 60_000) =>
  new Promise((resolve) => {
    const deadline = Date.now() + maxMs
    const check = () => {
      if (released(name) || Date.now() >= deadline) return resolve()
      setTimeout(check, 15)
    }
    check()
  })

const isFork = args.includes("--fork-session")
const rl = readline.createInterface({ input: process.stdin })

if (isFork) {
  let handled = false
  let currentCallIndex = 0
  const cleanup = () => {
    try {
      if (fs.existsSync(activeSideFile) && fs.readFileSync(activeSideFile, "utf8") === String(process.pid)) {
        fs.rmSync(activeSideFile, { force: true })
      }
    } catch {}
  }
  process.on("SIGTERM", () => {
    cleanup()
    fs.appendFileSync(sideKilledLog, JSON.stringify({ callIndex: currentCallIndex, pid: process.pid }) + "\\n")
    process.exit(143)
  })
  rl.on("line", async (line) => {
    if (handled) return
    handled = true
    const parsed = JSON.parse(line)
    const prompt = typeof parsed.message.content === "string"
      ? parsed.message.content
      : parsed.message.content.map((b) => b.text || "").join("")

    // Detect overlapping concurrent side replies
    if (fs.existsSync(activeSideFile)) {
      fs.appendFileSync(overlapFile, "overlap\\n")
    }
    fs.writeFileSync(activeSideFile, String(process.pid))

    const existing = fs.readFileSync(sideLog, "utf8").trim().split("\\n").filter(Boolean)
    const callIndex = existing.length + 1
    currentCallIndex = callIndex
    fs.appendFileSync(
      sideLog,
      JSON.stringify({ callIndex, pid: process.pid, args, prompt, startedAt: Date.now() }) + "\\n"
    )

    if (opts.holdSideReply) {
      await until("side-" + callIndex, 10_000)
    }
    if (opts.sideDelayMs) {
      await new Promise((r) => setTimeout(r, opts.sideDelayMs))
    }

    if (opts.failSideReply) {
      cleanup()
      process.stderr.write("fork failed on purpose\\n")
      process.exit(1)
    }

    const reply = opts.sideReplyText || ("Side answer " + callIndex + " for: " + prompt)
    out({ type: "system", subtype: "init", session_id: FORK_SESSION + "-" + callIndex })
    out({ type: "assistant", message: { content: [{ type: "text", text: reply }] } })
    out({ type: "result", subtype: "success", result: reply, session_id: FORK_SESSION + "-" + callIndex })
    cleanup()
  })
  rl.on("close", () => process.exit(0))
  return
}

// Main turn process: simulates a 60 s tool call before reading any mid-turn stdin
let started = false
let finished = false
let closed = false
const buffered = []

rl.on("line", async (line) => {
  fs.appendFileSync(mainStdinLog, line + "\\n")
  if (!started) {
    started = true
    if (!opts.holdSessionId) {
      out({ type: "system", subtype: "init", session_id: MAIN_SESSION })
    }
    out(JSON.parse(line))
    if (!opts.silentStart) {
      out({ type: "assistant", message: { content: [{ type: "text", text: "Main started" }] } })
    }
    if (opts.mainToolUse) {
      out({
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: "t-main", name: opts.mainToolUse, input: {} }],
        },
      })
    }
    if (opts.holdSessionId) {
      await until("session", 10_000)
      out({ type: "system", subtype: "init", session_id: MAIN_SESSION })
    }
    if (opts.midMainEvent) {
      await until("mid", 10_000)
      const content = [{ type: "text", text: opts.midMainEvent.text }]
      if (opts.midMainEvent.tool) {
        content.push({ type: "tool_use", id: "t-mid", name: opts.midMainEvent.tool, input: {} })
      }
      out({ type: "assistant", message: { content } })
    }
    // Simulated 60 s long tool call
    await until("main", 60_000)
    const deferIds = new Set(opts.deferEchoIds || [])
    const deferred = []
    for (const queued of buffered.splice(0)) {
      const parsed = JSON.parse(queued)
      const content = typeof parsed.message?.content === "string" ? parsed.message.content : ""
      const match = /^\\[steer:([^\\]:]+)\\]/.exec(content)
      if (match && deferIds.has(match[1])) {
        deferred.push(queued)
      } else {
        out(parsed)
      }
    }
    if (opts.holdAfterEcho) {
      await until("main-end", 60_000)
    }
    for (const queued of [...deferred, ...buffered.splice(0)]) {
      out(JSON.parse(queued))
    }
    out({ type: "assistant", message: { content: [{ type: "text", text: "Main finished" }] } })
    out({ type: "result", subtype: "success", result: "Main finished", session_id: MAIN_SESSION })
    finished = true
    if (closed) process.exit(0)
    return
  }
  if (!finished) {
    buffered.push(line)
    return
  }
  out(JSON.parse(line))
})

rl.on("close", () => {
  closed = true
  if (finished) process.exit(0)
})
`
  fs.writeFileSync(file, `#!${process.execPath}\n${script}`, { mode: 0o755 })

  return {
    file,
    release: (name: string) => fs.writeFileSync(path.join(dir, `release-${name}`), ""),
    mainStdinLines: () =>
      (fs.existsSync(mainStdinLog) ? fs.readFileSync(mainStdinLog, "utf8") : "")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line).message.content as string),
    sideCalls: () =>
      (fs.existsSync(sideLog) ? fs.readFileSync(sideLog, "utf8") : "")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map(
          (line) =>
            JSON.parse(line) as {
              callIndex: number
              pid: number
              args: string[]
              prompt: string
              startedAt: number
            }
        ),
    killedSideCalls: () =>
      (fs.existsSync(sideKilledLog) ? fs.readFileSync(sideKilledLog, "utf8") : "")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { callIndex: number; pid: number }),
    hadOverlap: () => fs.existsSync(overlapFile),
  }
}

describe.skipIf(process.platform === "win32")(
  "side replies while Claude Code works",
  () => {
    let dir: string
    let threadId: string
    const pathBefore = process.env.PATH
    const idleBefore = process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
    const sideAfterBefore = process.env.XIRYN_SIDE_REPLY_AFTER_MS
    const batchMsBefore = process.env.XIRYN_STEER_BATCH_MS

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "side-reply-"))
      process.env.PATH = `${dir}${path.delimiter}${pathBefore ?? ""}`
      process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = "50"
      process.env.XIRYN_SIDE_REPLY_AFTER_MS = "120"
      process.env.XIRYN_STEER_BATCH_MS = "0"
      clearHarnessBinaryCache()
      current.conn = openTestDb()
      const agent = current.conn.db
        .insert(schema.agents)
        .values({
          name: "Forge",
          role: "Engineer",
          model: "harness:claude",
          permissionMode: "default",
        })
        .returning()
        .get()
      threadId = current.conn.db
        .insert(schema.threads)
        .values({ agentId: agent.id })
        .returning()
        .get().id
    })

    afterEach(async () => {
      fs.writeFileSync(path.join(dir, "release-all"), "")
      for (let i = 0; i < 50 && getActiveRun(threadId); i++) {
        stopRun(threadId)
        await getActiveRun(threadId)?.ended
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      const g = globalThis as unknown as { __xirynRuns?: Map<string, unknown> }
      g.__xirynRuns?.clear()
      current.conn?.sqlite.close()
      current.conn = null
      process.env.PATH = pathBefore
      if (idleBefore === undefined) delete process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
      else process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = idleBefore
      if (sideAfterBefore === undefined) delete process.env.XIRYN_SIDE_REPLY_AFTER_MS
      else process.env.XIRYN_SIDE_REPLY_AFTER_MS = sideAfterBefore
      if (batchMsBefore === undefined) delete process.env.XIRYN_STEER_BATCH_MS
      else process.env.XIRYN_STEER_BATCH_MS = batchMsBefore
      clearHarnessBinaryCache()
      fs.rmSync(dir, { recursive: true, force: true })
    })

    it("answers a mid-turn steer via --resume --fork-session while a 60 s tool call runs, sends the answered note, and keeps order on reload", async () => {
      const stub = createSideReplyStub(dir)
      const run = await startTurn({
        threadId,
        message: userMessage("u1", "run long build"),
      })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      // Steer pushed while the main turn is inside its 60 s tool call
      const steer = steerRun(threadId, "what port is dev on?", "s1")
      expect(steer).toEqual({ id: "s1", text: "what port is dev on?", held: false })

      // Side reply streams BEFORE the 60 s tool call is released
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { data?: { status?: string; text?: string } }).data?.status === "done"
          ),
        "side reply to finish while main turn is busy"
      )

      // Main turn is still active and has NOT finished yet
      expect(run.done).toBe(false)
      expect(
        run.chunks.some(
          (c) => c.type === "text-delta" && String(c.delta).includes("Main finished")
        )
      ).toBe(false)

      // Side process received --resume <mainSessionId>, --fork-session, and SIDE_REPLY_SYSTEM_NOTE
      const calls = stub.sideCalls()
      expect(calls).toHaveLength(1)
      expect(calls[0].args).toContain("--resume")
      expect(calls[0].args[calls[0].args.indexOf("--resume") + 1]).toBe(MAIN_SESSION)
      expect(calls[0].args).toContain("--fork-session")
      expect(calls[0].args.join(" ")).toContain(SIDE_REPLY_SYSTEM_NOTE)

      // Forked session id NEVER overwrote threads.externalSessionId
      const threadRow = current.conn!.db.select().from(schema.threads).get()
      expect(threadRow?.externalSessionId).toBe(MAIN_SESSION)

      // Answered note reached main stdin with [steer:s1:answered] AFTER the plain [steer:s1] line
      await waitFor(
        () => stub.mainStdinLines().some((l) => l.startsWith("[steer:s1:answered]")),
        "answered note on main stdin"
      )
      const stdinLines = stub.mainStdinLines()
      const plainIdx = stdinLines.findIndex((l) => l.startsWith("[steer:s1]\n"))
      const answeredIdx = stdinLines.findIndex((l) => l.startsWith("[steer:s1:answered]"))
      expect(plainIdx).toBeGreaterThan(-1)
      expect(answeredIdx).toBeGreaterThan(plainIdx)
      const noteLine = stdinLines[answeredIdx]
      expect(noteLine).toContain("Already answered in a side reply:")
      expect(noteLine).toContain(
        "Don't repeat it; change course only if it asked you to."
      )

      // pending_steers recorded side-reply state & summary while main turn still runs
      const pendingRow = current.conn!.db.select().from(schema.pendingSteers).get()
      expect(pendingRow).toMatchObject({
        id: "s1",
        sideReplyStatus: "done",
        sideReplyText: "Side answer 1 for: what port is dev on?",
        sideReplySummary: "Side answer 1 for: what port is dev on?",
      })

      // Release the 60 s tool call; main turn finishes with its own output
      stub.release("main")
      await run.ended

      // Exactly one data-steer and one done data-side-reply for s1; later echo started no second fork
      expect(
        run.chunks.filter(
          (c) => c.type === "data-steer" && (c as { id?: string }).id === "s1"
        )
      ).toHaveLength(1)
      expect(
        run.chunks.filter(
          (c) =>
            c.type === "data-side-reply" &&
            (c as { id?: string; data?: { status?: string } }).id === "s1" &&
            (c as { data?: { status?: string } }).data?.status === "done"
        )
      ).toHaveLength(1)
      expect(stub.sideCalls()).toHaveLength(1)
      expect(getActiveRun(threadId)).toBeUndefined()
      expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])

      // Reloaded messages have exact order: user1, main before, steer user, side-reply, main after
      const saved = loadMessages(threadId)
      expect(saved.map((m) => m.role)).toEqual([
        "user",
        "assistant",
        "user",
        "assistant",
        "assistant",
      ])
      expect(saved[1].parts).toEqual([{ type: "text", text: "Main started" }])
      expect(saved[2]).toMatchObject({
        id: "s1",
        parts: [{ type: "text", text: "what port is dev on?" }],
      })
      expect(saved[3]).toMatchObject({
        id: sideReplyMessageId("s1"),
        parts: [{ type: "text", text: "Side answer 1 for: what port is dev on?" }],
        metadata: expect.objectContaining({ sideReply: true }),
      })
      expect(saved[4].parts).toEqual([{ type: "text", text: "Main finished" }])
    })

    it("(criterion 5) does not start a side reply when main echoes the steer before SIDE_REPLY_AFTER_MS", async () => {
      process.env.XIRYN_SIDE_REPLY_AFTER_MS = "1000"
      const stub = createSideReplyStub(dir)
      const run = await startTurn({ threadId, message: userMessage("u1", "quick task") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )
      steerRun(threadId, "use tabs", "s-fast")
      await waitFor(
        () => stub.mainStdinLines().some((l) => l.includes("s-fast")),
        "main to receive s-fast on stdin"
      )
      // Release main right away so it echoes s-fast well before 1000 ms
      stub.release("main")
      await run.ended

      expect(stub.sideCalls()).toEqual([])
      expect(run.chunks.some((c) => c.type === "data-side-reply")).toBe(false)
      expect(run.chunks.filter((c) => c.type === "data-steer")).toHaveLength(1)
    })

    it("(criterion 5) waits for onSessionId when the main turn has no session id yet", async () => {
      const stub = createSideReplyStub(dir, { holdSessionId: true })
      const run = await startTurn({ threadId, message: userMessage("u1", "slow init") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "hello early", "s-wait")
      // Wait past SIDE_REPLY_AFTER_MS while session_id is still withheld
      await new Promise((r) => setTimeout(r, 250))
      expect(stub.sideCalls()).toEqual([])

      // Now release the session_id; side reply should start immediately with MAIN_SESSION
      stub.release("session")
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { data?: { status?: string } }).data?.status === "done"
          ),
        "side reply after session_id arrives"
      )
      expect(stub.sideCalls()).toHaveLength(1)
      expect(stub.sideCalls()[0].args).toContain(MAIN_SESSION)

      stub.release("main")
      await run.ended
    })

    it("(criterion 6) runs multiple unread steers sequentially in send order, each bubble after its own message", async () => {
      const stub = createSideReplyStub(dir, { sideDelayMs: 80 })
      const run = await startTurn({ threadId, message: userMessage("u1", "big build") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "first question", "s1")
      await new Promise((r) => setTimeout(r, 20))
      steerRun(threadId, "second question", "s2")

      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { id?: string; data?: { status?: string } }).id === "s2" &&
              (c as { data?: { status?: string } }).data?.status === "done"
          ),
        "both side replies to finish"
      )

      expect(stub.hadOverlap()).toBe(false)
      expect(stub.sideCalls().map((c) => c.prompt)).toEqual([
        "first question",
        "second question",
      ])

      stub.release("main")
      await run.ended

      const saved = loadMessages(threadId).slice(1)
      expect(saved.map((m) => [m.role, m.id])).toEqual([
        ["assistant", expect.any(String)],
        ["user", "s1"],
        ["assistant", sideReplyMessageId("s1")],
        ["user", "s2"],
        ["assistant", sideReplyMessageId("s2")],
        ["assistant", expect.any(String)],
      ])
    })

    it("(criterion 8) aborts both main and side-reply processes on Stop", async () => {
      const stub = createSideReplyStub(dir, { holdSideReply: true })
      const run = await startTurn({ threadId, message: userMessage("u1", "build") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "still running?", "s-stop")
      await waitFor(() => stub.sideCalls().length === 1, "side reply process to spawn")

      // Both main and side reply are still running
      expect(run.done).toBe(false)

      // Stop aborts both main and the forked side-reply process and ends the run
      expect(stopRun(threadId)).toBe(true)
      await run.ended
      expect(run.done).toBe(true)
      expect(run.controller.signal.aborted).toBe(true)
      expect(stub.killedSideCalls().map((c) => c.callIndex)).toContain(1)
    })

    it("cancels a running side reply when main echoes the steer first (race)", async () => {
      const stub = createSideReplyStub(dir, {
        holdSideReply: true,
        holdAfterEcho: true,
      })
      const run = await startTurn({ threadId, message: userMessage("u1", "build") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "quick question", "s1")
      await waitFor(() => stub.sideCalls().length === 1, "side call 1 to start")

      // Main echoes s1 before side call 1 finishes
      stub.release("main")

      // Live stream publishes a blank done part to clear the streaming bubble, and fork is killed
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { id?: string }).id === "s1" &&
              (c as { data?: { status?: string; text?: string } }).data?.status ===
                "done" &&
              (c as { data?: { text?: string } }).data?.text === ""
          ),
        "blank done side-reply chunk after race cancel"
      )
      await waitFor(
        () => stub.killedSideCalls().some((c) => c.callIndex === 1),
        "forked side-reply process to be killed"
      )

      // No answered note written to main stdin, and no error bubble shown
      expect(stub.mainStdinLines().some((l) => l.startsWith("[steer:s1:answered]"))).toBe(
        false
      )
      expect(
        run.chunks.some(
          (c) =>
            c.type === "data-side-reply" &&
            (c as { data?: { status?: string } }).data?.status === "error"
        )
      ).toBe(false)

      // DB row has readAt set and sideReplyStatus reset to null before saveReply deletes it
      const pendingRow = current.conn!.db.select().from(schema.pendingSteers).get()
      expect(pendingRow).toMatchObject({
        id: "s1",
        sideReplyStatus: null,
      })
      expect(pendingRow?.readAt).toBeInstanceOf(Date)

      // Finish main turn and verify saved messages have the steer bubble and no side reply
      stub.release("main-end")
      await run.ended

      expect(
        run.chunks.filter(
          (c) => c.type === "data-steer" && (c as { id?: string }).id === "s1"
        )
      ).toHaveLength(1)
      expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])

      const saved = loadMessages(threadId)
      expect(saved.some((m) => m.id === sideReplyMessageId("s1"))).toBe(false)
      expect(saved.some((m) => m.parts.some((p) => p.type === "data-side-reply"))).toBe(
        false
      )
      expect(saved.map((m) => [m.role, m.id])).toEqual([
        ["user", "u1"],
        ["assistant", expect.any(String)],
        ["user", "s1"],
        ["assistant", expect.any(String)],
      ])
    })

    it("recovers a race-cancelled steer as a normal read steer with no side reply and no re-dispatch", async () => {
      const stub = createSideReplyStub(dir, {
        holdSideReply: true,
        holdAfterEcho: true,
      })
      const run = await startTurn({ threadId, message: userMessage("u1", "build") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "race then crash", "s-race-rec")
      await waitFor(() => stub.sideCalls().length === 1, "side call 1 to start")
      stub.release("main")
      await waitFor(() => {
        const row = current.conn!.db.select().from(schema.pendingSteers).get()
        return Boolean(row && row.readAt !== null && row.sideReplyStatus === null)
      }, "pending_steers updated after race cancel")

      // Simulate a crash before the main turn finishes
      stopRun(threadId)
      const g = globalThis as unknown as { __xirynRuns?: Map<string, unknown> }
      g.__xirynRuns?.clear()
      const callsBefore = stub.sideCalls().length

      await recoverSteers()

      expect(getActiveRun(threadId)).toBeUndefined()
      expect(stub.sideCalls()).toHaveLength(callsBefore)
      expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])

      const saved = loadMessages(threadId)
      expect(saved.find((m) => m.id === "s-race-rec")).toMatchObject({
        role: "user",
        parts: [{ type: "text", text: "race then crash" }],
      })
      expect(saved.some((m) => m.id === sideReplyMessageId("s-race-rec"))).toBe(false)
    })

    it("continues the side-reply queue for a second steer after the first side reply is race-cancelled", async () => {
      const stub = createSideReplyStub(dir, {
        holdSideReply: true,
        holdAfterEcho: true,
        deferEchoIds: ["s2"],
      })
      const run = await startTurn({ threadId, message: userMessage("u1", "build") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "first question", "s1")
      await waitFor(() => stub.sideCalls().length === 1, "side call 1 to start")

      steerRun(threadId, "second question", "s2")
      await new Promise((r) => setTimeout(r, 200))

      // Main echoes s1 (cancelling side call 1) while s2 remains unread by main
      stub.release("main")
      await waitFor(() => stub.sideCalls().length === 2, "side call 2 to start")

      // Release side call 2 so it finishes cleanly
      stub.release("side-2")
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { id?: string }).id === "s2" &&
              (c as { data?: { status?: string; text?: string } }).data?.status ===
                "done" &&
              Boolean((c as { data?: { text?: string } }).data?.text)
          ),
        "side reply 2 to finish"
      )

      stub.release("main-end")
      await run.ended

      expect(stub.sideCalls().map((c) => c.prompt)).toEqual([
        "first question",
        "second question",
      ])
      const saved = loadMessages(threadId)
      expect(saved.some((m) => m.id === sideReplyMessageId("s1"))).toBe(false)
      expect(saved.find((m) => m.id === sideReplyMessageId("s2"))).toMatchObject({
        role: "assistant",
        parts: [{ type: "text", text: "Side answer 2 for: second question" }],
      })
    })

    it("gives no side reply to a second steer echoed by main while the first side reply is running", async () => {
      const stub = createSideReplyStub(dir, { holdSideReply: true })
      const run = await startTurn({ threadId, message: userMessage("u1", "build") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "first question", "s1")
      await waitFor(() => stub.sideCalls().length === 1, "side call 1 to start")

      steerRun(threadId, "second question", "s2")
      // Wait past XIRYN_SIDE_REPLY_AFTER_MS (120 ms) so s2 enters the side-reply queue
      await new Promise((r) => setTimeout(r, 200))

      // Main echoes both s1 and s2 and finishes
      stub.release("main")
      await run.ended

      // Exactly 1 fork call (s1 only); s2 was marked read with no side reply
      expect(stub.sideCalls()).toHaveLength(1)
      expect(
        run.chunks.some(
          (c) => c.type === "data-side-reply" && (c as { id?: string }).id === "s2"
        )
      ).toBe(false)
      expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])

      const saved = loadMessages(threadId)
      expect(saved.find((m) => m.id === "s2")).toMatchObject({
        role: "user",
        parts: [{ type: "text", text: "second question" }],
      })
      expect(saved.some((m) => m.id === sideReplyMessageId("s1"))).toBe(false)
      expect(saved.some((m) => m.id === sideReplyMessageId("s2"))).toBe(false)
    })

    it("(criterion 9) shows a short error when a side reply fails, continues main, and delivers the steer unanswered", async () => {
      const stub = createSideReplyStub(dir, { failSideReply: true })
      const run = await startTurn({ threadId, message: userMessage("u1", "build") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "check tests too", "s-fail")
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { data?: { status?: string } }).data?.status === "error"
          ),
        "side reply error chunk"
      )

      // No answered note was sent; steer remains in run.sent for main turn
      expect(
        stub.mainStdinLines().some((l) => l.startsWith("[steer:s-fail:answered]"))
      ).toBe(false)
      expect(run.sent.map((s) => s.id)).toEqual(["s-fail"])
      const pendingRow = current.conn!.db.select().from(schema.pendingSteers).get()
      expect(pendingRow?.sideReplyStatus).toBe("failed")
      expect(pendingRow?.readAt).toBeNull()

      // Main turn continues, echoes the unanswered steer, and finishes normally
      stub.release("main")
      await run.ended

      expect(run.chunks.filter((c) => c.type === "data-steer")).toHaveLength(1)
      expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])
      const saved = loadMessages(threadId)
      expect(saved.some((m) => m.id === "s-fail")).toBe(true)
      const sideMsg = saved.find((m) => m.id === sideReplyMessageId("s-fail"))
      expect(sideMsg).toBeDefined()
      expect(
        sideMsg?.parts.some(
          (p) =>
            p.type === "data-side-reply" &&
            Boolean((p as { data?: { error?: string } }).data?.error)
        )
      ).toBe(true)
    })

    it("(criterion 10) recoverSteers() never re-answers a side-replied steer and keeps both messages in the thread", async () => {
      const stub = createSideReplyStub(dir)
      const run = await startTurn({ threadId, message: userMessage("u1", "build") })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "what is the ETA?", "s-rec")
      await waitFor(
        () =>
          current.conn!.db.select().from(schema.pendingSteers).get()?.sideReplyStatus ===
          "done",
        "pending_steers side_reply_status=done"
      )

      // Simulate a server crash before the main turn finishes or saves
      stopRun(threadId)
      const g = globalThis as unknown as { __xirynRuns?: Map<string, unknown> }
      g.__xirynRuns?.clear()
      const callsBefore = stub.sideCalls().length

      await recoverSteers()

      // No new turn started, no second answer, row deleted, both messages saved
      expect(getActiveRun(threadId)).toBeUndefined()
      expect(stub.sideCalls()).toHaveLength(callsBefore)
      expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])

      const saved = loadMessages(threadId)
      const userMsg = saved.find((m) => m.id === "s-rec")
      const sideMsg = saved.find((m) => m.id === sideReplyMessageId("s-rec"))
      expect(userMsg).toMatchObject({
        role: "user",
        parts: [{ type: "text", text: "what is the ETA?" }],
      })
      expect(sideMsg).toMatchObject({
        role: "assistant",
        parts: [{ type: "text", text: "Side answer 1 for: what is the ETA?" }],
      })
    })

    it("(criteria 4, 11, 12) truncates summaries to <=200 chars, notes backgrounding in STEER_SYSTEM_NOTE, and splits data-side-reply cleanly", () => {
      expect(sideReplySummary("  hello\n\nworld  ")).toBe("hello world")
      const long = sideReplySummary("a ".repeat(150))
      expect(long.length).toBeLessThanOrEqual(200)
      expect(long.endsWith("…")).toBe(true)

      expect(STEER_SYSTEM_NOTE).toMatch(/background/i)

      const combined: XirynMessage = {
        id: "m1",
        role: "assistant",
        parts: [
          { type: "text", text: "Before" },
          { type: "data-steer", id: "s1", data: { id: "s1", text: "Question?" } },
          {
            type: "data-side-reply",
            id: "s1",
            data: { id: "s1", status: "done", text: "Quick answer." },
          },
          { type: "text", text: "After" },
        ] as XirynMessage["parts"],
      }

      const uiSplit = splitAtSteers([combined])
      expect(uiSplit.map((m) => [m.role, m.id])).toEqual([
        ["assistant", "m1"],
        ["user", "s1"],
        ["assistant", "s1:side-reply"],
        ["assistant", "m1:3"],
      ])
      expect(uiSplit[2].parts).toEqual([{ type: "text", text: "Quick answer." }])

      const modelSplit = splitSteers([combined])
      expect(modelSplit.map((m) => m.role)).toEqual([
        "assistant",
        "user",
        "assistant",
        "assistant",
      ])
      expect(modelSplit[2].parts).toEqual([{ type: "text", text: "Quick answer." }])
    })

    it("omits a blank done data-side-reply part in splitAtSteers while keeping streaming and error parts", () => {
      const blankDone: XirynMessage = {
        id: "m1",
        role: "assistant",
        parts: [
          { type: "text", text: "Before" },
          { type: "data-steer", id: "s1", data: { id: "s1", text: "Question?" } },
          {
            type: "data-side-reply",
            id: "s1",
            data: { id: "s1", status: "done", text: "" },
          },
          {
            type: "data-side-reply",
            id: "s2",
            data: { id: "s2", status: "done", text: "   \n  " },
          },
          { type: "text", text: "After" },
        ] as XirynMessage["parts"],
      }

      const splitBlank = splitAtSteers([blankDone])
      expect(splitBlank.map((m) => [m.role, m.id])).toEqual([
        ["assistant", "m1"],
        ["user", "s1"],
        ["assistant", "m1:2"],
      ])
      expect(splitBlank.some((m) => m.id.endsWith(":side-reply"))).toBe(false)

      const streamingAndError: XirynMessage = {
        id: "m2",
        role: "assistant",
        parts: [
          {
            type: "data-side-reply",
            id: "s3",
            data: { id: "s3", status: "streaming", text: "" },
          },
          {
            type: "data-side-reply",
            id: "s4",
            data: { id: "s4", status: "done", text: "", error: "failed" },
          },
        ] as XirynMessage["parts"],
      }

      const splitKeep = splitAtSteers([streamingAndError])
      expect(splitKeep.map((m) => m.id)).toEqual(["s3:side-reply", "s4:side-reply"])
    })

    it("passes main-turn text and tool names in the forked system prompt while keeping prompt equal to steer text", async () => {
      const stub = createSideReplyStub(dir, { mainToolUse: "Bash" })
      const run = await startTurn({
        threadId,
        message: userMessage("u1", "run tests"),
      })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "did you see my last note?", "s-ctx")
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { data?: { status?: string } }).data?.status === "done"
          ),
        "side reply with running-turn note"
      )

      const calls = stub.sideCalls()
      expect(calls).toHaveLength(1)
      const joinedArgs = calls[0].args.join(" ")
      expect(joinedArgs).toContain(SIDE_REPLY_SYSTEM_NOTE)
      expect(joinedArgs).toContain("Main started")
      expect(joinedArgs).toContain("Bash")
      expect(joinedArgs.indexOf("Main started")).toBeGreaterThan(
        joinedArgs.indexOf(SIDE_REPLY_SYSTEM_NOTE)
      )
      expect(calls[0].prompt).toBe("did you see my last note?")

      stub.release("main")
      await run.ended
    })

    it("keeps the existing system-note assertion when a side reply runs with holdSessionId before any tool", async () => {
      const stub = createSideReplyStub(dir, { holdSessionId: true })
      const run = await startTurn({
        threadId,
        message: userMessage("u1", "slow init no tool"),
      })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "still there?", "s-hold-no-tool")
      stub.release("session")
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { data?: { status?: string } }).data?.status === "done"
          ),
        "side reply after session_id arrives"
      )

      const calls = stub.sideCalls()
      expect(calls).toHaveLength(1)
      const joinedArgs = calls[0].args.join(" ")
      expect(joinedArgs).toContain(SIDE_REPLY_SYSTEM_NOTE)
      expect(joinedArgs).toContain("Main started")
      expect(joinedArgs).not.toContain("Tools run so far:")
      expect(calls[0].prompt).toBe("still there?")

      stub.release("main")
      await run.ended
    })

    it("leaves the side-reply system prompt unchanged when the main turn has no text and no tools", async () => {
      const stub = createSideReplyStub(dir, { silentStart: true })
      const run = await startTurn({
        threadId,
        message: userMessage("u1", "quiet start"),
      })
      await waitFor(
        () =>
          current.conn!.db.select().from(schema.threads).get()?.externalSessionId ===
          MAIN_SESSION,
        "main session id to be saved"
      )

      run.hasText = true
      steerRun(threadId, "ping", "s-silent")
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { data?: { status?: string } }).data?.status === "done"
          ),
        "side reply during silent main turn"
      )

      const calls = stub.sideCalls()
      expect(calls).toHaveLength(1)
      const sysIdx = calls[0].args.indexOf("--append-system-prompt")
      expect(sysIdx).toBeGreaterThan(-1)
      expect(calls[0].args[sysIdx + 1].endsWith(SIDE_REPLY_SYSTEM_NOTE)).toBe(true)

      stub.release("main")
      await run.ended
    })

    it("gives a later side reply main text and tools collected after an earlier side reply", async () => {
      const stub = createSideReplyStub(dir, {
        mainToolUse: "Read",
        midMainEvent: { text: "Midway update", tool: "Grep" },
      })
      const run = await startTurn({
        threadId,
        message: userMessage("u1", "multi-stage task"),
      })
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Main started")
          ),
        "main turn to start"
      )

      steerRun(threadId, "first check", "s-mid-1")
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { id?: string; data?: { status?: string } }).id === "s-mid-1" &&
              (c as { data?: { status?: string } }).data?.status === "done"
          ),
        "first side reply"
      )

      stub.release("mid")
      await waitFor(
        () =>
          run.chunks.some(
            (c) => c.type === "text-delta" && String(c.delta).includes("Midway update")
          ),
        "midway main text"
      )

      steerRun(threadId, "second check", "s-mid-2")
      await waitFor(
        () =>
          run.chunks.some(
            (c) =>
              c.type === "data-side-reply" &&
              (c as { id?: string; data?: { status?: string } }).id === "s-mid-2" &&
              (c as { data?: { status?: string } }).data?.status === "done"
          ),
        "second side reply"
      )

      const calls = stub.sideCalls()
      expect(calls).toHaveLength(2)
      expect(calls.map((c) => c.prompt)).toEqual(["first check", "second check"])
      const firstArgs = calls[0].args.join(" ")
      expect(firstArgs).toContain("Main started")
      expect(firstArgs).toContain("Read")
      expect(firstArgs).not.toContain("Midway update")
      expect(firstArgs).not.toContain("Grep")

      const secondArgs = calls[1].args.join(" ")
      expect(secondArgs).toContain("Main started")
      expect(secondArgs).toContain("Read")
      expect(secondArgs).toContain("Midway update")
      expect(secondArgs).toContain("Grep")

      stub.release("main")
      await run.ended
    })
  }
)

describe("runningTurnNote", () => {
  it("returns null when text is empty/whitespace and tools is empty", () => {
    expect(runningTurnNote("", [])).toBeNull()
    expect(runningTurnNote("   \n\t  ", [])).toBeNull()
  })

  it("cuts text longer than 2,000 characters to its tail with a leading ellipsis", () => {
    const exact = "a".repeat(2_000)
    const exactNote = runningTurnNote(exact, [])
    expect(exactNote).not.toBeNull()
    expect(exactNote).toContain(exact)
    expect(exactNote).not.toContain("…")

    const long = `HEAD${"x".repeat(2_050)}TAIL`
    const longNote = runningTurnNote(long, [])!
    expect(longNote).not.toContain("HEAD")
    expect(longNote).toContain(`…${long.slice(-2_000)}`)
    expect(longNote).toMatch(/never say a message went unanswered/i)
  })

  it("deduplicates tool names in first-use order and caps them at 20", () => {
    const many = [
      "Read",
      "Bash",
      "Read",
      ...Array.from({ length: 22 }, (_, i) => `Tool${i + 1}`),
    ]
    const note = runningTurnNote("", many)!
    expect(note).toContain(
      `Tools run so far: Read, Bash, ${Array.from({ length: 18 }, (_, i) => `Tool${i + 1}`).join(", ")}`
    )
    expect(note).not.toContain("Tool19")
    expect(note).not.toContain("Tool20")
  })
})

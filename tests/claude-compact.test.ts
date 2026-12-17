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
const { loadMessages, startTurn, stopRun, stopRunAndWait } = runtime
const { GET: contextGet, POST: contextPost } =
  await import("@/app/api/threads/[threadId]/context/route")

const SESSION_ID = "9f8e7d6c-5b4a-4321-89ab-cdef01234567"

const userMessage = (id: string, text: string): XirynMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
})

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

function getContext(threadId: string) {
  return contextGet(new Request(`http://127.0.0.1/api/threads/${threadId}/context`), {
    params: Promise.resolve({ threadId }),
  })
}

function postCompact(threadId: string, body?: { effort?: string }) {
  return contextPost(
    new Request(`http://127.0.0.1/api/threads/${threadId}/context`, {
      method: "POST",
      ...(body
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    }),
    { params: Promise.resolve({ threadId }) }
  )
}

describe.skipIf(process.platform === "win32")("Claude Code compaction (GHO-312)", () => {
  let dir: string
  let threadId: string
  let agentId: string
  const idleBefore = process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
  const timeoutBefore = process.env.XIRYN_CLAUDE_COMPACT_TIMEOUT_MS

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-compact-"))
    process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = "100"
    delete process.env.XIRYN_CLAUDE_COMPACT_TIMEOUT_MS
    current.conn = openTestDb()
    const agent = current.conn.db
      .insert(schema.agents)
      .values({
        name: "Claude Bot",
        role: "Engineer",
        model: "harness:claude/claude-sonnet-4-6",
        permissionMode: "default",
      })
      .returning()
      .get()
    agentId = agent.id
    threadId = current.conn.db
      .insert(schema.threads)
      .values({ agentId: agent.id, externalSessionId: SESSION_ID })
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
    if (timeoutBefore === undefined) delete process.env.XIRYN_CLAUDE_COMPACT_TIMEOUT_MS
    else process.env.XIRYN_CLAUDE_COMPACT_TIMEOUT_MS = timeoutBefore
  })

  it("resumes session with exact /compact stdin, worker cwd, updates newest turn and meter, and saves no chat messages or memory notes", async () => {
    const workerCwd = fs.mkdtempSync(path.join(dir, "worker-cwd-"))
    const recordFile = path.join(dir, "invocation.json")
    const realWorkerCwd = fs.realpathSync(workerCwd)

    current
      .conn!.db.insert(schema.workerSessions)
      .values({
        agentId,
        threadId,
        title: "Compact worker",
        cwd: workerCwd,
        source: "ghost",
      })
      .run()

    // Seed an existing turn with a 1M context window and 142K context tokens
    const existingTurn = current
      .conn!.db.insert(schema.turns)
      .values({
        threadId,
        agentId,
        model: "harness:claude/claude-sonnet-4-6",
        inputTokens: 142_000,
        outputTokens: 500,
        contextTokens: 142_000,
        contextWindow: 1_000_000,
        status: "completed",
      })
      .returning()
      .get()

    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
const stdinLines = []
rl.on("line", (line) => {
  stdinLines.push(JSON.parse(line))
  if (stdinLines.length > 1) return
  const msg = stdinLines[0].message.content
  if (msg === "/compact") {
    out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION_ID)} })
    out({
      type: "system",
      subtype: "compact_boundary",
      session_id: ${JSON.stringify(SESSION_ID)},
      compact_metadata: { trigger: "manual", pre_tokens: 142000, post_tokens: 18500 },
    })
    out({ type: "assistant", message: { content: [{ type: "text", text: "Compacted summary text" }] } })
    out({
      type: "result",
      subtype: "success",
      result: "Compacted summary text",
      session_id: ${JSON.stringify(SESSION_ID)},
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    })
  } else {
    out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION_ID)} })
    out({ type: "assistant", message: { content: [{ type: "text", text: "Next reply." }] } })
    out({
      type: "result",
      subtype: "success",
      result: "Next reply.",
      session_id: ${JSON.stringify(SESSION_ID)},
      usage: { input_tokens: 21000, output_tokens: 80, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      modelUsage: { "claude-sonnet-4-6": { contextWindow: 1000000 } },
    })
  }
})
rl.on("close", () => {
  if (stdinLines[0]?.message?.content === "/compact") {
    fs.writeFileSync(${JSON.stringify(recordFile)}, JSON.stringify({
      argv: process.argv.slice(2),
      cwd: fs.realpathSync(process.cwd()),
      stdinLines,
    }))
  }
  process.exit(0)
})
`
    )

    const res = await postCompact(threadId)
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      compacted: boolean
      preTokens: number
      postTokens: number
      total: number
      limit: number
      source: string
    }
    expect(body).toMatchObject({
      compacted: true,
      preTokens: 142_000,
      postTokens: 18_500,
      total: 18_500,
      limit: 1_000_000,
      source: "reported",
    })

    // Exact CLI invocation and stdin
    const recorded = JSON.parse(fs.readFileSync(recordFile, "utf8")) as {
      argv: string[]
      cwd: string
      stdinLines: Array<{ message: { content: string } }>
    }
    expect(recorded.cwd).toBe(realWorkerCwd)
    expect(recorded.stdinLines).toHaveLength(1)
    expect(recorded.stdinLines[0].message.content).toBe("/compact")
    expect(recorded.argv).toContain("--resume")
    expect(recorded.argv[recorded.argv.indexOf("--resume") + 1]).toBe(SESSION_ID)
    expect(recorded.argv[recorded.argv.indexOf("--model") + 1]).toBe("claude-sonnet-4-6")
    expect(recorded.argv[recorded.argv.indexOf("--effort") + 1]).toBe("medium")
    expect(recorded.argv).not.toContain("--append-system-prompt")

    // GET reflects post_tokens, keeps the known 1M context window, and exposes agentId
    const getRes = await getContext(threadId)
    expect(getRes.status).toBe(200)
    const snapshot = (await getRes.json()) as {
      agentId: string | null
      total: number
      limit: number
      source: string
    }
    expect(snapshot).toMatchObject({
      agentId,
      total: 18_500,
      limit: 1_000_000,
      source: "reported",
    })

    // Updated newest turn in place without inserting a second row
    const turnRows = current
      .conn!.db.select()
      .from(schema.turns)
      .where(eq(schema.turns.threadId, threadId))
      .all()
    expect(turnRows).toHaveLength(1)
    expect(turnRows[0].id).toBe(existingTurn.id)
    expect(turnRows[0].contextTokens).toBe(18_500)
    expect(turnRows[0].contextWindow).toBe(1_000_000)

    // No chat messages or memory notes were saved
    expect(loadMessages(threadId)).toHaveLength(0)
    const mems = current.conn!.db.select().from(schema.memories).all()
    expect(mems).toHaveLength(0)

    // Next normal turn updates the meter
    const run = await startTurn({ threadId, message: userMessage("u1", "hello") })
    await run.ended
    const afterNext = (await (await getContext(threadId)).json()) as {
      total: number
      source: string
    }
    expect(afterNext).toMatchObject({ total: 21_000, source: "reported" })
  })

  it("forwards a non-default effort selected for the bot to claude", async () => {
    const recordFile = path.join(dir, "record-effort.json")
    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
const readline = require("node:readline")
const rl = readline.createInterface({ input: process.stdin })
rl.on("line", (line) => {
  if (!line.trim()) return
  process.stdout.write(JSON.stringify({
    type: "system",
    subtype: "compact_boundary",
    session_id: ${JSON.stringify(SESSION_ID)},
    compact_metadata: { trigger: "manual", pre_tokens: 90000, post_tokens: 14000 }
  }) + "\\n")
  process.stdout.write(JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    session_id: ${JSON.stringify(SESSION_ID)},
    result: "Compacted"
  }) + "\\n")
})
rl.on("close", () => {
  fs.writeFileSync(${JSON.stringify(recordFile)}, JSON.stringify({ argv: process.argv.slice(2) }))
  process.exit(0)
})
`
    )

    const res = await postCompact(threadId, { effort: "high" })
    expect(res.status).toBe(200)
    const recorded = JSON.parse(fs.readFileSync(recordFile, "utf8")) as {
      argv: string[]
    }
    expect(recorded.argv[recorded.argv.indexOf("--effort") + 1]).toBe("high")
  })

  it("inserts a zero-usage turn row when no turns row exists yet", async () => {
    writeFakeClaude(
      dir,
      `
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
rl.once("line", () => {
  out({
    type: "system",
    subtype: "compact_boundary",
    session_id: ${JSON.stringify(SESSION_ID)},
    compact_metadata: { trigger: "manual", pre_tokens: 90000, post_tokens: 12345 },
  })
  out({ type: "result", subtype: "success", result: "", session_id: ${JSON.stringify(SESSION_ID)} })
})
rl.on("close", () => process.exit(0))
`
    )

    const res = await postCompact(threadId)
    expect(res.status).toBe(200)
    const turnRows = current
      .conn!.db.select()
      .from(schema.turns)
      .where(eq(schema.turns.threadId, threadId))
      .all()
    expect(turnRows).toHaveLength(1)
    expect(turnRows[0]).toMatchObject({
      inputTokens: 0,
      outputTokens: 0,
      contextTokens: 12_345,
      status: "completed",
    })
  })

  it("returns non-2xx and leaves messages and turns unchanged on exit, error, missing boundary, or timeout", async () => {
    const seedTurn = current
      .conn!.db.insert(schema.turns)
      .values({
        threadId,
        agentId,
        model: "harness:claude/claude-sonnet-4-6",
        contextTokens: 88_000,
        contextWindow: 200_000,
        status: "completed",
      })
      .returning()
      .get()

    const cases: Array<{ name: string; script: string; timeoutMs?: string }> = [
      {
        name: "non-zero exit",
        script: `
process.stderr.write("boom on stderr\\n")
process.exit(1)
`,
      },
      {
        name: "error result",
        script: `
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
rl.once("line", () => {
  out({ type: "result", subtype: "error_during_execution", is_error: true, result: "Cannot compact" })
})
rl.on("close", () => process.exit(0))
`,
      },
      {
        name: "missing boundary",
        script: `
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
rl.once("line", () => {
  out({ type: "result", subtype: "success", result: "Done", session_id: ${JSON.stringify(SESSION_ID)} })
})
rl.on("close", () => process.exit(0))
`,
      },
      {
        name: "timeout",
        timeoutMs: "150",
        script: `
setInterval(() => {}, 1000)
`,
      },
    ]

    for (const tc of cases) {
      if (tc.timeoutMs) process.env.XIRYN_CLAUDE_COMPACT_TIMEOUT_MS = tc.timeoutMs
      else delete process.env.XIRYN_CLAUDE_COMPACT_TIMEOUT_MS

      writeFakeClaude(dir, tc.script)
      const res = await postCompact(threadId)
      expect(res.status, tc.name).toBeGreaterThanOrEqual(400)
      const body = (await res.json()) as { error?: string }
      expect(body.error, tc.name).toBeTruthy()

      const turnsAfter = current
        .conn!.db.select()
        .from(schema.turns)
        .where(eq(schema.turns.threadId, threadId))
        .all()
      expect(turnsAfter, tc.name).toHaveLength(1)
      expect(turnsAfter[0].id, tc.name).toBe(seedTurn.id)
      expect(turnsAfter[0].contextTokens, tc.name).toBe(88_000)
      expect(loadMessages(threadId), tc.name).toHaveLength(0)
    }
  })

  it("returns 409 during an active turn, on a second compact click, and for orchestrator workers", async () => {
    const releaseFile = path.join(dir, "release")
    const startedFile = path.join(dir, "started")
    const countFile = path.join(dir, "spawns.txt")

    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
fs.appendFileSync(${JSON.stringify(countFile)}, "1\\n")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
rl.once("line", (line) => {
  const msg = JSON.parse(line).message.content
  fs.writeFileSync(${JSON.stringify(startedFile)}, msg)
  const timer = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(releaseFile)})) return
    clearInterval(timer)
    if (msg === "/compact") {
      out({
        type: "system",
        subtype: "compact_boundary",
        session_id: ${JSON.stringify(SESSION_ID)},
        compact_metadata: { trigger: "manual", pre_tokens: 50000, post_tokens: 10000 },
      })
    } else {
      out({ type: "assistant", message: { content: [{ type: "text", text: "Finished." }] } })
    }
    out({ type: "result", subtype: "success", result: "Finished.", session_id: ${JSON.stringify(SESSION_ID)} })
  }, 15)
})
rl.on("close", () => process.exit(0))
`
    )

    // 1) Active turn -> compact returns 409 and spawns nothing
    const run = await startTurn({ threadId, message: userMessage("u1", "working") })
    await waitFor(() => fs.existsSync(startedFile), "turn process started")
    const duringTurn = await postCompact(threadId)
    expect(duringTurn.status).toBe(409)
    expect((await duringTurn.json()) as { error: string }).toEqual({
      error: "Wait for the bot to finish, then compact.",
    })
    expect(fs.readFileSync(countFile, "utf8").trim().split("\n")).toHaveLength(1)

    fs.writeFileSync(releaseFile, "go")
    await run.ended
    fs.unlinkSync(releaseFile)
    fs.unlinkSync(startedFile)

    // 2) Second compact click while first is running -> 409 and spawns nothing
    const firstCompact = postCompact(threadId)
    await waitFor(() => fs.existsSync(startedFile), "compact process started")
    const secondCompact = await postCompact(threadId)
    expect(secondCompact.status).toBe(409)
    expect((await secondCompact.json()) as { error: string }).toEqual({
      error: "Wait for the bot to finish, then compact.",
    })
    expect(fs.readFileSync(countFile, "utf8").trim().split("\n")).toHaveLength(2)

    fs.writeFileSync(releaseFile, "go")
    expect((await firstCompact).status).toBe(200)

    // 3) Orchestrator worker -> 409
    current
      .conn!.db.insert(schema.workerSessions)
      .values({
        agentId,
        threadId,
        title: "External worker",
        source: "orchestrator",
      })
      .run()
    const orchRes = await postCompact(threadId)
    expect(orchRes.status).toBe(409)
    expect((await orchRes.json()) as { error: string }).toEqual({
      error: "This worker runs outside Ghost.",
    })
  })

  it("queues a message sent during compaction without process overlap, and supports Stop and stopRunAndWait", async () => {
    const releaseFile = path.join(dir, "release")
    const compactStartedFile = path.join(dir, "compact-started")
    const eventsFile = path.join(dir, "events.log")

    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
rl.once("line", (line) => {
  const msg = JSON.parse(line).message.content
  const tag = msg === "/compact" ? "compact" : "turn"
  fs.appendFileSync(${JSON.stringify(eventsFile)}, tag + ":start\\n")
  if (tag === "compact") {
    fs.writeFileSync(${JSON.stringify(compactStartedFile)}, "1")
    const timer = setInterval(() => {
      if (!fs.existsSync(${JSON.stringify(releaseFile)})) return
      clearInterval(timer)
      out({
        type: "system",
        subtype: "compact_boundary",
        session_id: ${JSON.stringify(SESSION_ID)},
        compact_metadata: { trigger: "manual", pre_tokens: 70000, post_tokens: 15000 },
      })
      out({ type: "result", subtype: "success", result: "", session_id: ${JSON.stringify(SESSION_ID)} })
    }, 15)
    process.on("SIGTERM", () => {
      fs.appendFileSync(${JSON.stringify(eventsFile)}, tag + ":sigterm\\n")
      process.exit(143)
    })
  } else {
    out({ type: "assistant", message: { content: [{ type: "text", text: "After compact." }] } })
    out({ type: "result", subtype: "success", result: "After compact.", session_id: ${JSON.stringify(SESSION_ID)} })
  }
})
rl.on("close", () => {
  const log = fs.readFileSync(${JSON.stringify(eventsFile)}, "utf8")
  const tag = log.trim().endsWith("turn:start") ? "turn" : "compact"
  fs.appendFileSync(${JSON.stringify(eventsFile)}, tag + ":end\\n")
  process.exit(0)
})
`
    )

    // Start compaction, then send a message while it is running
    const compactPromise = postCompact(threadId)
    await waitFor(() => fs.existsSync(compactStartedFile), "compact started")

    const turnPromise = startTurn({
      threadId,
      message: userMessage("u-during", "hello during compact"),
    })
    // User message is saved at once while compaction is still running
    await waitFor(
      () => loadMessages(threadId).some((m) => m.id === "u-during"),
      "user message saved immediately"
    )
    // Turn process has NOT started yet
    expect(fs.readFileSync(eventsFile, "utf8")).toBe("compact:start\n")

    // Release compaction -> compaction exits, THEN turn starts
    fs.writeFileSync(releaseFile, "go")
    expect((await compactPromise).status).toBe(200)
    const run = await turnPromise
    await run.ended

    const logLines = fs.readFileSync(eventsFile, "utf8").trim().split("\n")
    expect(logLines.slice(0, 3)).toEqual(["compact:start", "compact:end", "turn:start"])

    // Reset files and test Stop cancelling a waiting turn + stopRunAndWait aborting compaction
    fs.unlinkSync(releaseFile)
    fs.unlinkSync(compactStartedFile)
    fs.writeFileSync(eventsFile, "")

    const compact2 = postCompact(threadId)
    await waitFor(() => fs.existsSync(compactStartedFile), "second compact started")

    const waitingTurn = startTurn({
      threadId,
      message: userMessage("u-cancel", "cancel me"),
    })
    await waitFor(
      () => loadMessages(threadId).some((m) => m.id === "u-cancel"),
      "second user message saved"
    )

    // Stop cancels the waiting turn immediately
    expect(stopRun(threadId)).toBe(true)
    await expect(waitingTurn).rejects.toThrow(/Turn was stopped/i)

    // stopRunAndWait aborts the running compaction and waits for it to exit
    await stopRunAndWait(threadId, 2_000)
    const compact2Res = await compact2
    expect(compact2Res.status).toBe(409)
    expect(fs.readFileSync(eventsFile, "utf8")).toContain("compact:sigterm")
  })

  it("handles Claude without a session and Antigravity bots without spawning anything", async () => {
    const countFile = path.join(dir, "spawns.txt")
    writeFakeClaude(
      dir,
      `
const fs = require("node:fs")
fs.appendFileSync(${JSON.stringify(countFile)}, "1\\n")
process.exit(0)
`
    )

    // Claude with no externalSessionId -> compacted: false, spawns nothing
    const noSessionThread = current
      .conn!.db.insert(schema.threads)
      .values({ agentId, externalSessionId: null })
      .returning()
      .get()
    const noSessRes = await postCompact(noSessionThread.id)
    expect(noSessRes.status).toBe(200)
    const noSessBody = (await noSessRes.json()) as {
      compacted: boolean
      reason?: string
    }
    expect(noSessBody.compacted).toBe(false)
    expect(noSessBody.reason).toBe("no-session")
    expect(fs.existsSync(countFile)).toBe(false)

    // Antigravity bot -> GET marks unavailable, POST returns 409 and changes nothing
    const agyAgent = current
      .conn!.db.insert(schema.agents)
      .values({ name: "Gemini Bot", role: "Assistant", model: "harness:agy" })
      .returning()
      .get()
    const agyThread = current
      .conn!.db.insert(schema.threads)
      .values({ agentId: agyAgent.id, externalSessionId: "agy-sess-1" })
      .returning()
      .get()

    const agyGet = await getContext(agyThread.id)
    expect(agyGet.status).toBe(200)
    const agySnapshot = (await agyGet.json()) as {
      canCompact: boolean
      compactUnavailableReason?: string
    }
    expect(agySnapshot.canCompact).toBe(false)
    expect(agySnapshot.compactUnavailableReason).toBe("Gemini bots can't compact yet")

    const agyPost = await postCompact(agyThread.id)
    expect(agyPost.status).toBe(409)
    expect((await agyPost.json()) as { error: string }).toEqual({
      error: "Gemini bots can't compact yet",
    })
    expect(fs.existsSync(countFile)).toBe(false)
  })
})

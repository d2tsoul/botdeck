import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { LanguageModelV4StreamPart } from "@ai-sdk/provider"
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test"
import Database from "better-sqlite3"
import { asc, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import {
  enqueueTurnDelivery,
  markDeliveryRunning,
  MAX_DELIVERY_ATTEMPTS,
} from "@/lib/agent/deliveries"
import { HANDOFF_HEADER } from "@/lib/agent/handoff"
import type { XirynMessage } from "@/lib/agent/tools"
import { buildHarnessArgs, clearHarnessBinaryCache } from "@/lib/harnesses/runner"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
  fakeClaude: null as string | null,
  fakeAgy: null as string | null,
  model: null as unknown,
  dataDir: null as string | null,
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
  get DATA_DIR() {
    return current.dataDir ?? os.tmpdir()
  },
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
  createModel: () => current.model,
}))

vi.mock("@/lib/harnesses/runner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/harnesses/runner")>()
  return {
    ...actual,
    findHarnessBinary: (harness: "claude" | "agy") => {
      if (harness === "claude" && current.fakeClaude) return current.fakeClaude
      if (harness === "agy" && current.fakeAgy) return current.fakeAgy
      return actual.findHarnessBinary(harness)
    },
    runHarnessTurn: (input: Parameters<typeof actual.runHarnessTurn>[0]) => {
      const binaryPath =
        input.binaryPath ??
        (input.harness === "claude"
          ? current.fakeClaude
          : input.harness === "agy"
            ? current.fakeAgy
            : null)
      return actual.runHarnessTurn(binaryPath ? { ...input, binaryPath } : input)
    },
  }
})

const runtime = await import("@/lib/agent/runtime")
const {
  harnessSystemPrompt,
  loadMessages,
  recoverTurnDeliveriesOnBoot,
  startTurn,
  stopRun,
  stopRunAndWait,
} = runtime

const userMessage = (id: string, text: string): XirynMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
})

const usage = {
  inputTokens: { total: 2, noCache: 2, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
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

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { opened, open }
}

function scriptedModel(
  steps: { parts: LanguageModelV4StreamPart[]; gate?: Promise<void>; error?: Error }[]
) {
  const prompts: unknown[] = []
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
      if (step.gate) {
        await Promise.race([
          step.gate,
          new Promise<void>((resolve) => {
            if (options.abortSignal?.aborted) return resolve()
            options.abortSignal?.addEventListener("abort", () => resolve(), {
              once: true,
            })
          }),
        ])
        if (options.abortSignal?.aborted) {
          throw new DOMException("Aborted", "AbortError")
        }
      }
      if (step.error) throw step.error
      return { stream: convertArrayToReadableStream(step.parts) }
    },
  })
  return { prompts, calls }
}

function writeScript(dir: string, name: string, script: string): string {
  const file = path.join(dir, name)
  fs.writeFileSync(file, `#!${process.execPath}\n${script}`, { mode: 0o755 })
  return file
}

describe("buildHarnessArgs --mcp-config", () => {
  it("appends --mcp-config for claude only when mcpConfigPath is provided", () => {
    const withoutMcp = buildHarnessArgs({ harness: "claude", prompt: "hi" })
    expect(withoutMcp).not.toContain("--mcp-config")

    const withMcp = buildHarnessArgs({
      harness: "claude",
      prompt: "hi",
      mcpConfigPath: "/tmp/ghost-history.json",
    })
    const idx = withMcp.indexOf("--mcp-config")
    expect(idx).toBeGreaterThan(-1)
    expect(withMcp[idx + 1]).toBe("/tmp/ghost-history.json")

    const agyArgs = buildHarnessArgs({
      harness: "agy",
      prompt: "hi",
      mcpConfigPath: "/tmp/ghost-history.json",
    })
    expect(agyArgs).not.toContain("--mcp-config")
  })
})

describe.skipIf(process.platform === "win32")("runtime context persistence", () => {
  let dir: string
  let agentId: string
  let threadId: string
  const idleBefore = process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
  const warmIdleBefore = process.env.XIRYN_WARM_HARNESS_IDLE_MS
  const dataDirEnvBefore = process.env.XIRYN_DATA_DIR

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-ctx-persist-"))
    current.dataDir = path.join(dir, "data")
    fs.mkdirSync(current.dataDir, { recursive: true })
    process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = "50"
    process.env.XIRYN_WARM_HARNESS_IDLE_MS = "50"
    process.env.XIRYN_DATA_DIR = current.dataDir
    current.fakeClaude = null
    current.fakeAgy = null
    current.dataDir = null
    clearHarnessBinaryCache()
    current.conn = openTestDb()
    const agent = current.conn.db
      .insert(schema.agents)
      .values({
        name: "Atlas",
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
    const g = globalThis as unknown as {
      __xirynRuns?: Map<string, unknown>
      __xirynPendingBatches?: Map<string, unknown>
      __xirynLingeringHarnesses?: Map<string, { kill: () => void }>
    }
    for (const entry of g.__xirynLingeringHarnesses?.values() ?? []) {
      try {
        entry.kill()
      } catch {}
    }
    g.__xirynLingeringHarnesses?.clear()
    g.__xirynRuns?.clear()
    g.__xirynPendingBatches?.clear()
    current.fakeClaude = null
    current.fakeAgy = null
    current.dataDir = null
    clearHarnessBinaryCache()
    current.conn?.sqlite.close()
    current.conn = null
    fs.rmSync(dir, { recursive: true, force: true })
    if (idleBefore === undefined) delete process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
    else process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = idleBefore
    if (warmIdleBefore === undefined) delete process.env.XIRYN_WARM_HARNESS_IDLE_MS
    else process.env.XIRYN_WARM_HARNESS_IDLE_MS = warmIdleBefore
    if (dataDirEnvBefore === undefined) delete process.env.XIRYN_DATA_DIR
    else process.env.XIRYN_DATA_DIR = dataDirEnvBefore
  })

  it("persists externalSessionHarness alongside externalSessionId and wires history MCP config for claude", async () => {
    const SESSION = "claude-sess-1111"
    const argsLog = path.join(dir, "claude-args.json")
    current.fakeClaude = writeScript(
      dir,
      "claude",
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
fs.writeFileSync(${JSON.stringify(argsLog)}, JSON.stringify(process.argv.slice(2)))
rl.once("line", () => {
  out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION)} })
  out({ type: "assistant", message: { content: [{ type: "text", text: "Bound to Claude." }] } })
  out({ type: "result", subtype: "success", result: "Bound to Claude.", session_id: ${JSON.stringify(SESSION)} })
})
rl.on("close", () => process.exit(0))
`
    )

    const run = await startTurn({ threadId, message: userMessage("u1", "hello claude") })
    await run.ended

    const thread = current
      .conn!.db.select()
      .from(schema.threads)
      .where(eq(schema.threads.id, threadId))
      .get()
    expect(thread?.externalSessionId).toBe(SESSION)
    expect(thread?.externalSessionHarness).toBe("claude")

    // Verify --mcp-config and History Recall prompt were passed to claude
    const spawnedArgs = JSON.parse(fs.readFileSync(argsLog, "utf8")) as string[]
    const mcpIdx = spawnedArgs.indexOf("--mcp-config")
    expect(mcpIdx).toBeGreaterThan(-1)
    expect(fs.existsSync(spawnedArgs[mcpIdx + 1])).toBe(true)

    const sysIdx = spawnedArgs.indexOf("--append-system-prompt")
    expect(sysIdx).toBeGreaterThan(-1)
    expect(spawnedArgs[sysIdx + 1]).toContain("# History Recall")
    expect(spawnedArgs[sysIdx + 1]).toContain("history_search")
    expect(spawnedArgs[sysIdx + 1]).toContain(threadId)

    // harnessSystemPrompt direct check
    const agent = current
      .conn!.db.select()
      .from(schema.agents)
      .where(eq(schema.agents.id, agentId))
      .get()!
    expect(harnessSystemPrompt(agent, "q", { threadId, hasMcpTool: false })).toContain(
      "/api/history/search"
    )
  })

  it("injects 32k handoff packet instead of --resume when switching harnesses (claude -> agy)", async () => {
    const CLAUDE_SESSION = "claude-sess-switch-1"
    const AGY_SESSION = "agy-sess-switch-2"
    const agyLog = path.join(dir, "agy-call.json")

    current.fakeClaude = writeScript(
      dir,
      "claude",
      `
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
rl.once("line", () => {
  out({ type: "system", subtype: "init", session_id: ${JSON.stringify(CLAUDE_SESSION)} })
  out({ type: "assistant", message: { content: [{ type: "text", text: "Deploy codename is NEBULA-42." }] } })
  out({ type: "result", subtype: "success", result: "Deploy codename is NEBULA-42.", session_id: ${JSON.stringify(CLAUDE_SESSION)} })
})
rl.on("close", () => process.exit(0))
`
    )

    current.fakeAgy = writeScript(
      dir,
      "agy",
      `
const fs = require("node:fs")
const args = process.argv.slice(2)
const pIdx = args.indexOf("-p")
const prompt = pIdx >= 0 ? args[pIdx + 1] : ""
fs.writeFileSync(${JSON.stringify(agyLog)}, JSON.stringify({ args, prompt }))
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
out({ event: "init", conversation_id: ${JSON.stringify(AGY_SESSION)} })
out({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "Got NEBULA-42 from handoff." } })
out({ event: "result", result: { conversation_id: ${JSON.stringify(AGY_SESSION)}, status: "SUCCESS", response: "Got NEBULA-42 from handoff." } })
`
    )

    // Turn 1 on Claude
    const run1 = await startTurn({
      threadId,
      message: userMessage("u1", "Remember codename NEBULA-42"),
    })
    await run1.ended

    // Switch Turn 2 to agy via per-turn model override
    const run2 = await startTurn({
      threadId,
      message: userMessage("u2", "What is the codename?"),
      model: "harness:agy",
    })
    await run2.ended

    const agyCall = JSON.parse(fs.readFileSync(agyLog, "utf8")) as {
      args: string[]
      prompt: string
    }
    // Must NOT pass Claude's session ID to agy --resume
    expect(agyCall.args).not.toContain("--resume")
    expect(agyCall.args).not.toContain(CLAUDE_SESSION)
    // Must prepend SQLite handoff packet containing Turn 1, without duplicating Turn 2
    expect(agyCall.prompt).toContain("<conversation_handoff>")
    expect(agyCall.prompt).toContain(HANDOFF_HEADER)
    expect(agyCall.prompt).toContain("harness_mismatch")
    expect(agyCall.prompt).toContain("Deploy codename is NEBULA-42.")
    expect(agyCall.prompt).toContain("What is the codename?")
    // History recall note included in agy system block
    expect(agyCall.prompt).toContain("# History Recall")

    // Thread session binding now reflects agy
    const thread = current
      .conn!.db.select()
      .from(schema.threads)
      .where(eq(schema.threads.id, threadId))
      .get()
    expect(thread?.externalSessionId).toBe(AGY_SESSION)
    expect(thread?.externalSessionHarness).toBe("agy")
  })

  it("clears stale session and retries ONCE with 32k handoff when --resume fails before streaming text", async () => {
    const STALE_SESSION = "dead-claude-session-999"
    const FRESH_SESSION = "fresh-claude-session-222"
    const attemptsLog = path.join(dir, "attempts.jsonl")

    // Seed an earlier turn and a stale Claude session ID in SQLite
    current
      .conn!.db.update(schema.threads)
      .set({
        externalSessionId: STALE_SESSION,
        externalSessionHarness: "claude",
      })
      .where(eq(schema.threads.id, threadId))
      .run()
    current
      .conn!.db.insert(schema.messages)
      .values([
        {
          id: "m-old-1",
          threadId,
          role: "user",
          parts: [{ type: "text", text: "Earlier decision: use SQLite WAL mode." }],
          createdAt: new Date(1000),
        },
        {
          id: "m-old-2",
          threadId,
          role: "assistant",
          parts: [{ type: "text", text: "Confirmed: WAL mode enabled." }],
          createdAt: new Date(2000),
        },
      ])
      .run()

    current.fakeClaude = writeScript(
      dir,
      "claude",
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
const args = process.argv.slice(2)
const resumeIdx = args.indexOf("--resume")
const resumedSession = resumeIdx >= 0 ? args[resumeIdx + 1] : null
rl.once("line", (line) => {
  const prompt = JSON.parse(line).message?.content ?? ""
  fs.appendFileSync(${JSON.stringify(attemptsLog)}, JSON.stringify({ resumedSession, prompt }) + "\\n")
  if (resumedSession) {
    process.stderr.write("No conversation found with session ID: " + resumedSession + "\\n")
    process.exit(1)
  }
  out({ type: "system", subtype: "init", session_id: ${JSON.stringify(FRESH_SESSION)} })
  out({ type: "assistant", message: { content: [{ type: "text", text: "Recovered via handoff!" }] } })
  out({ type: "result", subtype: "success", result: "Recovered via handoff!", session_id: ${JSON.stringify(FRESH_SESSION)} })
})
rl.on("close", () => process.exit(0))
`
    )

    const run = await startTurn({
      threadId,
      message: userMessage("u-resume", "Continue from our WAL decision"),
    })
    await run.ended

    const attempts = fs
      .readFileSync(attemptsLog, "utf8")
      .trim()
      .split("\n")
      .map(
        (line) => JSON.parse(line) as { resumedSession: string | null; prompt: string }
      )

    expect(attempts).toHaveLength(2)
    // Attempt 1 tried --resume with the stale session and raw prompt
    expect(attempts[0].resumedSession).toBe(STALE_SESSION)
    expect(attempts[0].prompt).toBe("Continue from our WAL decision")

    // Attempt 2 dropped --resume and injected the 32k handoff packet with reason=resume_failed
    expect(attempts[1].resumedSession).toBeNull()
    expect(attempts[1].prompt).toContain("<conversation_handoff>")
    expect(attempts[1].prompt).toContain("resume_failed")
    expect(attempts[1].prompt).toContain("Confirmed: WAL mode enabled.")
    expect(attempts[1].prompt).toContain("Continue from our WAL decision")

    // Thread updated to fresh session + harness
    const thread = current
      .conn!.db.select()
      .from(schema.threads)
      .where(eq(schema.threads.id, threadId))
      .get()
    expect(thread?.externalSessionId).toBe(FRESH_SESSION)
    expect(thread?.externalSessionHarness).toBe("claude")

    // Reply saved cleanly and delivery settled
    const saved = loadMessages(threadId)
    expect(saved.at(-1)?.role).toBe("assistant")
    expect(saved.at(-1)?.parts).toEqual([
      { type: "text", text: "Recovered via handoff!" },
    ])

    const deliveries = current
      .conn!.db.select()
      .from(schema.turnDeliveries)
      .where(eq(schema.turnDeliveries.threadId, threadId))
      .all()
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0].status).toBe("settled")
    expect(deliveries[0].error).toBeNull()
  })

  it("does not retry --resume on ordinary non-resume CLI errors", async () => {
    const EXISTING_SESSION = "claude-sess-keep-777"
    const attemptsLog = path.join(dir, "non-resume-attempts.jsonl")

    current
      .conn!.db.update(schema.threads)
      .set({
        externalSessionId: EXISTING_SESSION,
        externalSessionHarness: "claude",
      })
      .where(eq(schema.threads.id, threadId))
      .run()

    current.fakeClaude = writeScript(
      dir,
      "claude",
      `
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
rl.once("line", () => {
  fs.appendFileSync(${JSON.stringify(attemptsLog)}, "attempt\\n")
  process.stderr.write("API rate limit exceeded\\n")
  process.exit(1)
})
rl.on("close", () => process.exit(0))
`
    )

    const run = await startTurn({
      threadId,
      message: userMessage("u-rate", "hello"),
    })
    await run.ended

    const attempts = fs.readFileSync(attemptsLog, "utf8").trim().split("\n")
    expect(attempts).toHaveLength(1)

    // Session stays intact since failure wasn't a stale-session resume error
    const thread = current
      .conn!.db.select()
      .from(schema.threads)
      .where(eq(schema.threads.id, threadId))
      .get()
    expect(thread?.externalSessionId).toBe(EXISTING_SESSION)
    expect(thread?.externalSessionHarness).toBe("claude")

    const deliveries = current
      .conn!.db.select()
      .from(schema.turnDeliveries)
      .where(eq(schema.turnDeliveries.threadId, threadId))
      .all()
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0].status).toBe("failed")
    expect(deliveries[0].error).toContain("API rate limit exceeded")
  })

  it("tracks turn_deliveries transitions: settled, failed, and cancelled on stop", async () => {
    // Switch agent to API model for deterministic settled/failed/cancelled tests
    current
      .conn!.db.update(schema.agents)
      .set({ model: "openai/mock" })
      .where(eq(schema.agents.id, agentId))
      .run()

    // 1. Settled
    scriptedModel([{ parts: reply("All good") }])
    const run1 = await startTurn({ threadId, message: userMessage("d-ok", "ping") })
    await run1.ended

    // 2. Failed
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      scriptedModel([{ parts: [], error: new Error("upstream 503") }])
      const run2 = await startTurn({ threadId, message: userMessage("d-fail", "boom") })
      await run2.ended
    } finally {
      errorLog.mockRestore()
    }

    // 3. Cancelled via stopRun
    const hold = gate()
    const model3 = scriptedModel([{ parts: reply("never"), gate: hold.opened }])
    const run3 = await startTurn({ threadId, message: userMessage("d-stop", "wait") })
    await model3.calls[0]
    stopRun(threadId)
    await run3.ended

    const rows = current
      .conn!.db.select()
      .from(schema.turnDeliveries)
      .where(eq(schema.turnDeliveries.threadId, threadId))
      .orderBy(asc(schema.turnDeliveries.createdAt))
      .all()

    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      userMessageId: "d-ok",
      status: "settled",
      attempts: 1,
      error: null,
    })
    expect(rows[0].finishedAt).toBeInstanceOf(Date)

    expect(rows[1]).toMatchObject({
      userMessageId: "d-fail",
      status: "failed",
      attempts: 1,
    })
    expect(rows[1].error).toContain("upstream 503")

    expect(rows[2]).toMatchObject({
      userMessageId: "d-stop",
      status: "cancelled",
      attempts: 1,
    })
    expect(rows[2].finishedAt).toBeInstanceOf(Date)
  })

  it("reconciles interrupted running deliveries and replays queued turns on boot without duplicating user messages", async () => {
    current
      .conn!.db.update(schema.agents)
      .set({ model: "openai/mock" })
      .where(eq(schema.agents.id, agentId))
      .run()

    const msg1 = userMessage("boot-u1", "first after crash")
    const msg2 = userMessage("boot-u2", "second queued")
    const msgExhausted = userMessage("boot-u3", "already crashed too many times")

    // Persist the user messages as they would exist on disk before a crash
    current
      .conn!.db.insert(schema.messages)
      .values([
        {
          id: msg1.id,
          threadId,
          role: "user",
          parts: msg1.parts,
          createdAt: new Date(1000),
        },
        {
          id: msg2.id,
          threadId,
          role: "user",
          parts: msg2.parts,
          createdAt: new Date(2000),
        },
        {
          id: msgExhausted.id,
          threadId,
          role: "user",
          parts: msgExhausted.parts,
          createdAt: new Date(3000),
        },
      ])
      .run()

    // Delivery 1: stuck in `running` with attempts = 1 -> should be requeued & replayed
    const d1 = enqueueTurnDelivery(
      {
        threadId,
        agentId,
        userMessageId: msg1.id,
        payload: {
          userMessage: msg1 as unknown as Record<string, unknown>,
          channel: "web",
        },
      },
      current.conn!.db
    )
    markDeliveryRunning(d1.id, current.conn!.db)

    // Delivery 2: still `queued` -> should be replayed in FIFO order after d1
    const d2 = enqueueTurnDelivery(
      {
        threadId,
        agentId,
        userMessageId: msg2.id,
        payload: {
          userMessage: msg2 as unknown as Record<string, unknown>,
          channel: "web",
        },
      },
      current.conn!.db
    )

    // Delivery 3: stuck in `running` with attempts >= MAX_DELIVERY_ATTEMPTS -> should be marked failed
    const d3 = enqueueTurnDelivery(
      {
        threadId,
        agentId,
        userMessageId: msgExhausted.id,
        payload: {
          userMessage: msgExhausted as unknown as Record<string, unknown>,
          channel: "web",
        },
      },
      current.conn!.db
    )
    current
      .conn!.db.update(schema.turnDeliveries)
      .set({ status: "running", attempts: MAX_DELIVERY_ATTEMPTS, startedAt: new Date() })
      .where(eq(schema.turnDeliveries.id, d3.id))
      .run()

    const model = scriptedModel([
      { parts: reply("recovered reply 1") },
      { parts: reply("recovered reply 2") },
    ])

    await recoverTurnDeliveriesOnBoot()

    // Exactly 2 turns replayed (d1 and d2); d3 was marked failed without replaying
    expect(model.prompts).toHaveLength(2)

    const updated1 = current
      .conn!.db.select()
      .from(schema.turnDeliveries)
      .where(eq(schema.turnDeliveries.id, d1.id))
      .get()
    const updated2 = current
      .conn!.db.select()
      .from(schema.turnDeliveries)
      .where(eq(schema.turnDeliveries.id, d2.id))
      .get()
    const updated3 = current
      .conn!.db.select()
      .from(schema.turnDeliveries)
      .where(eq(schema.turnDeliveries.id, d3.id))
      .get()

    expect(updated1).toMatchObject({ status: "settled", attempts: 2, error: null })
    expect(updated2).toMatchObject({ status: "settled", attempts: 1, error: null })
    expect(updated3?.status).toBe("failed")
    expect(updated3?.error).toContain("max recovery attempts")

    // User messages were NOT duplicated; both assistant replies were saved
    const saved = loadMessages(threadId)
    expect(saved.filter((m) => m.id === msg1.id)).toHaveLength(1)
    expect(saved.filter((m) => m.id === msg2.id)).toHaveLength(1)
    const assistantTexts = saved
      .filter((m) => m.role === "assistant")
      .map((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(""))
    expect(assistantTexts).toEqual(["recovered reply 1", "recovered reply 2"])
  })
})

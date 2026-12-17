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
import {
  BATCH_PROMPT_HEADER,
  batchPrompt,
  batchStatusLabel,
  STEER_BATCH_MS,
  steerBatchMs,
  stepStatusLabel,
  TOOL_STEP_LABELS,
} from "@/lib/agent/batch"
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
  model: null as unknown,
  failCreateModel: false,
  harnessAuthGate: null as null | Promise<void>,
  harnessSignedOut: false,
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
  harnessAuthStatus: async () => {
    if (current.harnessAuthGate) await current.harnessAuthGate
    return { signedIn: !current.harnessSignedOut, plan: null }
  },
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
const {
  getActiveRun,
  loadMessages,
  recoverSteers,
  sideReplyMessageId,
  startTurn,
  steerRun,
  stopRun,
  subscribe,
  waitForPendingBatch,
} = runtime
const { PATCH: steerRoute, POST: sendRoute } =
  await import("@/app/api/threads/[threadId]/turn/route")
const { workingBatchSize } = await import("@/components/thread/transcript")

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
const textThenToolCall = (value: string): LanguageModelV4StreamPart[] => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: value },
  { type: "text-end", id: "t" },
  { type: "tool-call", toolCallId: "call-1", toolName: "routine_list", input: "{}" },
  finish("tool-calls"),
]

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { opened, open }
}

function scriptedModel(
  steps: {
    parts: LanguageModelV4StreamPart[]
    gate?: Promise<void>
    streamGate?: Promise<void>
  }[]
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
      if (step.streamGate) {
        let i = 0
        const stream = new ReadableStream<LanguageModelV4StreamPart>({
          async pull(controller) {
            if (i === 0) {
              // Emit text-start + text-delta first, then wait on streamGate
              controller.enqueue(step.parts[0])
              controller.enqueue(step.parts[1])
              i = 2
              return
            }
            if (i === 2) {
              await step.streamGate
            }
            if (i < step.parts.length) {
              controller.enqueue(step.parts[i++])
            } else {
              controller.close()
            }
          },
        })
        return { stream }
      }
      return { stream: convertArrayToReadableStream(step.parts) }
    },
  })
  return { prompts, calls }
}

const promptText = (message: { content: unknown }) =>
  typeof message.content === "string"
    ? message.content
    : (message.content as { type: string; text?: string }[])
        .map((part) => part.text ?? "")
        .join("")

async function waitFor(check: () => boolean, what: string, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  throw new Error(`timed out waiting for ${what}`)
}

describe("batch helpers", () => {
  it("formats batchPrompt for 0, 1, and 2+ messages", () => {
    expect(batchPrompt([])).toBe("")
    expect(batchPrompt(["hello"])).toBe("hello")
    expect(batchPrompt(["first", "second"])).toBe(`${BATCH_PROMPT_HEADER}\nfirst\nsecond`)
    expect(batchPrompt(["one", "two", "three"])).toBe(
      `${BATCH_PROMPT_HEADER}\none\ntwo\nthree`
    )
  })

  it("returns batchStatusLabel for 1, 2, and 3+", () => {
    expect(batchStatusLabel(0)).toBe("Typing\u2026")
    expect(batchStatusLabel(1)).toBe("Typing\u2026")
    expect(batchStatusLabel(2)).toBe("Thinking it through")
    expect(batchStatusLabel(3)).toBe("Putting it together")
    expect(batchStatusLabel(10)).toBe("Putting it together")
  })

  it("maps each WorkingStep in stepStatusLabel with short plain-English tool labels", () => {
    const requiredTools = [
      ["shell", "Running a command"],
      ["fs_read", "Reading a file"],
      ["fs_write", "Writing a file"],
      ["fs_list", "Looking through files"],
      ["web_search", "Searching the web"],
      ["web_fetch", "Reading a web page"],
      ["screen_capture", "Looking at the screen"],
      ["memory_write", "Saving to memory"],
      ["vault_list", "Checking your vault"],
      ["vault_fill", "Checking your vault"],
    ] as const
    for (const [name, expected] of requiredTools) {
      expect(stepStatusLabel({ kind: "tool", name })).toBe(expected)
    }

    expect(stepStatusLabel({ kind: "tool", name: "mystery_tool" })).toBe("Using a tool")
    expect(stepStatusLabel({ kind: "tool", name: "toString" })).toBe("Using a tool")

    expect(stepStatusLabel({ kind: "reasoning" })).toBe("Thinking")
    expect(stepStatusLabel({ kind: "text" })).toBe("Writing")
    expect(stepStatusLabel({ kind: "new-message" })).toBe("Reading your new message")
    expect(stepStatusLabel(null)).toBeNull()
    expect(stepStatusLabel(undefined)).toBeNull()

    for (const [name, label] of Object.entries(TOOL_STEP_LABELS)) {
      const words = label.trim().split(/\s+/)
      expect(words.length, `tool label for ${name} ("${label}")`).toBeLessThanOrEqual(4)
    }
    expect(
      stepStatusLabel({ kind: "tool", name: "unknown" })!.trim().split(/\s+/).length
    ).toBeLessThanOrEqual(4)
  })

  it("defaults steerBatchMs to 2000 and honours XIRYN_STEER_BATCH_MS", () => {
    const prev = process.env.XIRYN_STEER_BATCH_MS
    try {
      delete process.env.XIRYN_STEER_BATCH_MS
      expect(STEER_BATCH_MS).toBe(2_000)
      expect(steerBatchMs()).toBe(2_000)
      process.env.XIRYN_STEER_BATCH_MS = "50"
      expect(steerBatchMs()).toBe(50)
      process.env.XIRYN_STEER_BATCH_MS = "0"
      expect(steerBatchMs()).toBe(0)
    } finally {
      if (prev === undefined) delete process.env.XIRYN_STEER_BATCH_MS
      else process.env.XIRYN_STEER_BATCH_MS = prev
    }
  })

  it("computes batchSize in workingBatchSize and resets to 1 once reply text streams", () => {
    const m1 = userMessage("u1", "hey")
    const m2 = userMessage("u2", "also")
    const m3 = userMessage("u3", "one more")
    const emptyAssistant: XirynMessage = { id: "r1", role: "assistant", parts: [] }
    const streamingAssistant: XirynMessage = {
      id: "r1",
      role: "assistant",
      parts: [{ type: "text", text: "Sure!" }],
    }

    expect(workingBatchSize([m1, emptyAssistant])).toBe(1)
    expect(workingBatchSize([m1, emptyAssistant], 1)).toBe(2)
    expect(workingBatchSize([m1, m2, emptyAssistant])).toBe(2)
    expect(workingBatchSize([m1, m2, m3, emptyAssistant])).toBe(3)
    expect(workingBatchSize([m1, m2, m3, streamingAssistant])).toBe(1)
  })
})

describe("pre-text message batching", () => {
  let threadId: string
  let agentId: string
  const batchMsBefore = process.env.XIRYN_STEER_BATCH_MS

  beforeEach(() => {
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
    await waitForPendingBatch(threadId)
    for (let i = 0; i < 50 && getActiveRun(threadId); i++) {
      stopRun(threadId)
      await getActiveRun(threadId)?.ended
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const g = globalThis as unknown as {
      __xirynRuns?: Map<string, unknown>
      __xirynPendingBatches?: Map<string, unknown>
    }
    g.__xirynRuns?.clear()
    g.__xirynPendingBatches?.clear()
    current.conn?.sqlite.close()
    current.conn = null
    if (batchMsBefore === undefined) delete process.env.XIRYN_STEER_BATCH_MS
    else process.env.XIRYN_STEER_BATCH_MS = batchMsBefore
  })

  const patch = (body: unknown) =>
    steerRoute(
      new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ threadId }) }
    )

  const post = (message: XirynMessage) =>
    sendRoute(
      new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
        method: "POST",
        body: JSON.stringify({ message }),
      }),
      { params: Promise.resolve({ threadId }) }
    )

  it("aborts the pre-text run, saves separate user rows, leaves no pending_steers, and produces one reply for 3+ messages", async () => {
    const hold1 = gate()
    const hold2 = gate()
    const model = scriptedModel([
      { parts: reply("aborted 1"), gate: hold1.opened },
      { parts: reply("aborted 2"), gate: hold2.opened },
      { parts: reply("one batched reply") },
    ])

    const run1 = await startTurn({
      threadId,
      message: userMessage("m1", "first"),
      model: "openai/mock",
      effort: "high",
    })
    await model.calls[0]

    // Second message via PATCH before any text streams
    const res2 = await patch({ id: "m2", text: "second" })
    expect(res2.status).toBe(202)
    expect(await res2.json()).toEqual({ queued: true, id: "m2", batched: true })

    await model.calls[1]
    const run2 = getActiveRun(threadId)!
    expect(run2).toBeDefined()
    expect(run2.id).not.toBe(run1.id)
    expect(run2.next).toEqual({ agentId, model: "openai/mock", effort: "high" })

    // Third message via POST before any text streams
    const res3 = await post(userMessage("m3", "third"))
    expect(res3.status).toBe(200)

    await model.calls[2]
    const run3 = getActiveRun(threadId)
    await run3?.ended

    // Model saw the full 3-message batch prompt on the final run
    const lastUser = model.prompts[2].at(-1)!
    expect(lastUser.role).toBe("user")
    expect(promptText(lastUser)).toBe(batchPrompt(["first", "second", "third"]))

    // Saved transcript: 3 separate user rows with client ids, then 1 assistant reply
    const saved = loadMessages(threadId)
    expect(saved.map((m) => [m.role, m.id])).toEqual([
      ["user", "m1"],
      ["user", "m2"],
      ["user", "m3"],
      ["assistant", expect.any(String)],
    ])
    expect(saved[3].parts).toContainEqual(
      expect.objectContaining({ type: "text", text: "one batched reply" })
    )

    // No pending_steers rows left behind
    expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])
  })

  it("loses no message on Stop (DELETE) or a failed restarted turn", async () => {
    const hold1 = gate()
    const model = scriptedModel([{ parts: reply("never"), gate: hold1.opened }])

    await startTurn({ threadId, message: userMessage("m1", "first") })
    await model.calls[0]

    // Make the restarted turn fail in createModel
    current.failCreateModel = true
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const res2 = await patch({ id: "m2", text: "second" })
      expect(res2.status).toBe(202)
      await waitForPendingBatch(threadId)
    } finally {
      errorLog.mockRestore()
    }

    // Both user messages stay saved as separate bubbles
    const saved = loadMessages(threadId)
    expect(saved.map((m) => [m.role, m.id])).toEqual([
      ["user", "m1"],
      ["user", "m2"],
    ])
    expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])

    // Now test Stop (DELETE) during a pre-text batch
    current.failCreateModel = false
    const hold2 = gate()
    const model2 = scriptedModel([
      { parts: reply("aborted"), gate: hold2.opened },
      { parts: reply("should not run") },
    ])
    await startTurn({ threadId, message: userMessage("m3", "third") })
    await model2.calls[0]
    steerRun(threadId, "fourth", "m4")
    stopRun(threadId)
    await waitForPendingBatch(threadId)
    await getActiveRun(threadId)?.ended

    const afterStop = loadMessages(threadId)
    expect(afterStop.map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4"])

    // recoverSteers leaves all messages intact with no duplicates
    await recoverSteers()
    expect(loadMessages(threadId).map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4"])
  })

  it("keeps a subscribe(run1) stream open across pre-text batch replacements until the final run finishes", async () => {
    const hold1 = gate()
    const hold2 = gate()
    const hold3 = gate()
    const model = scriptedModel([
      { parts: reply("aborted 1"), gate: hold1.opened },
      { parts: reply("aborted 2"), gate: hold2.opened },
      { parts: reply("final batched reply"), gate: hold3.opened },
    ])

    const run1 = await startTurn({ threadId, message: userMessage("m1", "first") })
    await model.calls[0]

    const chunks: { type: string; delta?: string; errorText?: string }[] = []
    let closed = false
    const reader = subscribe(run1).getReader()
    const reading = (async () => {
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          closed = true
          return
        }
        chunks.push(value as { type: string; delta?: string; errorText?: string })
      }
    })()

    // Send messages 2 and 3 about 300 ms apart before any reply text appears
    await new Promise((resolve) => setTimeout(resolve, 300))
    const res2 = await patch({ id: "m2", text: "second" })
    expect(res2.status).toBe(202)
    await model.calls[1]
    await run1.ended
    expect(closed).toBe(false)
    expect(chunks.some((c) => c.type === "finish")).toBe(false)

    const run2 = getActiveRun(threadId)!
    await new Promise((resolve) => setTimeout(resolve, 300))
    const res3 = await patch({ id: "m3", text: "third" })
    expect(res3.status).toBe(202)
    await model.calls[2]
    await run2.ended
    expect(closed).toBe(false)
    expect(chunks.some((c) => c.type === "finish")).toBe(false)

    // Release the final run and wait for the moved stream to finish and close
    hold3.open()
    await reading
    expect(closed).toBe(true)
    expect(chunks.filter((c) => c.type === "start")).toHaveLength(1)
    expect(chunks.at(-1)?.type).toBe("finish")
    expect(chunks.filter((c) => c.type === "finish")).toHaveLength(1)
    expect(
      chunks
        .filter((c) => c.type === "text-delta")
        .map((c) => c.delta ?? "")
        .join("")
    ).toBe("final batched reply")
  })

  it("closes moved subscriber streams on Stop or a failed restarted batch turn", async () => {
    // Case 1: Stop after a pre-text batch replacement closes the moved stream
    const hold1 = gate()
    const hold2 = gate()
    const model1 = scriptedModel([
      { parts: reply("aborted 1"), gate: hold1.opened },
      { parts: reply("aborted 2"), gate: hold2.opened },
    ])

    const run1 = await startTurn({ threadId, message: userMessage("s1", "first") })
    await model1.calls[0]
    let stopClosed = false
    const stopReader = subscribe(run1).getReader()
    const stopReading = (async () => {
      while (true) {
        const { done } = await stopReader.read()
        if (done) {
          stopClosed = true
          return
        }
      }
    })()

    const res2 = await patch({ id: "s2", text: "second" })
    expect(res2.status).toBe(202)
    await model1.calls[1]
    expect(stopClosed).toBe(false)

    stopRun(threadId)
    await stopReading
    expect(stopClosed).toBe(true)
    await waitForPendingBatch(threadId)
    await getActiveRun(threadId)?.ended

    // Case 2: Failed restarted turn delivers an error chunk and closes the moved stream
    const hold3 = gate()
    const model2 = scriptedModel([{ parts: reply("never"), gate: hold3.opened }])
    const run3 = await startTurn({ threadId, message: userMessage("s3", "third") })
    await model2.calls[0]

    const failChunks: { type: string; errorText?: string }[] = []
    let failClosed = false
    const failReader = subscribe(run3).getReader()
    const failReading = (async () => {
      while (true) {
        const { done, value } = await failReader.read()
        if (done) {
          failClosed = true
          return
        }
        failChunks.push(value as { type: string; errorText?: string })
      }
    })()

    current.failCreateModel = true
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const res4 = await patch({ id: "s4", text: "fourth" })
      expect(res4.status).toBe(202)
      await failReading
      await waitForPendingBatch(threadId)
    } finally {
      errorLog.mockRestore()
    }
    expect(failClosed).toBe(true)
    expect(failChunks.some((c) => c.type === "error")).toBe(true)
  })

  it("debounces post-text steers on an API bot into one prepareStep read with one data-steer per id", async () => {
    process.env.XIRYN_STEER_BATCH_MS = "50"
    const holdStep1 = gate()
    const model = scriptedModel([
      { parts: textThenToolCall("working on it"), streamGate: holdStep1.opened },
      { parts: reply("all handled") },
    ])

    const run = await startTurn({ threadId, message: userMessage("u1", "start") })
    await waitFor(
      () => run.chunks.some((c) => c.type === "text-delta"),
      "initial text-delta"
    )

    // Send two steers 15 ms apart (within the 50 ms debounce window)
    expect(steerRun(threadId, "also check A", "s1")).toEqual({
      id: "s1",
      text: "also check A",
      held: false,
    })
    await new Promise((r) => setTimeout(r, 15))
    expect(steerRun(threadId, "and check B", "s2")).toEqual({
      id: "s2",
      text: "and check B",
      held: false,
    })
    // Still in debounce buffer before window closes
    expect(run.steers).toEqual([])

    // Wait for debounce window to close, then let step 1 finish
    await waitFor(() => run.steers.length === 2, "debounced steers to flush")
    holdStep1.open()
    await run.ended

    // Single prepareStep read containing both steers via batchPrompt
    const secondPrompt = model.prompts[1]
    expect(promptText(secondPrompt.at(-1)!)).toContain(
      batchPrompt(["also check A", "and check B"])
    )

    // One data-steer chunk per message id
    const steerChunks = run.chunks.filter((c) => c.type === "data-steer")
    expect(steerChunks.map((c) => (c as { id?: string }).id)).toEqual(["s1", "s2"])

    // Saved as separate user bubbles
    const saved = loadMessages(threadId)
    expect(saved.filter((m) => m.role === "user").map((m) => m.id)).toEqual([
      "u1",
      "s1",
      "s2",
    ])
    expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])
  })

  it("batches three quick messages at 0 / 300 / 600 ms into one reply across 20 iterations", async () => {
    vi.useFakeTimers()
    try {
      for (let i = 0; i < 20; i++) {
        const iterThreadId = current
          .conn!.db.insert(schema.threads)
          .values({ agentId })
          .returning()
          .get().id

        const hold = gate()
        const model = scriptedModel([
          { parts: reply("aborted 1"), gate: hold.opened },
          { parts: reply("aborted 2"), gate: hold.opened },
          { parts: reply(`batched reply ${i}`), gate: hold.opened },
        ])

        const iterPost = (message: XirynMessage) =>
          sendRoute(
            new Request(`http://127.0.0.1:6796/api/threads/${iterThreadId}/turn`, {
              method: "POST",
              body: JSON.stringify({ message }),
            }),
            { params: Promise.resolve({ threadId: iterThreadId }) }
          )

        const iterPatch = (body: unknown) =>
          steerRoute(
            new Request(`http://127.0.0.1:6796/api/threads/${iterThreadId}/turn`, {
              method: "PATCH",
              body: JSON.stringify(body),
            }),
            { params: Promise.resolve({ threadId: iterThreadId }) }
          )

        const m1 = `i${i}-m1`
        const m2 = `i${i}-m2`
        const m3 = `i${i}-m3`

        // t = 0 ms: first message via POST (don't await before scheduling m2/m3)
        const p1 = iterPost(userMessage(m1, "one"))
        // Exercise the startup window (m2 right after m1) as well as the
        // 0 / 300 / 600 ms cadence, across PATCH+PATCH, PATCH+POST, and POST+POST.
        const m2Delay = i % 4 === 0 ? 0 : 300
        if (m2Delay > 0) await vi.advanceTimersByTimeAsync(m2Delay)

        const m2ViaPost = i % 3 === 2
        const m3ViaPost = i % 3 !== 0

        const p2 = m2ViaPost
          ? iterPost(userMessage(m2, "two"))
          : iterPatch({ id: m2, text: "two" })

        await vi.advanceTimersByTimeAsync(600 - m2Delay)
        const p3 = m3ViaPost
          ? iterPost(userMessage(m3, "three"))
          : iterPatch({ id: m3, text: "three" })

        const [res1, res2, res3] = await Promise.all([p1, p2, p3])
        expect(res1.status, `iter ${i} POST m1`).toBe(200)
        if (m2ViaPost) {
          expect(res2.status, `iter ${i} POST m2`).toBe(200)
        } else {
          expect(res2.status, `iter ${i} PATCH m2`).toBe(202)
          expect(await res2.json()).toEqual({ queued: true, id: m2, batched: true })
        }
        if (m3ViaPost) {
          expect(res3.status, `iter ${i} POST m3`).toBe(200)
        } else {
          expect(res3.status, `iter ${i} PATCH m3`).toBe(202)
          expect(await res3.json()).toEqual({ queued: true, id: m3, batched: true })
        }

        await waitForPendingBatch(iterThreadId)
        const finalRun = getActiveRun(iterThreadId)
        expect(finalRun, `iter ${i} active run`).toBeDefined()
        expect(finalRun!.steerBuffer, `iter ${i} steerBuffer`).toEqual([])
        hold.open()
        await finalRun!.ended
        await vi.advanceTimersByTimeAsync(0)

        const finalPrompt = model.prompts.at(-1)!
        const lastUser = finalPrompt.at(-1)!
        expect(lastUser.role).toBe("user")
        expect(promptText(lastUser), `iter ${i} final prompt`).toBe(
          batchPrompt(["one", "two", "three"])
        )

        const saved = loadMessages(iterThreadId)
        expect(
          saved.map((m) => [m.role, m.id]),
          `iter ${i} saved transcript`
        ).toEqual([
          ["user", m1],
          ["user", m2],
          ["user", m3],
          ["assistant", expect.any(String)],
        ])
        expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not drop a PATCH with 202 when initial startTurn validation fails", async () => {
    // Case 1: API model fails synchronously in createModel
    current.failCreateModel = true
    const p1 = sendRoute(
      new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
        method: "POST",
        body: JSON.stringify({ message: userMessage("fail-m1", "first") }),
      }),
      { params: Promise.resolve({ threadId }) }
    )
    const p2 = patch({ id: "fail-m2", text: "second" })
    const [res1, res2] = await Promise.all([p1, p2])
    expect(res1.status).toBe(400)
    // PATCH must get 409 so the client resends it, never a silent 202 drop
    expect(res2.status).toBe(409)
    expect(loadMessages(threadId)).toEqual([])
    expect(await waitForPendingBatch(threadId)).toBeNull()

    // Case 2: Harness fails asynchronously in harnessAuthStatus (428) while
    // PATCH arrives mid-auth-check — PATCH must still get 409, never 202.
    current.failCreateModel = false
    const authHold = gate()
    current.harnessAuthGate = authHold.opened
    current.harnessSignedOut = true
    vi.stubEnv("GHOST_SIMULATE_SIGNED_OUT_HARNESSES", "claude")
    try {
      const h1 = sendRoute(
        new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
          method: "POST",
          body: JSON.stringify({
            message: userMessage("fail-h1", "first harness"),
            model: "harness:claude/claude-opus-5-5",
          }),
        }),
        { params: Promise.resolve({ threadId }) }
      )
      // Wait for POST to enter harnessAuthStatus before sending PATCH
      await Promise.resolve()
      await Promise.resolve()
      const hRes2 = await patch({ id: "fail-h2", text: "second harness" })
      authHold.open()
      const hRes1 = await h1
      expect(hRes1.status).toBe(428)
      expect(hRes2.status).toBe(409)
      expect(loadMessages(threadId)).toEqual([])
      expect(await waitForPendingBatch(threadId)).toBeNull()
    } finally {
      current.harnessAuthGate = null
      current.harnessSignedOut = false
      vi.unstubAllEnvs()
    }
  })

  it("loses no message when Stop is called during the initial turn startup window", async () => {
    const hold = gate()
    scriptedModel([{ parts: reply("should not run"), gate: hold.opened }])

    // startTurn validates synchronously, saves m1, registers ownPending, and
    // suspends at `await sightOf(...)` before the run is created.
    const p1 = startTurn({ threadId, message: userMessage("stop-m1", "first") })
    // m2 joins ownPending during that startup window, then Stop cancels it
    expect(steerRun(threadId, "second", "stop-m2")).toEqual({
      id: "stop-m2",
      text: "second",
      held: false,
      batched: true,
    })
    expect(stopRun(threadId)).toBe(true)

    await expect(p1).rejects.toThrow("Turn was stopped.")
    expect(await waitForPendingBatch(threadId)).toBeNull()
    expect(getActiveRun(threadId)).toBeUndefined()

    // Neither m1 nor m2 is lost
    expect(loadMessages(threadId).map((m) => [m.role, m.id])).toEqual([
      ["user", "stop-m1"],
      ["user", "stop-m2"],
    ])
    expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])
  })
})

describe.skipIf(process.platform === "win32")("harness batching and debounce", () => {
  let dir: string
  let threadId: string
  const pathBefore = process.env.PATH
  const idleBefore = process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
  const sideAfterBefore = process.env.XIRYN_SIDE_REPLY_AFTER_MS
  const batchMsBefore = process.env.XIRYN_STEER_BATCH_MS

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "batch-harness-"))
    process.env.PATH = `${dir}${path.delimiter}${pathBefore ?? ""}`
    process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = "50"
    process.env.XIRYN_SIDE_REPLY_AFTER_MS = "100"
    process.env.XIRYN_STEER_BATCH_MS = "50"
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
    await waitForPendingBatch(threadId)
    for (let i = 0; i < 50 && getActiveRun(threadId); i++) {
      stopRun(threadId)
      await getActiveRun(threadId)?.ended
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const g = globalThis as unknown as {
      __xirynRuns?: Map<string, unknown>
      __xirynPendingBatches?: Map<string, unknown>
    }
    g.__xirynRuns?.clear()
    g.__xirynPendingBatches?.clear()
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

  it("debounces post-text Claude Code steers into one stdin push and one side reply", async () => {
    const MAIN_SESSION = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    const FORK_SESSION = "11111111-2222-3333-4444-555555555555"
    const mainStdinLog = path.join(dir, "main-stdin.log")
    const sideLog = path.join(dir, "side-calls.log")
    fs.writeFileSync(mainStdinLog, "")
    fs.writeFileSync(sideLog, "")

    const script = `
const fs = require("node:fs")
const path = require("node:path")
const readline = require("node:readline")
const dir = ${JSON.stringify(dir)}
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
const released = (name) =>
  fs.existsSync(path.join(dir, "release-" + name)) ||
  fs.existsSync(path.join(dir, "release-all"))
const until = (name) => new Promise((resolve) => {
  const check = () => (released(name) ? resolve() : setTimeout(check, 15))
  check()
})
const rl = readline.createInterface({ input: process.stdin })
if (process.argv.includes("--fork-session")) {
  let done = false
  rl.on("line", (line) => {
    if (done) return
    done = true
    const parsed = JSON.parse(line)
    fs.appendFileSync(${JSON.stringify(sideLog)}, JSON.stringify(parsed.message.content) + "\\n")
    out({ type: "system", subtype: "init", session_id: ${JSON.stringify(FORK_SESSION)} })
    out({ type: "assistant", message: { content: [{ type: "text", text: "One side reply for batch" }] } })
    out({ type: "result", subtype: "success", result: "One side reply for batch", session_id: ${JSON.stringify(FORK_SESSION)} })
  })
  rl.on("close", () => process.exit(0))
  return
}
let started = false
let finished = false
let closed = false
const buffered = []
rl.on("line", async (line) => {
  fs.appendFileSync(${JSON.stringify(mainStdinLog)}, line + "\\n")
  if (!started) {
    started = true
    out({ type: "system", subtype: "init", session_id: ${JSON.stringify(MAIN_SESSION)} })
    out(JSON.parse(line))
    out({ type: "assistant", message: { content: [{ type: "text", text: "Main started" }] } })
    await until("main")
    for (const q of buffered.splice(0)) out(JSON.parse(q))
    out({ type: "assistant", message: { content: [{ type: "text", text: "Main finished" }] } })
    out({ type: "result", subtype: "success", result: "Main finished", session_id: ${JSON.stringify(MAIN_SESSION)} })
    finished = true
    if (closed) process.exit(0)
    return
  }
  if (!finished) buffered.push(line)
})
rl.on("close", () => { closed = true; if (finished) process.exit(0) })
`
    fs.writeFileSync(path.join(dir, "claude"), `#!${process.execPath}\n${script}`, {
      mode: 0o755,
    })

    const run = await startTurn({ threadId, message: userMessage("u1", "build") })
    await waitFor(
      () => run.chunks.some((c) => c.type === "text-delta"),
      "main turn to stream initial text"
    )

    // Send 2 steers within the 50 ms debounce window
    steerRun(threadId, "check port", "s1")
    await new Promise((r) => setTimeout(r, 15))
    steerRun(threadId, "and check env", "s2")

    // Wait for the single side reply to finish
    await waitFor(
      () =>
        run.chunks.some(
          (c) =>
            c.type === "data-side-reply" &&
            (c as { data?: { status?: string } }).data?.status === "done"
        ),
      "single side reply for debounced batch"
    )

    // Exactly ONE stdin push for both steers (plus initial prompt + answered note)
    const stdinContents = fs
      .readFileSync(mainStdinLog, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line).message.content as string)
    const steerPushes = stdinContents.filter(
      (line) => line.startsWith("[steer:") && !line.includes(":answered]")
    )
    expect(steerPushes).toHaveLength(1)
    expect(steerPushes[0]).toContain(batchPrompt(["check port", "and check env"]))

    // Exactly ONE forked side-reply call
    const sideCalls = fs
      .readFileSync(sideLog, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string)
    expect(sideCalls).toHaveLength(1)
    expect(sideCalls[0]).toBe(batchPrompt(["check port", "and check env"]))

    // Release main and wait for run to finish
    fs.writeFileSync(path.join(dir, "release-main"), "")
    await run.ended

    // One data-steer per message id, and one side reply
    expect(
      run.chunks
        .filter((c) => c.type === "data-steer")
        .map((c) => (c as { id?: string }).id)
    ).toEqual(["s1", "s2"])

    const saved = loadMessages(threadId)
    expect(saved.map((m) => [m.role, m.id])).toEqual([
      ["user", "u1"],
      ["assistant", expect.any(String)],
      ["user", "s1"],
      ["user", "s2"],
      ["assistant", sideReplyMessageId("s1")],
      ["assistant", expect.any(String)],
    ])
    expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])
  })

  it("cancels a running batched side reply if the main Claude Code turn echoes the batch first", async () => {
    const MAIN_SESSION = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    const FORK_SESSION = "11111111-2222-3333-4444-555555555555"
    const sideStartedLog = path.join(dir, "side-started.log")
    const sideKilledLog = path.join(dir, "side-killed.log")
    fs.writeFileSync(sideStartedLog, "")
    fs.writeFileSync(sideKilledLog, "")

    const script = `
const fs = require("node:fs")
const path = require("node:path")
const readline = require("node:readline")
const dir = ${JSON.stringify(dir)}
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
const released = (name) =>
  fs.existsSync(path.join(dir, "release-" + name)) ||
  fs.existsSync(path.join(dir, "release-all"))
const until = (name) => new Promise((resolve) => {
  const check = () => (released(name) ? resolve() : setTimeout(check, 15))
  check()
})
const rl = readline.createInterface({ input: process.stdin })
if (process.argv.includes("--fork-session")) {
  process.on("SIGTERM", () => {
    fs.appendFileSync(${JSON.stringify(sideKilledLog)}, "killed\\n")
    process.exit(143)
  })
  let done = false
  rl.on("line", async () => {
    if (done) return
    done = true
    fs.appendFileSync(${JSON.stringify(sideStartedLog)}, "started\\n")
    await until("side-never")
    out({ type: "system", subtype: "init", session_id: ${JSON.stringify(FORK_SESSION)} })
    out({ type: "assistant", message: { content: [{ type: "text", text: "Late side reply" }] } })
    out({ type: "result", subtype: "success", result: "Late side reply", session_id: ${JSON.stringify(FORK_SESSION)} })
  })
  rl.on("close", () => process.exit(0))
  return
}
let started = false
let finished = false
let closed = false
const buffered = []
rl.on("line", async (line) => {
  if (!started) {
    started = true
    out({ type: "system", subtype: "init", session_id: ${JSON.stringify(MAIN_SESSION)} })
    out(JSON.parse(line))
    out({ type: "assistant", message: { content: [{ type: "text", text: "Main started" }] } })
    await until("main")
    for (const q of buffered.splice(0)) out(JSON.parse(q))
    await until("main-end")
    out({ type: "assistant", message: { content: [{ type: "text", text: "Main finished" }] } })
    out({ type: "result", subtype: "success", result: "Main finished", session_id: ${JSON.stringify(MAIN_SESSION)} })
    finished = true
    if (closed) process.exit(0)
    return
  }
  if (!finished) buffered.push(line)
})
rl.on("close", () => { closed = true; if (finished) process.exit(0) })
`
    fs.writeFileSync(path.join(dir, "claude"), `#!${process.execPath}\n${script}`, {
      mode: 0o755,
    })

    const run = await startTurn({ threadId, message: userMessage("u1", "build") })
    await waitFor(
      () => run.chunks.some((c) => c.type === "text-delta"),
      "main turn initial text"
    )

    steerRun(threadId, "batch one", "b1")
    steerRun(threadId, "batch two", "b2")
    await waitFor(
      () => fs.readFileSync(sideStartedLog, "utf8").includes("started"),
      "batched side reply to start"
    )

    // Main echoes the batch before the side reply finishes
    fs.writeFileSync(path.join(dir, "release-main"), "")
    await waitFor(
      () => fs.readFileSync(sideKilledLog, "utf8").includes("killed"),
      "batched side reply to be cancelled"
    )

    fs.writeFileSync(path.join(dir, "release-main-end"), "")
    await run.ended

    const saved = loadMessages(threadId)
    expect(saved.some((m) => m.id === sideReplyMessageId("b1"))).toBe(false)
    expect(saved.filter((m) => m.role === "user").map((m) => m.id)).toEqual([
      "u1",
      "b1",
      "b2",
    ])
    expect(current.conn!.db.select().from(schema.pendingSteers).all()).toEqual([])
  })

  it("restarts agy with the full batch before any text streams, and holds steers after text streams", async () => {
    current.conn!.db.update(schema.agents).set({ model: "harness:agy" }).run()
    const callsLog = path.join(dir, "agy-calls.log")
    fs.writeFileSync(callsLog, "")

    // First call waits (no text yet) until killed; second call emits text then waits for release-2
    const script = `
const fs = require("node:fs")
const path = require("node:path")
const dir = ${JSON.stringify(dir)}
const callsLog = ${JSON.stringify(callsLog)}
const args = process.argv.slice(2)
const pIdx = args.indexOf("-p")
const prompt = pIdx >= 0 ? args[pIdx + 1] : ""
const existing = fs.readFileSync(callsLog, "utf8").trim().split("\\n").filter(Boolean)
const callNum = existing.length + 1
fs.appendFileSync(callsLog, JSON.stringify(prompt) + "\\n")
const released = (name) =>
  fs.existsSync(path.join(dir, "release-" + name)) ||
  fs.existsSync(path.join(dir, "release-all"))
const until = (name) => new Promise((resolve) => {
  const check = () => (released(name) ? resolve() : setTimeout(check, 15))
  check()
})
;(async () => {
  if (callNum === 1) {
    // Wait silently before emitting any text so the second message aborts and restarts us
    await until("never-1")
    process.exit(0)
  }
  if (callNum === 2) {
    process.stdout.write(JSON.stringify({ type: "message", role: "assistant", content: "batched agy reply", delta: true }) + "\\n")
    await until("call-2")
    process.exit(0)
  }
  process.stdout.write(JSON.stringify({ type: "message", role: "assistant", content: "follow-up agy reply", delta: true }) + "\\n")
  process.exit(0)
})()
`
    fs.writeFileSync(path.join(dir, "agy"), `#!${process.execPath}\n${script}`, {
      mode: 0o755,
    })

    const readCalls = () =>
      fs
        .readFileSync(callsLog, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as string)

    await startTurn({ threadId, message: userMessage("a1", "first agy") })
    await waitFor(() => readCalls().length === 1, "first agy spawn")

    // Second message before any text -> aborts call 1 and restarts with batchPrompt
    const batched = steerRun(threadId, "second agy", "a2")
    expect(batched).toEqual({ id: "a2", text: "second agy", held: false, batched: true })

    await waitFor(() => readCalls().length === 2, "restarted agy spawn")
    expect(readCalls()[1]).toContain(batchPrompt(["first agy", "second agy"]))

    // Wait for call 2 to emit text, then steer -> stays held for agy
    const run2 = getActiveRun(threadId)!
    await waitFor(
      () => run2.chunks.some((c) => c.type === "text-delta"),
      "agy text-delta"
    )
    const held = steerRun(threadId, "after text", "a3")
    expect(held).toEqual({ id: "a3", text: "after text", held: true })

    fs.writeFileSync(path.join(dir, "release-call-2"), "")
    await run2.ended
    await waitFor(() => readCalls().length === 3, "follow-up agy turn for held steer")
    await getActiveRun(threadId)?.ended

    const saved = loadMessages(threadId)
    expect(saved.map((m) => m.role)).toEqual([
      "user",
      "user",
      "assistant",
      "user",
      "assistant",
    ])
    expect(saved[0].id).toBe("a1")
    expect(saved[1].id).toBe("a2")
    expect(saved[2].parts).toEqual([{ type: "text", text: "batched agy reply" }])
  })
})

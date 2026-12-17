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
import {
  buildHarnessArgs,
  clearHarnessBinaryCache,
  runHarnessTurn,
  streamInputLine,
  type HarnessSteer,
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
  model: null as unknown,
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

// Every API turn runs on the scripted model below; harness bots keep theirs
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

const runtime = await import("@/lib/agent/runtime")
const { getActiveRun, loadMessages, placeSteers, splitSteers, startTurn, steerRun } =
  runtime
const { PATCH: steerRoute, POST: sendRoute } =
  await import("@/app/api/threads/[threadId]/turn/route")

type Part = XirynMessage["parts"][number]

// Rows come back in the order they were written, each at least 1 ms later
const expectSendOrder = (saved: XirynMessage[]) => {
  const times = saved.map((message) =>
    Date.parse((message.metadata as { createdAt: string }).createdAt)
  )
  times.slice(1).forEach((time, index) => expect(time).toBeGreaterThan(times[index]))
}

const text = (value: string) => ({ type: "text", text: value }) as Part
const stepStart = { type: "step-start" } as Part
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

// A model that plays one scripted step per call. A step can wait on a gate
// so the test can steer while the model works.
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

async function drain(stream: ReadableStream<{ type: string }>) {
  const chunks: { type: string; [key: string]: unknown }[] = []
  const reader = stream.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) return chunks
    chunks.push(value)
  }
}

const promptText = (message: { content: unknown }) =>
  typeof message.content === "string"
    ? message.content
    : (message.content as { type: string; text?: string }[])
        .map((part) => part.text ?? "")
        .join("")

let threadId: string
// Claude Code bots run through the runtime close stdin this soon once idle
const idleBefore = process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
const batchMsBefore = process.env.XIRYN_STEER_BATCH_MS

beforeEach(() => {
  process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = "50"
  process.env.XIRYN_STEER_BATCH_MS = "0"
  current.conn = openTestDb()
  const agent = current.conn.db
    .insert(schema.agents)
    .values({ name: "Verdia", role: "Engineer", model: "openai/mock" })
    .returning()
    .get()
  threadId = current.conn.db
    .insert(schema.threads)
    .values({ agentId: agent.id })
    .returning()
    .get().id
})

afterEach(async () => {
  // Let any follow-up turn settle before the database goes away
  for (let i = 0; i < 50 && getActiveRun(threadId); i++) {
    await getActiveRun(threadId)?.ended
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  current.conn?.sqlite.close()
  current.conn = null
  if (idleBefore === undefined) delete process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
  else process.env.XIRYN_CLAUDE_INPUT_IDLE_MS = idleBefore
  if (batchMsBefore === undefined) delete process.env.XIRYN_STEER_BATCH_MS
  else process.env.XIRYN_STEER_BATCH_MS = batchMsBefore
})

describe("PATCH /api/threads/[threadId]/turn", () => {
  const patch = (body: unknown) =>
    steerRoute(
      new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
        method: "PATCH",
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      { params: Promise.resolve({ threadId }) }
    )

  it("queues the message with 202 while a run is active", async () => {
    const hold = gate()
    const model = scriptedModel([
      { parts: reply("ok"), gate: hold.opened },
      { parts: reply("read the steer") },
    ])
    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await model.calls[0]
    run.hasText = true
    const response = await patch({ text: "  also check the logs  " })
    expect(response.status).toBe(202)
    const body = await response.json()
    expect(body).toEqual({ queued: true, id: expect.any(String), held: false })
    expect(run.steers).toEqual([{ id: body.id, text: "also check the logs" }])
    // A normal send while it runs is still refused
    const send = await sendRoute(
      new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
        method: "POST",
        body: JSON.stringify({ message: userMessage("u2", "again") }),
      }),
      { params: Promise.resolve({ threadId }) }
    )
    expect(send.status).toBe(409)
    hold.open()
    await run.ended
    // Never read in that one-step answer: it became the next turn
    await model.calls[1]
    await getActiveRun(threadId)?.ended
  })

  it("returns 202 with batched: true when no assistant text has streamed yet", async () => {
    const hold = gate()
    const model = scriptedModel([
      { parts: reply("aborted"), gate: hold.opened },
      { parts: reply("batched answer") },
    ])
    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await model.calls[0]
    const responsePromise = patch({ id: "b2", text: "also check the logs" })
    hold.open()
    const response = await responsePromise
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ queued: true, id: "b2", batched: true })
    await run.ended
    await model.calls[1]
    await getActiveRun(threadId)?.ended
  })

  it("returns 409 when no run is active", async () => {
    expect(steerRun(threadId, "hi")).toBeNull()
    expect((await patch({ text: "hi" })).status).toBe(409)
  })

  it("returns 400 for empty, too long or malformed bodies", async () => {
    expect((await patch({ text: "   " })).status).toBe(400)
    expect((await patch({ text: "x".repeat(100_001) })).status).toBe(400)
    expect((await patch({ message: "hi" })).status).toBe(400)
    expect((await patch("{not json")).status).toBe(400)
  })
})

describe("pictures on an API bot's message", () => {
  it("reach the model as file parts read from data/uploads while the stored message keeps its URL", async () => {
    const name = `steering-test-${Date.now()}.png`
    const file = path.join(os.tmpdir(), "uploads", name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7])
    fs.writeFileSync(file, bytes)
    try {
      const model = scriptedModel([{ parts: reply("a cat") }])
      const url = `/api/media/uploads/${name}`
      const run = await startTurn({
        threadId,
        message: {
          id: "u1",
          role: "user",
          parts: [{ type: "file", url, mediaType: "image/png", filename: "cat.png" }],
        },
      })
      await run.ended
      const user = model.prompts[0].find((message) => message.role === "user")
      const filePart = (user?.content as { type: string }[]).find(
        (part) => part.type === "file"
      ) as { mediaType: string; data: unknown } | undefined
      expect(filePart?.mediaType).toBe("image/png")
      // The SDK hands providers inline bytes as { type: "data", data: <base64> }
      expect(filePart?.data).toEqual({ type: "data", data: bytes.toString("base64") })
      const stored = loadMessages(threadId).find((message) => message.id === "u1")
      expect(stored?.parts).toEqual([
        { type: "file", url, mediaType: "image/png", filename: "cat.png" },
      ])
    } finally {
      fs.rmSync(file, { force: true })
    }
  })
})

describe("steering an API bot", () => {
  it("drains the queue in prepareStep and publishes data-steer before that step's start-step", async () => {
    const hold = gate()
    const model = scriptedModel([
      { parts: toolCall, gate: hold.opened },
      { parts: reply("done, logs checked") },
    ])
    const run = await startTurn({ threadId, message: userMessage("u1", "build it") })
    const chunks = drain(runtime.subscribe(run))
    await model.calls[0]
    run.hasText = true
    expect(steerRun(threadId, "check the logs", "s1")).toEqual({
      id: "s1",
      text: "check the logs",
      held: false,
    })
    hold.open()
    const types = (await chunks).map((chunk) => chunk.type)
    await run.ended

    // Read before the second step, and gone from the queue
    expect(run.steers).toEqual([])
    const steerAt = types.indexOf("data-steer")
    const starts = types.flatMap((type, index) => (type === "start-step" ? [index] : []))
    expect(starts).toHaveLength(2)
    expect(steerAt).toBeGreaterThan(starts[0])
    expect(steerAt).toBeLessThan(starts[1])
    const steerChunk = (await chunks)[steerAt]
    expect(steerChunk).toMatchObject({
      id: "s1",
      data: { id: "s1", text: "check the logs" },
    })

    // The second step sees it as the last message, a user one
    const second = model.prompts[1]
    expect(second.at(-1)?.role).toBe("user")
    expect(promptText(second.at(-1)!)).toContain("check the logs")
    expect(model.prompts[0].some((m) => promptText(m).includes("check the logs"))).toBe(
      false
    )

    // Saved as the conversation reads: the tool call, the person's message
    // where the bot read it, then the answer, in createdAt order
    const saved = loadMessages(threadId).slice(1)
    expect(saved.map((message) => message.role)).toEqual([
      "assistant",
      "user",
      "assistant",
    ])
    expectSendOrder(saved)
    const kinds = (message: XirynMessage) =>
      message.parts.map((part) => part.type).filter((type) => type !== "step-start")
    expect(kinds(saved[0])).toEqual(["tool-routine_list"])
    expect(saved[1]).toMatchObject({
      id: "s1",
      parts: [{ type: "text", text: "check the logs" }],
    })
    expect(kinds(saved[2])).toEqual(["text"])
    expect(saved.some((message) => kinds(message).includes("data-steer"))).toBe(false)

    // The next turn's model history has the steer as a user message between
    // the reply's earlier and later content
    const next = scriptedModel([{ parts: reply("sure") }])
    const second2 = await startTurn({ threadId, message: userMessage("u2", "thanks") })
    await next.calls[0]
    await second2.ended
    const history = next.prompts[0].filter((message) => message.role !== "system")
    expect(history.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "user",
      "assistant",
      "user",
    ])
    expect(promptText(history[3])).toContain("check the logs")
    expect(promptText(history[4])).toBe("done, logs checked")
    expect(promptText(history[5])).toBe("thanks")
  })

  it("starts a new turn with steering the run never read", async () => {
    const hold = gate()
    const model = scriptedModel([
      { parts: reply("first answer"), gate: hold.opened },
      { parts: reply("answering the leftovers") },
    ])
    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await model.calls[0]
    run.hasText = true
    steerRun(threadId, "one more thing")
    steerRun(threadId, "and another")
    hold.open()
    await run.ended

    // The follow-up turn starts on its own with both texts as one message
    await model.calls[1]
    const followUp = getActiveRun(threadId)
    expect(followUp).toBeDefined()
    expect(followUp).not.toBe(run)
    await followUp!.ended
    const last = model.prompts[1].at(-1)!
    expect(last.role).toBe("user")
    expect(promptText(last)).toBe("one more thing\n\nand another")

    const saved = loadMessages(threadId)
    expect(saved.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ])
    expect(saved[1].parts.some((part) => part.type === "data-steer")).toBe(false)
    expect(saved[2].parts).toEqual([
      { type: "text", text: "one more thing\n\nand another" },
    ])
  })

  it("starts a new turn with unread steering after a stop", async () => {
    const hold = gate()
    const model = scriptedModel([
      { parts: reply("never finished"), gate: hold.opened },
      { parts: reply("picked it up") },
    ])
    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await model.calls[0]
    run.hasText = true
    steerRun(threadId, "change of plan")
    runtime.stopRun(threadId)
    hold.open()
    await run.ended
    await model.calls[1]
    await getActiveRun(threadId)?.ended
    expect(promptText(model.prompts[1].at(-1)!)).toBe("change of plan")
  })
})

describe("placing and replaying steering", () => {
  it("puts steering right before the step that read it, or last", () => {
    const parts = [stepStart, text("one"), stepStart, text("two")]
    const placed = placeSteers(parts, [
      { step: 1, steers: [{ id: "a", text: "faster" }] },
      { step: 5, steers: [{ id: "b", text: "late" }] },
    ])
    expect(placed.map((part) => part.type)).toEqual([
      "step-start",
      "text",
      "data-steer",
      "step-start",
      "text",
      "data-steer",
    ])
    expect(placeSteers(parts, [])).toBe(parts)
  })

  it("splits a reply around its steering for the model", () => {
    const reply: XirynMessage = {
      id: "r",
      role: "assistant",
      parts: [
        text("before"),
        { type: "data-steer", id: "s", data: { id: "s", text: "go left" } } as Part,
        text("after"),
      ],
    }
    const split = splitSteers([userMessage("u", "hi"), reply])
    expect(split.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ])
    expect(split[2].parts[0]).toMatchObject({ type: "text" })
    expect((split[2].parts[0] as { text: string }).text).toContain("go left")
    expect(split[3].parts).toEqual([text("after")])
  })
})

describe("claude stream input", () => {
  it("passes --input-format stream-json and no trailing prompt", () => {
    const args = buildHarnessArgs({ harness: "claude", prompt: "-rf hi" })
    expect(args[args.indexOf("--input-format") + 1]).toBe("stream-json")
    expect(args).not.toContain("--")
    expect(args).not.toContain("-rf hi")
  })

  it("leaves agy's args alone", () => {
    const args = buildHarnessArgs({ harness: "agy", prompt: "hi" })
    expect(args).not.toContain("--input-format")
    expect(args.slice(-2)).toEqual(["-p", "hi"])
  })

  it("writes one stream-json user message per line", () => {
    const line = streamInputLine("hello")
    expect(line.endsWith("\n")).toBe(true)
    expect(JSON.parse(line)).toEqual({
      type: "user",
      message: { role: "user", content: "hello" },
      parent_tool_use_id: null,
      session_id: "",
    })
    expect(streamInputLine("hello", [])).toBe(line)
  })

  it("adds attached pictures as base64 image blocks after the text", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "xiryn-picture-"))
    try {
      const file = path.join(tmp, "a.png")
      fs.writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))
      const img = { path: file, mediaType: "image/png" }
      expect(JSON.parse(streamInputLine("hi", [img])).message).toEqual({
        role: "user",
        content: [
          { type: "text", text: "hi" },
          {
            type: "image",
            source: {
              type: "base64",
              media_type: "image/png",
              data: fs.readFileSync(file).toString("base64"),
            },
          },
        ],
      })
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe.skipIf(process.platform === "win32")("steering a harness turn", () => {
  let dir: string | undefined
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })

  // A stand-in CLI that answers each stdin line with a reply and a result,
  // logs what it was sent, and exits once stdin is closed
  function fakeCli(name: "claude" | "agy") {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "steer-cli-"))
    const file = path.join(dir, name)
    const log = path.join(dir, "stdin.log")
    fs.writeFileSync(
      file,
      [
        "#!/bin/sh",
        "n=0",
        `: > '${log}'`,
        "while IFS= read -r line; do",
        "  n=$((n+1))",
        `  printf '%s\\n' "$line" >> '${log}'`,
        `  printf '{"type":"assistant","message":{"content":[{"type":"text","text":"reply %s"}]}}\\n' "$n"`,
        `  printf '{"type":"result","subtype":"success","result":"reply %s","session_id":"s1"}\\n' "$n"`,
        "done",
        `echo closed >> '${log}'`,
        "",
      ].join("\n"),
      { mode: 0o755 }
    )
    return { file, log }
  }

  it("writes the prompt and a steer to claude's stdin, then closes it once idle", async () => {
    const { file, log } = fakeCli("claude")
    const queue = ["skip the tests"]
    const nextMessage = vi.fn(() => queue.shift() ?? null)
    const result = await runHarnessTurn({
      harness: "claude",
      prompt: "--build it",
      binaryPath: file,
      nextMessage,
      inputIdleMs: 50,
    })
    expect(result.error).toBeNull()
    expect(result.exitCode).toBe(0)
    expect(result.text).toBe("reply 1\n\nreply 2")
    // Asked after each result, then again when the idle time runs out with
    // nothing waiting, so stdin closes
    expect(nextMessage).toHaveBeenCalledTimes(3)
    const lines = fs.readFileSync(log, "utf8").trim().split("\n")
    expect(lines.at(-1)).toBe("closed")
    expect(lines.slice(0, -1).map((line) => JSON.parse(line).message.content)).toEqual([
      "--build it",
      "skip the tests",
    ])
  })

  it("closes claude's stdin once idle after the first result when nothing is waiting", async () => {
    const { file } = fakeCli("claude")
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await runHarnessTurn({
      harness: "claude",
      prompt: "hi",
      binaryPath: file,
      inputIdleMs: 50,
    })
    expect(result.text).toBe("reply 1")
    expect(result.exitCode).toBe(0)
    expect(errors).toHaveBeenCalledWith(
      "[xiryn] harness: stdin closed reason=idle idleMs=50"
    )
    errors.mockRestore()
  })

  it("never writes agy steering to stdin: it stays queued", async () => {
    const { file, log } = fakeCli("agy")
    const nextMessage = vi.fn(() => "steer")
    const result = await runHarnessTurn({
      harness: "agy",
      prompt: "hi",
      binaryPath: file,
      nextMessage,
    })
    expect(result.exitCode).toBe(0)
    expect(nextMessage).not.toHaveBeenCalled()
    expect(fs.readFileSync(log, "utf8").trim()).toBe("closed")
  })
})

// A stand-in claude run with `--replay-user-messages`: it logs each stdin line
// as it arrives, then answers them in order: the line echoed back as a user
// message, a reply, and a result held until `release(n)` (or `releaseAll()`).
// Once stdin closes it logs "closed" and exits, after `release("exit")`.
function echoingClaude(dir: string) {
  const file = path.join(dir, "claude")
  const log = path.join(dir, "stdin.log")
  const script = `
const fs = require("node:fs")
const path = require("node:path")
const dir = ${JSON.stringify(dir)}
const log = path.join(dir, "stdin.log")
fs.writeFileSync(log, "")
const out = (event) => process.stdout.write(JSON.stringify(event) + "\\n")
const released = (name) =>
  fs.existsSync(path.join(dir, "release-" + name)) ||
  fs.existsSync(path.join(dir, "release-all"))
const until = (name) =>
  new Promise((resolve) => {
    const check = () => (released(name) ? resolve() : setTimeout(check, 10))
    check()
  })
const queue = []
let n = 0
let busy = false
let closed = false
async function pump() {
  if (busy) return
  busy = true
  while (queue.length) {
    const line = queue.shift()
    n++
    out(JSON.parse(line))
    out({ type: "assistant", message: { content: [{ type: "text", text: "reply " + n }] } })
    await until(n)
    fs.appendFileSync(log, "result " + n + "\\n")
    out({ type: "result", subtype: "success", result: "reply " + n, session_id: "s1" })
  }
  busy = false
  if (closed) {
    await until("exit")
    process.exit(0)
  }
}
const rl = require("node:readline").createInterface({ input: process.stdin })
rl.on("line", (line) => {
  fs.appendFileSync(log, line + "\\n")
  queue.push(line)
  void pump()
})
rl.on("close", () => {
  fs.appendFileSync(log, "closed\\n")
  closed = true
  void pump()
})
`
  fs.writeFileSync(file, `#!${process.execPath}\n${script}`, { mode: 0o755 })
  return {
    file,
    release: (name: number | "exit" | "all") =>
      fs.writeFileSync(path.join(dir, `release-${name}`), ""),
    // Log lines: stdin messages as their content, plus "result n" / "closed"
    lines: () =>
      (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "")
        .trim()
        .split("\n")
        .map((line) => (line.startsWith("{") ? JSON.parse(line).message.content : line)),
  }
}

// The `[xiryn] steer:` lines logged for one steer id, without the prefix
function steerLog(errors: { mock: { calls: unknown[][] } }, id: string) {
  return errors.mock.calls
    .map((call) => String(call[0]))
    .filter((line) => line.startsWith("[xiryn] steer: ") && line.includes(`id=${id}`))
    .map((line) => line.slice("[xiryn] steer: ".length))
}

async function waitFor(check: () => boolean, what: string) {
  for (let i = 0; i < 500; i++) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for ${what}`)
}

describe.skipIf(process.platform === "win32")("pushing a steer into claude", () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "steer-push-"))
  })
  afterEach(() => {
    fs.writeFileSync(path.join(dir, "release-all"), "")
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it("writes a pushed steer before the first result and reads it on the echo", async () => {
    const cli = echoingClaude(dir)
    const events: string[] = []
    let push: ((steer: HarnessSteer) => boolean) | undefined
    const onSteerRead = vi.fn((id: string) => events.push(`read ${id}`))
    const nextMessage = vi.fn(() => null)
    const done = runHarnessTurn({
      harness: "claude",
      prompt: "build it",
      binaryPath: cli.file,
      nextMessage,
      inputIdleMs: 50,
      onSteerReady: (ready) => (push = ready),
      onSteerRead,
      onText: (delta) => events.push(delta.trim()),
    })
    await waitFor(() => events.includes("reply 1"), "the first reply")
    expect(push?.({ id: "s1", text: "check the logs" })).toBe(true)
    await waitFor(() => cli.lines().length >= 2, "the steer in stdin")
    // Written with its id on the first line, but not read: no echo yet
    expect(cli.lines()).toEqual(["build it", "[steer:s1]\ncheck the logs"])
    expect(onSteerRead).not.toHaveBeenCalled()
    cli.release("all")
    const result = await done
    expect(result.exitCode).toBe(0)
    expect(result.text).toBe("reply 1\n\nreply 2")
    // The prompt's own echo is ignored; the steer's is read between replies
    expect(onSteerRead).toHaveBeenCalledTimes(1)
    expect(events).toEqual(["reply 1", "read s1", "reply 2"])
    // The first result left stdin open for the echo; after the next one it
    // closed once idle
    expect(nextMessage).toHaveBeenCalledTimes(2)
    expect(cli.lines()).toEqual([
      "build it",
      "[steer:s1]\ncheck the logs",
      "result 1",
      "result 2",
      "closed",
    ])
    expect(push?.({ id: "s2", text: "too late" })).toBe(false)
  })

  it("closes stdin once idle after the result when no echo is waiting, then refuses pushes", async () => {
    const cli = echoingClaude(dir)
    let push: ((steer: HarnessSteer) => boolean) | undefined
    const onSteerRead = vi.fn()
    const done = runHarnessTurn({
      harness: "claude",
      prompt: "hi",
      binaryPath: cli.file,
      inputIdleMs: 50,
      onSteerReady: (ready) => (push = ready),
      onSteerRead,
    })
    cli.release(1)
    await waitFor(() => cli.lines().at(-1) === "closed", "stdin to close")
    expect(push?.({ id: "s1", text: "after the end" })).toBe(false)
    cli.release("exit")
    const result = await done
    expect(result.text).toBe("reply 1")
    expect(cli.lines()).toEqual(["hi", "result 1", "closed"])
    expect(onSteerRead).not.toHaveBeenCalled()
  })

  it("keeps stdin open for inputIdleMs after a result, and writes a push made meanwhile", async () => {
    const cli = echoingClaude(dir)
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    let push: ((steer: HarnessSteer) => boolean) | undefined
    let resultAt = 0
    const onSteerRead = vi.fn()
    const done = runHarnessTurn({
      harness: "claude",
      prompt: "hi",
      binaryPath: cli.file,
      inputIdleMs: 400,
      onSteerReady: (ready) => (push = ready),
      onSteerRead,
      onResult: () => (resultAt = Date.now()),
    })
    cli.release(1)
    await waitFor(() => resultAt > 0, "the first result")
    // Alive and silent (a background task, say): stdin is still open
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(cli.lines()).toEqual(["hi", "result 1"])
    expect(push?.({ id: "s1", text: "one more" })).toBe(true)
    await waitFor(() => onSteerRead.mock.calls.length === 1, "the steer's echo")
    expect(onSteerRead).toHaveBeenCalledWith("s1")
    cli.release(2)
    await waitFor(() => cli.lines().includes("result 2"), "the second result")
    const secondAt = Date.now()
    // The second result starts the timer again; it closes stdin about
    // inputIdleMs later
    await waitFor(() => cli.lines().at(-1) === "closed", "stdin to close")
    expect(Date.now() - secondAt).toBeGreaterThanOrEqual(300)
    expect(push?.({ id: "s2", text: "too late" })).toBe(false)
    cli.release("exit")
    const result = await done
    expect(result.text).toBe("reply 1\n\nreply 2")
    expect(cli.lines()).toEqual([
      "hi",
      "result 1",
      "[steer:s1]\none more",
      "result 2",
      "closed",
    ])
    expect(errors).toHaveBeenCalledWith(
      "[xiryn] harness: stdin closed reason=idle idleMs=400"
    )
    errors.mockRestore()
  })

  // claude that answers the first line, then, once a steer comes, echoes
  // `echoes` (user message contents) before its final reply and result
  function reshapingClaude(echoes: unknown[]) {
    const file = path.join(dir, "claude")
    fs.writeFileSync(
      file,
      `#!${process.execPath}
const out = (event) => process.stdout.write(JSON.stringify(event) + "\\n")
const say = (text) => out({ type: "assistant", message: { content: [{ type: "text", text }] } })
let n = 0
const rl = require("node:readline").createInterface({ input: process.stdin })
rl.on("line", (line) => {
  n++
  if (n === 1) return say("reply 1")
  for (const content of ${JSON.stringify(echoes)}) out({ type: "user", message: { content } })
  say("reply 2")
  out({ type: "result", subtype: "success", result: "reply 2", session_id: "s1" })
})
rl.on("close", () => process.exit(0))
`,
      { mode: 0o755 }
    )
    return file
  }

  async function steerInto(file: string, steer: HarnessSteer) {
    const events: string[] = []
    let push: ((steer: HarnessSteer) => boolean) | undefined
    const done = runHarnessTurn({
      harness: "claude",
      prompt: "build it",
      binaryPath: file,
      inputIdleMs: 50,
      onSteerReady: (ready) => (push = ready),
      onSteerRead: (id) => events.push(`read ${id}`),
      onText: (delta) => events.push(delta.trim()),
    })
    await waitFor(() => events.includes("reply 1"), "the first reply")
    expect(push?.(steer)).toBe(true)
    const result = await done
    expect(result.exitCode).toBe(0)
    return events
  }

  const image = {
    type: "image",
    source: { type: "base64", media_type: "image/png", data: "iVBO" },
  }

  it("reads an echo by its id when claude rewrites the text and adds image blocks", async () => {
    const file = reshapingClaude([
      [{ type: "text", text: "[steer:s1]\nCheck the logs, please." }, image],
    ])
    const events = await steerInto(file, { id: "s1", text: "check the logs" })
    expect(events).toEqual(["reply 1", "read s1", "reply 2"])
  })

  it("logs an echo that matches no unread steer with 80-character excerpts", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const stray = `[steer:other] ${"y".repeat(200)}`
    const steer = { id: "s1", text: "x".repeat(200) }
    const file = reshapingClaude([stray, `[steer:s1]\n${steer.text}`])
    const events = await steerInto(file, steer)
    // The stray echo is skipped; the real one is still read
    expect(events).toEqual(["reply 1", "read s1", "reply 2"])
    expect(errors).toHaveBeenCalledWith(
      `[xiryn] steer: echo matched no unread steer: echo=${JSON.stringify(stray.slice(0, 80))} oldest=${JSON.stringify("x".repeat(80))}`
    )
    errors.mockRestore()
  })

  it("never pushes into agy: the push returns false and writes nothing", async () => {
    const file = path.join(dir, "agy")
    const log = path.join(dir, "stdin.log")
    fs.writeFileSync(
      file,
      `#!/bin/sh\n: > '${log}'\nwhile IFS= read -r line; do printf '%s\\n' "$line" >> '${log}'; done\necho closed >> '${log}'\n`,
      { mode: 0o755 }
    )
    let push: ((steer: HarnessSteer) => boolean) | undefined
    const result = await runHarnessTurn({
      harness: "agy",
      prompt: "hi",
      binaryPath: file,
      onSteerReady: (ready) => {
        push = ready
        expect(ready({ id: "s1", text: "steer" })).toBe(false)
      },
    })
    expect(result.exitCode).toBe(0)
    expect(push).toBeDefined()
    expect(push?.({ id: "s1", text: "steer" })).toBe(false)
    expect(fs.readFileSync(log, "utf8").trim()).toBe("closed")
  })
})

describe.skipIf(process.platform === "win32")("steering a Claude Code bot", () => {
  let dir: string
  let cli: ReturnType<typeof echoingClaude>
  const pathBefore = process.env.PATH
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "steer-bot-"))
    cli = echoingClaude(dir)
    process.env.PATH = `${dir}${path.delimiter}${pathBefore ?? ""}`
    clearHarnessBinaryCache()
    current
      .conn!.db.update(schema.agents)
      .set({ model: "harness:claude", permissionMode: "default" })
      .run()
  })
  afterEach(async () => {
    cli.release("all")
    for (let i = 0; i < 50 && getActiveRun(threadId); i++) {
      await getActiveRun(threadId)?.ended
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    process.env.PATH = pathBefore
    clearHarnessBinaryCache()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const deltas = (run: { chunks: { type: string; delta?: unknown }[] }) =>
    run.chunks.flatMap((chunk) =>
      chunk.type === "text-delta" ? [String(chunk.delta).trim()] : []
    )

  it("publishes data-steer only on the echo and saves text, steer, text", async () => {
    const run = await startTurn({ threadId, message: userMessage("u1", "build it") })
    await waitFor(() => deltas(run).includes("reply 1"), "the first reply")
    expect(steerRun(threadId, "check the logs", "s1")).toEqual({
      id: "s1",
      text: "check the logs",
      held: false,
    })
    // Written to claude's stdin at once, but not shown until it's read
    expect(run.steers).toEqual([])
    expect(run.sent).toEqual([{ id: "s1", text: "check the logs" }])
    await waitFor(
      () => cli.lines().some((line) => String(line).includes("check the logs")),
      "the steer in stdin"
    )
    expect(cli.lines()).not.toContain("result 1")
    expect(run.chunks.some((chunk) => chunk.type === "data-steer")).toBe(false)
    cli.release("all")
    await run.ended

    const types = run.chunks.map((chunk) => chunk.type)
    const steerAt = types.indexOf("data-steer")
    const textAt = (value: string) =>
      run.chunks.findIndex(
        (chunk) =>
          chunk.type === "text-delta" &&
          (chunk as { delta: string }).delta.trim() === value
      )
    expect(steerAt).toBeGreaterThan(textAt("reply 1"))
    expect(steerAt).toBeLessThan(textAt("reply 2"))
    expect(types[steerAt - 1]).toBe("text-end")
    expect(run.sent).toEqual([])

    // Saved as assistant, user, assistant in createdAt order, no data-steer
    const saved = loadMessages(threadId).slice(1)
    expect(saved.map((message) => message.role)).toEqual([
      "assistant",
      "user",
      "assistant",
    ])
    expectSendOrder(saved)
    expect(saved.map((message) => message.parts)).toEqual([
      [{ type: "text", text: "reply 1" }],
      [{ type: "text", text: "check the logs" }],
      [{ type: "text", text: "reply 2" }],
    ])
    expect(saved[1].id).toBe("s1")
    // Read in the run, so no follow-up turn starts
    expect(getActiveRun(threadId)).toBeUndefined()
  })

  it("sends a steer claude can no longer take through settleSteers", async () => {
    // Emit an error event (which closes stdin without settling the run yet),
    // wait for release-all to exit, then answer the follow-up turn normally.
    const file = path.join(dir, "claude")
    const countFile = path.join(dir, "invocations.txt")
    fs.writeFileSync(
      file,
      `#!${process.execPath}
const fs = require("node:fs")
const path = require("node:path")
const dir = ${JSON.stringify(dir)}
const countFile = ${JSON.stringify(countFile)}
const n = fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, "utf8")) + 1 : 1
fs.writeFileSync(countFile, String(n))
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
const rl = require("node:readline").createInterface({ input: process.stdin })
rl.on("line", () => {
  if (n === 1) {
    out({ type: "assistant", message: { content: [{ type: "text", text: "reply 1" }] } })
    out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: "s1" })
  } else {
    out({ type: "assistant", message: { content: [{ type: "text", text: "reply 2" }] } })
    out({ type: "result", subtype: "success", result: "reply 2", session_id: "s1" })
  }
})
rl.on("close", () => {
  if (n === 1) {
    fs.writeFileSync(path.join(dir, "stdin-closed"), "1")
    const check = () => (fs.existsSync(path.join(dir, "release-all")) ? process.exit(0) : setTimeout(check, 10))
    check()
  } else {
    process.exit(0)
  }
})
`,
      { mode: 0o755 }
    )
    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await waitFor(() => fs.existsSync(path.join(dir, "stdin-closed")), "stdin to close")
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(steerRun(threadId, "one more thing", "late")?.held).toBe(true)
    expect(run.sent).toEqual([])
    expect(run.steers).toEqual([{ id: "late", text: "one more thing" }])
    cli.release("all")
    await run.ended

    // Never read in that run: it becomes the next turn's message
    await waitFor(
      () =>
        loadMessages(threadId).some(
          (message) => message.id !== "u1" && message.role === "user"
        ),
      "the follow-up turn"
    )
    await getActiveRun(threadId)?.ended
    expect(steerLog(errors, "late")).toEqual([
      `queued thread=${threadId} run=${run.id} id=late harness=claude`,
      `held thread=${threadId} run=${run.id} id=late reason=stdin-closed`,
      `settled thread=${threadId} run=${run.id} id=late into=next-turn`,
    ])
    errors.mockRestore()
    const saved = loadMessages(threadId)
    expect(saved[1].parts.some((part) => part.type === "data-steer")).toBe(false)
    expect(saved[2]).toMatchObject({
      role: "user",
      parts: [{ type: "text", text: "one more thing" }],
    })
  })

  it("pushes a steer queued before onSteerReady exactly once, as soon as the push is ready", async () => {
    // In auto mode, claude --help is asked first (slowly here), and the
    // steer comes in meanwhile
    const file = path.join(dir, "claude")
    fs.renameSync(file, path.join(dir, "claude-real.js"))
    fs.writeFileSync(
      file,
      `#!${process.execPath}
if (process.argv.includes("--help")) setTimeout(() => process.exit(0), 200)
else require(${JSON.stringify(path.join(dir, "claude-real.js"))})
`,
      { mode: 0o755 }
    )
    current.conn!.db.update(schema.agents).set({ permissionMode: "auto" }).run()
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const run = await startTurn({ threadId, message: userMessage("u1", "build it") })
    // claude isn't spawned yet: there's no push to write it with
    run.hasText = true
    expect(run.pushSteer).toBeUndefined()
    expect(steerRun(threadId, "check the logs", "e1")).toEqual({
      id: "e1",
      text: "check the logs",
      held: false,
    })
    expect(run.steers).toEqual([{ id: "e1", text: "check the logs" }])
    // A retried PATCH before the push is ready gets the same answer
    expect(steerRun(threadId, "check the logs", "e1")?.held).toBe(false)
    await waitFor(() => cli.lines().length >= 2, "the steer in stdin")
    // Written when the push came, not held until the result
    expect(cli.lines()).not.toContain("result 1")
    expect(run.steers).toEqual([])
    expect(run.sent).toEqual([{ id: "e1", text: "check the logs" }])
    cli.release("all")
    await run.ended

    const written = cli.lines().filter((line) => String(line).startsWith("[steer:e1]"))
    expect(written).toHaveLength(1)
    expect(run.chunks.filter((chunk) => chunk.type === "data-steer")).toHaveLength(1)
    expect(steerLog(errors, "e1")).toEqual([
      `queued thread=${threadId} run=${run.id} id=e1 harness=claude`,
      `held thread=${threadId} run=${run.id} id=e1 reason=no-push-yet`,
      `pushed thread=${threadId} run=${run.id} id=e1`,
      "echoed id=e1",
      `read thread=${threadId} run=${run.id} id=e1`,
    ])
    errors.mockRestore()
  })

  it("answers held: true while the run is closing", async () => {
    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await waitFor(() => deltas(run).includes("reply 1"), "the first reply")
    run.closing = true
    expect(steerRun(threadId, "after all", "c1")).toEqual({
      id: "c1",
      text: "after all",
      held: true,
    })
    expect(run.sent).toEqual([])
    expect(run.steers).toEqual([{ id: "c1", text: "after all" }])
  })

  it("never pushes after a stop, and the stop still ends the run", async () => {
    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await waitFor(() => deltas(run).includes("reply 1"), "the first reply")
    runtime.stopRun(threadId)
    steerRun(threadId, "change of plan", "s2")
    expect(run.sent).toEqual([])
    expect(run.steers).toEqual([{ id: "s2", text: "change of plan" }])
    await run.ended
    expect(run.controller.signal.aborted).toBe(true)
  })
})

describe("steering with pictures", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9])
  let names: string[] = []
  // A picture saved the way POST /api/attachments saves it
  const upload = () => {
    const name = `steer-pic-${Date.now()}-${names.length}.png`
    const file = path.join(os.tmpdir(), "uploads", name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, png)
    names.push(file)
    return {
      type: "file" as const,
      mediaType: "image/png",
      url: `/api/media/uploads/${name}`,
    }
  }
  afterEach(() => {
    for (const file of names) fs.rmSync(file, { force: true })
    names = []
  })

  const patch = (body: unknown) =>
    steerRoute(
      new Request(`http://127.0.0.1:6796/api/threads/${threadId}/turn`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ threadId }) }
    )

  it("PATCH takes a picture-only steer with 202 and refuses bad pictures with 400", async () => {
    const hold = gate()
    const model = scriptedModel([
      { parts: reply("ok"), gate: hold.opened },
      { parts: reply("saw it") },
    ])
    const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
    await model.calls[0]
    run.hasText = true
    const image = upload()
    const foreign = { ...image, url: "https://example.com/cat.png" }
    expect((await patch({ text: "", images: [foreign] })).status).toBe(400)
    expect((await patch({ text: "x", images: Array(6).fill(image) })).status).toBe(400)
    expect((await patch({ text: "  " })).status).toBe(400)
    expect((await patch({ text: "", images: [] })).status).toBe(400)
    const response = await patch({ id: "p1", text: "", images: [image] })
    expect(response.status).toBe(202)
    expect(run.steers).toEqual([{ id: "p1", text: "", images: [image] }])
    hold.open()
    await run.ended
    await model.calls[1]
    await getActiveRun(threadId)?.ended
  })

  it("gives an API bot's prepareStep steer the picture as a file part", async () => {
    const hold = gate()
    const model = scriptedModel([
      { parts: toolCall, gate: hold.opened },
      { parts: reply("nice picture") },
    ])
    const run = await startTurn({ threadId, message: userMessage("u1", "build it") })
    await model.calls[0]
    run.hasText = true
    const image = upload()
    steerRun(threadId, "like this", "s1", [image])
    hold.open()
    await run.ended
    const last = model.prompts[1].at(-1)!
    expect(last.role).toBe("user")
    expect(promptText(last)).toContain("like this")
    const filePart = (last.content as { type: string }[]).find(
      (part) => part.type === "file"
    ) as { mediaType: string; data: unknown } | undefined
    expect(filePart?.mediaType).toBe("image/png")
    expect(filePart?.data).toEqual({ type: "data", data: png.toString("base64") })
    const saved = loadMessages(threadId).find((message) => message.id === "s1")!
    expect(saved.role).toBe("user")
    expect(saved.parts).toEqual([{ type: "text", text: "like this" }, image])
  })

  it("saves a picture-only message as a user message with its file part", async () => {
    const hold = gate()
    const model = scriptedModel([
      { parts: toolCall, gate: hold.opened },
      { parts: reply("nice picture") },
    ])
    const run = await startTurn({ threadId, message: userMessage("u1", "build it") })
    await model.calls[0]
    run.hasText = true
    const image = upload()
    steerRun(threadId, "", "s1", [image])
    hold.open()
    await run.ended
    const saved = loadMessages(threadId).slice(1)
    expect(saved.map((message) => message.role)).toEqual([
      "assistant",
      "user",
      "assistant",
    ])
    expect(saved[1].id).toBe("s1")
    expect(saved[1].parts).toEqual([image])
    expect(image.url).toMatch(/^\/api\/media\/uploads\//)
  })

  it("replays a saved steer's picture as a file part on the user message", () => {
    const image = {
      type: "file" as const,
      mediaType: "image/png",
      url: "/api/media/uploads/abc.png",
    }
    const saved: XirynMessage = {
      id: "r",
      role: "assistant",
      parts: [
        text("before"),
        {
          type: "data-steer",
          id: "s",
          data: { id: "s", text: "", images: [image] },
        } as Part,
        text("after"),
      ],
    }
    const split = splitSteers([saved])
    expect(split.map((message) => message.role)).toEqual([
      "assistant",
      "user",
      "assistant",
    ])
    expect(split[1].parts[0]).toMatchObject({ type: "text" })
    expect(split[1].parts[1]).toEqual(image)
  })
})

describe.skipIf(process.platform === "win32")(
  "steering harness bots with pictures",
  () => {
    let dir: string
    const pathBefore = process.env.PATH
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5])
    let uploaded: string
    let image: { type: "file"; mediaType: string; url: string }
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "steer-pic-bot-"))
      process.env.PATH = `${dir}${path.delimiter}${pathBefore ?? ""}`
      clearHarnessBinaryCache()
      const name = `steer-bot-${Date.now()}.png`
      uploaded = path.join(os.tmpdir(), "uploads", name)
      fs.mkdirSync(path.dirname(uploaded), { recursive: true })
      fs.writeFileSync(uploaded, png)
      image = { type: "file", mediaType: "image/png", url: `/api/media/uploads/${name}` }
    })
    afterEach(async () => {
      fs.writeFileSync(path.join(dir, "release-all"), "")
      for (let i = 0; i < 50 && getActiveRun(threadId); i++) {
        await getActiveRun(threadId)?.ended
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      process.env.PATH = pathBefore
      clearHarnessBinaryCache()
      fs.rmSync(dir, { recursive: true, force: true })
      fs.rmSync(uploaded, { force: true })
    })

    const useHarness = (model: string) =>
      current
        .conn!.db.update(schema.agents)
        .set({ model, permissionMode: "default" })
        .run()

    it("writes a Claude Code steer's picture as a base64 image block and reads it on its echo", async () => {
      useHarness("harness:claude")
      const cli = echoingClaude(dir)
      const run = await startTurn({ threadId, message: userMessage("u1", "build it") })
      await waitFor(
        () =>
          run.chunks.some((chunk) =>
            String((chunk as { delta?: unknown }).delta).includes("reply 1")
          ),
        "the first reply"
      )
      steerRun(threadId, "like this", "s1", [image])
      await waitFor(() => cli.lines().length >= 2, "the steer in stdin")
      const blocks = cli.lines()[1] as { type: string; text?: string; source?: unknown }[]
      expect(blocks[0]).toMatchObject({ type: "text" })
      expect(blocks[0].text).toContain("like this")
      expect(blocks[1]).toEqual({
        type: "image",
        source: { type: "base64", media_type: "image/png", data: png.toString("base64") },
      })
      expect(run.chunks.some((chunk) => chunk.type === "data-steer")).toBe(false)
      cli.release("all")
      await run.ended
      expect(run.sent).toEqual([])
      const saved = loadMessages(threadId).slice(1)
      expect(saved.map((message) => message.parts)).toEqual([
        [{ type: "text", text: "reply 1" }],
        [{ type: "text", text: "like this" }, image],
        [{ type: "text", text: "reply 2" }],
      ])
      // Later turns see the picture where the bot read it
      expect(saved[1]).toMatchObject({ id: "s1", role: "user" })
    })

    it("starts agy's next turn from leftover steering with Attached image: in its args", async () => {
      useHarness("harness:agy")
      const log = path.join(dir, "args.log")
      // Logs its args; the first call waits for release-all, so the test can steer
      fs.writeFileSync(
        path.join(dir, "agy"),
        `#!${process.execPath}
const fs = require("node:fs")
const path = require("node:path")
const dir = ${JSON.stringify(dir)}
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n")
const first = fs.readFileSync(${JSON.stringify(log)}, "utf8").trim().split("\\n").length === 1
const done = () => {
  process.stdout.write(JSON.stringify({ type: "message", role: "assistant", content: "ok", delta: true }) + "\\n")
  process.exit(0)
}
const check = () => (!first || fs.existsSync(path.join(dir, "release-all")) ? done() : setTimeout(check, 10))
check()
`,
        { mode: 0o755 }
      )
      const calls = () =>
        (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as string[])
      const run = await startTurn({ threadId, message: userMessage("u1", "hi") })
      await waitFor(() => calls().length === 1, "agy to start")
      run.hasText = true
      // agy can't take it mid-answer: held until this answer ends
      expect(steerRun(threadId, "see this", "s1", [image])?.held).toBe(true)
      expect(run.steers).toEqual([{ id: "s1", text: "see this", images: [image] }])
      fs.writeFileSync(path.join(dir, "release-all"), "")
      await run.ended
      await waitFor(() => calls().length === 2, "the follow-up turn")
      await getActiveRun(threadId)?.ended
      const args = calls()[1].join("\n")
      expect(args).toContain("see this")
      expect(args).toMatch(/Attached image: .*steer-bot-.*\.png/)
      const leftover = loadMessages(threadId).find(
        (message) => message.role === "user" && message.id !== "u1"
      )
      expect(leftover?.parts).toEqual([{ type: "text", text: "see this" }, image])
    })
  }
)

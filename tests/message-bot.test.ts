import os from "node:os"
import path from "node:path"

import type { LanguageModelUsage } from "ai"
import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import type { MessageBotResult } from "@/lib/agent/tools"
import { callCost, findPrice } from "@/lib/providers/pricing"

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

// No provider is ever reached: a bot's model is its own spec or nothing
vi.mock("@/lib/providers/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/providers/registry")>()),
  resolveModelSpec: (model?: string | null) => model ?? null,
  createModel: () => ({}),
}))

const { createMessenger, createUsageMeter, MESSAGE_LIMIT } =
  await import("@/lib/agent/message-bot")
type GenerateReply = import("@/lib/agent/message-bot").GenerateReply

const SENDER_SPEC = "google/gemini-2.5-pro"
const RECIPIENT_SPEC = "google/gemini-2.5-flash"

function addBot(name: string, model: string | null = RECIPIENT_SPEC) {
  const { db } = (current.conn ??= openTestDb())
  return db
    .insert(schema.agents)
    .values({ name, role: "Helper", model })
    .returning()
    .get()
}

const usage = (input: number, output: number) =>
  ({
    inputTokens: input,
    outputTokens: output,
    inputTokenDetails: { cacheReadTokens: 0 },
    outputTokenDetails: { reasoningTokens: 0 },
  }) as LanguageModelUsage

const echo: GenerateReply = async ({ prompt }) => `got: ${prompt}`

beforeEach(() => {
  current.conn?.sqlite.close()
  current.conn = openTestDb()
})

describe("message_bot name resolution", () => {
  it("resolves the recipient case-insensitively and trimmed", async () => {
    const ada = addBot("Ada")
    const bob = addBot("Bob")
    const generate = vi.fn(echo)
    const messenger = createMessenger({ addUsage: () => {}, generate })

    const result = await messenger.send(ada, "  bOB ", "What's the plan?")

    expect(result).toEqual<MessageBotResult>({
      agentId: bob.id,
      name: "Bob",
      from: ada.id,
      fromName: "Ada",
      message: "What's the plan?",
      reply: "got: What's the plan?",
    })
    const call = generate.mock.calls[0][0]
    expect(call.spec).toBe(RECIPIENT_SPEC)
    // The recipient answers as itself, with message_bot as its only tool
    expect(call.instructions).toContain("You are Bob")
    expect(Object.keys(call.tools)).toEqual(["message_bot"])
  })

  it("rejects a message to yourself without a model call", async () => {
    const ada = addBot("Ada")
    const generate = vi.fn(echo)
    const messenger = createMessenger({ addUsage: () => {}, generate })

    await expect(messenger.send(ada, "ada", "hi")).rejects.toThrow(
      "You can't message yourself."
    )
    expect(generate).not.toHaveBeenCalled()
  })

  it("rejects unknown and ambiguous names", async () => {
    const ada = addBot("Ada")
    addBot("Twin")
    addBot("twin")
    const generate = vi.fn(echo)
    const messenger = createMessenger({ addUsage: () => {}, generate })

    await expect(messenger.send(ada, "Nobody", "hi")).rejects.toThrow(
      "No bot is called Nobody."
    )
    await expect(messenger.send(ada, "TWIN", "hi")).rejects.toThrow(/ambiguous/)
    expect(generate).not.toHaveBeenCalled()
  })

  it("refuses recipients on a CLI harness or with no model", async () => {
    const ada = addBot("Ada")
    addBot("Cli", "harness:claude")
    addBot("Blank", null)
    const generate = vi.fn(echo)
    const messenger = createMessenger({ addUsage: () => {}, generate })

    await expect(messenger.send(ada, "Cli", "hi")).rejects.toThrow(
      "Cli can't take messages right now."
    )
    await expect(messenger.send(ada, "Blank", "hi")).rejects.toThrow(
      "Blank can't take messages right now."
    )
    expect(generate).not.toHaveBeenCalled()
  })
})

describe("message_bot limit", () => {
  it("allows 5 messages per turn, nested ones included, and fails the 6th", async () => {
    const ada = addBot("Ada")
    addBot("Bob")
    // Bob messages Ada back before answering: each round trip is two messages
    const generate = vi.fn<GenerateReply>(async ({ prompt, tools }) => {
      if (prompt.startsWith("ping")) {
        const tool = tools.message_bot as ReturnType<
          typeof import("@/lib/agent/tools").createMessageBotTool
        >["message_bot"]
        const back = (await tool.execute!(
          { to: "Ada", message: `pong ${prompt}` },
          { toolCallId: "nested", messages: [], context: {} }
        )) as MessageBotResult
        return `relayed ${back.reply}`
      }
      return `ok ${prompt}`
    })
    const messenger = createMessenger({ addUsage: () => {}, generate })

    await messenger.send(ada, "Bob", "ping 1")
    await messenger.send(ada, "Bob", "ping 2")
    await messenger.send(ada, "Bob", "plain")
    expect(messenger.sent()).toBe(MESSAGE_LIMIT)
    expect(generate).toHaveBeenCalledTimes(5)

    await expect(messenger.send(ada, "Bob", "one more")).rejects.toThrow(
      "Message limit reached (5 per turn)."
    )
    expect(generate).toHaveBeenCalledTimes(5)
  })
})

describe("message_bot usage", () => {
  const priced = (spec: string, input: number, output: number) =>
    callCost(findPrice(spec), { input, output, cached: 0 })!

  it("prices the recipient's calls at its own model and adds them to the turn", async () => {
    const ada = addBot("Ada", SENDER_SPEC)
    addBot("Bob", RECIPIENT_SPEC)
    const meter = createUsageMeter()
    meter.add(usage(1_000, 100), SENDER_SPEC)
    const messenger = createMessenger({
      addUsage: meter.add,
      generate: async ({ onUsage }) => {
        onUsage(usage(2_000, 300))
        return "done"
      },
    })

    await messenger.send(ada, "Bob", "hi")

    expect(meter.input).toBe(3_000)
    expect(meter.output).toBe(400)
    const expected = priced(SENDER_SPEC, 1_000, 100) + priced(RECIPIENT_SPEC, 2_000, 300)
    expect(meter.cost).toBeCloseTo(expected, 12)
    // Not the sender's rate for the recipient's tokens
    expect(meter.cost).not.toBeCloseTo(priced(SENDER_SPEC, 3_000, 400), 12)
  })

  it("makes the turn cost null when the recipient's price is unknown", async () => {
    const ada = addBot("Ada", SENDER_SPEC)
    addBot("Mystery", "openai/not-a-priced-model")
    const meter = createUsageMeter()
    meter.add(usage(1_000, 100), SENDER_SPEC)
    const messenger = createMessenger({
      addUsage: meter.add,
      generate: async ({ onUsage }) => {
        onUsage(usage(10, 10))
        return "done"
      },
    })

    await messenger.send(ada, "Mystery", "hi")

    expect(meter.cost).toBeNull()
  })
})

describe("message_bot failures", () => {
  it("cancels a pending recipient call when the turn is stopped", async () => {
    const ada = addBot("Ada")
    addBot("Bob")
    const controller = new AbortController()
    let started = () => {}
    const waiting = new Promise<void>((resolve) => (started = resolve))
    const messenger = createMessenger({
      addUsage: () => {},
      abortSignal: controller.signal,
      generate: ({ abortSignal }) =>
        new Promise((_, reject) => {
          started()
          abortSignal?.addEventListener("abort", () => reject(abortSignal.reason))
        }),
    })

    const pending = messenger.send(ada, "Bob", "slow question")
    await waiting
    controller.abort(new Error("The turn was stopped."))

    await expect(pending).rejects.toThrow("The turn was stopped.")
  })

  it("does not call the model once the turn is already stopped", async () => {
    const ada = addBot("Ada")
    addBot("Bob")
    const controller = new AbortController()
    controller.abort()
    const generate = vi.fn(echo)
    const messenger = createMessenger({
      addUsage: () => {},
      abortSignal: controller.signal,
      generate,
    })

    await expect(messenger.send(ada, "Bob", "hi")).rejects.toThrow()
    expect(generate).not.toHaveBeenCalled()
  })

  it("returns a provider error as the described tool error", async () => {
    const ada = addBot("Ada")
    addBot("Bob")
    const messenger = createMessenger({
      addUsage: () => {},
      describeError: (error, spec) => `${spec}: ${(error as Error).message}`,
      generate: async () => {
        throw new Error("rate limited")
      },
    })

    await expect(messenger.send(ada, "Bob", "hi")).rejects.toThrow(
      `${RECIPIENT_SPEC}: rate limited`
    )
  })
})

describe("message_bot on Telegram", () => {
  it("sends one exchange as a labelled notice to the bot API", async () => {
    const http = await import("node:http")
    const { setSetting } = await import("@/lib/config")
    const { callTelegram } = await import("@/lib/telegram/api")
    const { markdownToTelegramHtml } = await import("@/lib/telegram/format")
    const { messageBotNotice } = await import("@/lib/telegram/bridge")

    // A local stand-in for the bot API: no real token leaves the machine
    const received: { url: string; body: { text: string } }[] = []
    const server = http.createServer((req, res) => {
      let raw = ""
      req.on("data", (chunk) => (raw += chunk))
      req.on("end", () => {
        received.push({ url: req.url ?? "", body: JSON.parse(raw) })
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify({ ok: true, result: { message_id: 1 } }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const { port } = server.address() as { port: number }
    setSetting("telegram.apiUrl", `http://127.0.0.1:${port}`)

    const notice = messageBotNotice({
      fromName: "Ada",
      name: "Bob",
      message: "What's on the roadmap?",
      reply: `Shipping ${"x".repeat(1_200)}`,
    })
    await callTelegram("test-token", "sendMessage", {
      chat_id: 1,
      text: markdownToTelegramHtml(notice),
      parse_mode: "HTML",
    })
    server.close()

    expect(
      notice.startsWith("💬 **Ada** asked **Bob**: What's on the roadmap?\n\n")
    ).toBe(true)
    // The reply is cut to about 1,000 characters
    expect(notice.length).toBeLessThan(1_100)
    expect(received).toHaveLength(1)
    expect(received[0].url).toBe("/bottest-token/sendMessage")
    expect(received[0].body.text).toContain("💬 <b>Ada</b> asked <b>Bob</b>")
  })
})

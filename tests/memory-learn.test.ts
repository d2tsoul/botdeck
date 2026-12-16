import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import type { LanguageModel } from "ai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import {
  buildLearnPrompt,
  learnFromTurn,
  looksSecret,
  MAX_LEARN_INPUT_CHARS,
  MAX_LEARN_ITEMS_PER_TURN,
  MAX_LEARN_OUTPUT_TOKENS,
  MEMORY_EXTRACT_MARKER,
  normalizeMemory,
  parseLearnResponse,
} from "@/lib/agent/learn"
import type { MemorySavedData } from "@/lib/agent/tools"
import type { XirynEvent } from "@/lib/events"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const fakeModel = { specificationVersion: "v3" } as unknown as LanguageModel

function seedConversation(db: ReturnType<typeof openTestDb>["db"]) {
  const agent = db
    .insert(schema.agents)
    .values({ name: "Learner", role: "Assistant" })
    .returning()
    .get()
  const thread = db.insert(schema.threads).values({ agentId: agent.id }).returning().get()
  const msg1 = db
    .insert(schema.messages)
    .values({
      id: "msg-user-1",
      threadId: thread.id,
      role: "user",
      parts: [{ type: "text", text: "I prefer answers in Russian" }],
    })
    .returning()
    .get()
  const msg2 = db
    .insert(schema.messages)
    .values({
      id: "msg-user-2",
      threadId: thread.id,
      role: "user",
      parts: [{ type: "text", text: "Actually I prefer answers in French" }],
    })
    .returning()
    .get()
  return { agent, thread, msg1, msg2 }
}

describe("looksSecret", () => {
  it.each([
    ["OpenAI key", "My key is sk-proj-abc1234567890xyz"],
    ["GitHub classic token", "Use ghp_abcdefghijklmnopqrstuvwxyz123456"],
    ["GitHub fine-grained token", "Token github_pat_11ABCDEF0123456789_xyz"],
    ["AWS access key", "AWS key AKIAIOSFODNN7EXAMPLE"],
    ["Slack bot token", "Slack xoxb-123456789012-abcdef"],
    ["Slack user token", "Slack xoxp-123456789012-abcdef"],
    ["Bearer token", "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig"],
    ["32-char hex secret", "secret=0123456789abcdef0123456789abcdef"],
    ["32-char base64 secret", "token dGhpcyBpcyBhIHNlY3JldCBiYXNlNjQgdG9rZW4="],
    ["Luhn-valid Visa card", "Charge 4532 0151 1283 0366 please"],
    ["Luhn-valid Amex card", "Card 378282246310005"],
    ["password assignment", "my password is supersecret"],
    ["password colon", "password: hunter2"],
    ["passcode value", "door passcode 849201"],
    ["pin value", "my pin=4321"],
  ])("flags %s", (_label, text) => {
    expect(looksSecret(text)).toBe(true)
  })

  it.each([
    ["ordinary preference", "I prefer answers in Russian"],
    [
      "project description",
      "Working on a Next.js app in /users/osika/projects/botdeck/src",
    ],
    ["password mention without value", "I use a password manager for logins"],
    ["non-Luhn 16 digits", "Order number 4532 0151 1283 0367"],
  ])("allows %s", (_label, text) => {
    expect(looksSecret(text)).toBe(false)
  })
})

describe("normalizeMemory & prompt helpers", () => {
  it("normalizes case, punctuation and whitespace including Unicode", () => {
    expect(normalizeMemory("  I prefer answers in Russian!  ")).toBe(
      "i prefer answers in russian"
    )
    expect(normalizeMemory("I prefer, answers   in Russian.")).toBe(
      "i prefer answers in russian"
    )
    expect(normalizeMemory("Предпочитаю ответы на русском!")).toBe(
      "предпочитаю ответы на русском"
    )
  })

  it("clips user and reply inputs to 4,000 chars and starts with XIRYN_MEMORY_EXTRACT", () => {
    const prompt = buildLearnPrompt({
      userText: "u".repeat(5_000),
      replyText: "r".repeat(5_000),
      existing: [{ id: "mem-1", content: "Existing fact" }],
    })
    expect(prompt.startsWith(MEMORY_EXTRACT_MARKER)).toBe(true)
    expect(prompt).toContain("- [mem-1] Existing fact")
    expect(prompt).toContain("u".repeat(MAX_LEARN_INPUT_CHARS))
    expect(prompt).not.toContain("u".repeat(MAX_LEARN_INPUT_CHARS + 1))
    expect(prompt).toContain("r".repeat(MAX_LEARN_INPUT_CHARS))
    expect(prompt).not.toContain("r".repeat(MAX_LEARN_INPUT_CHARS + 1))
  })

  it("parses fenced JSON and caps at 3 items", () => {
    const raw = [
      "```json",
      JSON.stringify({
        items: [
          { content: "One" },
          { content: "Two" },
          { content: "Three" },
          { content: "Four" },
        ],
      }),
      "```",
    ].join("\n")
    expect(parseLearnResponse(raw)).toHaveLength(MAX_LEARN_ITEMS_PER_TURN)
  })
})

describe("learnFromTurn", () => {
  let conn: ReturnType<typeof openTestDb>

  beforeEach(() => {
    conn = openTestDb()
  })

  afterEach(() => {
    conn.sqlite.close()
    vi.restoreAllMocks()
  })

  it("saves a bot-scope memory with sourceMessageId, calls onMemorySaved, and emits memory-saved", async () => {
    const { agent, thread, msg1 } = seedConversation(conn.db)
    const generate = vi.fn(async () => ({
      text: JSON.stringify({ items: [{ content: "Prefers answers in Russian" }] }),
    }))
    const savedCallbacks: MemorySavedData[] = []
    const events: XirynEvent[] = []

    const saved = await learnFromTurn({
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: msg1.id,
      userText: "I prefer answers in Russian",
      replyText: "Sure, I will reply in Russian from now on.",
      modelSpec: "openai/gpt-test",
      via: "web",
      turnStatus: "completed",
      database: conn.db,
      generate: generate as never,
      resolveModel: () => fakeModel,
      onMemorySaved: (entry) => savedCallbacks.push(entry),
      emitEvent: (event) => events.push(event),
    })

    expect(generate).toHaveBeenCalledTimes(1)
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ maxOutputTokens: MAX_LEARN_OUTPUT_TOKENS })
    )
    expect(saved).toHaveLength(1)
    expect(saved[0].content).toBe("Prefers answers in Russian")

    const rows = conn.db
      .select()
      .from(schema.memories)
      .where(eq(schema.memories.agentId, agent.id))
      .all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: saved[0].memoryId,
      agentId: agent.id,
      scope: "bot",
      origin: "bot",
      content: "Prefers answers in Russian",
      sourceMessageId: msg1.id,
    })

    expect(savedCallbacks).toEqual(saved)
    expect(events).toEqual([
      {
        type: "memory-saved",
        threadId: thread.id,
        agentId: agent.id,
        memoryId: rows[0].id,
        via: "web",
      },
    ])
  })

  it("skips duplicate memories when normalized text matches an existing row", async () => {
    const { agent, thread, msg1, msg2 } = seedConversation(conn.db)
    const generate = vi.fn(async () => ({
      text: JSON.stringify({ items: [{ content: "Prefers answers in Russian!" }] }),
    }))
    const events: XirynEvent[] = []

    const first = await learnFromTurn({
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: msg1.id,
      userText: "I prefer answers in Russian",
      replyText: "Noted.",
      modelSpec: "openai/gpt-test",
      via: "web",
      turnStatus: "completed",
      database: conn.db,
      generate: generate as never,
      resolveModel: () => fakeModel,
      emitEvent: (event) => events.push(event),
    })
    expect(first).toHaveLength(1)

    const second = await learnFromTurn({
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: msg2.id,
      userText: "I prefer answers in Russian",
      replyText: "Already noted.",
      modelSpec: "openai/gpt-test",
      via: "web",
      turnStatus: "completed",
      database: conn.db,
      generate: vi.fn(async () => ({
        text: JSON.stringify({ items: [{ content: "prefers answers in russian." }] }),
      })) as never,
      resolveModel: () => fakeModel,
      emitEvent: (event) => events.push(event),
    })

    expect(second).toEqual([])
    expect(events).toHaveLength(1)
    const rows = conn.db
      .select()
      .from(schema.memories)
      .where(eq(schema.memories.agentId, agent.id))
      .all()
    expect(rows).toHaveLength(1)
  })

  it("updates an existing bot memory in place when replaces matches the same bot's memory", async () => {
    const { agent, thread, msg1, msg2 } = seedConversation(conn.db)
    const existing = conn.db
      .insert(schema.memories)
      .values({
        agentId: agent.id,
        scope: "bot",
        origin: "bot",
        content: "Prefers answers in Russian",
        sourceMessageId: msg1.id,
      })
      .returning()
      .get()

    const savedCallbacks: MemorySavedData[] = []
    const saved = await learnFromTurn({
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: msg2.id,
      userText: "Actually I prefer answers in French",
      replyText: "Got it, French from now on.",
      modelSpec: "openai/gpt-test",
      via: "web",
      turnStatus: "completed",
      database: conn.db,
      generate: vi.fn(async () => ({
        text: JSON.stringify({
          items: [{ content: "Prefers answers in French", replaces: existing.id }],
        }),
      })) as never,
      resolveModel: () => fakeModel,
      onMemorySaved: (entry) => savedCallbacks.push(entry),
      emitEvent: () => {},
    })

    expect(saved).toEqual([
      { memoryId: existing.id, content: "Prefers answers in French" },
    ])
    expect(savedCallbacks).toEqual(saved)

    const rows = conn.db
      .select()
      .from(schema.memories)
      .where(eq(schema.memories.agentId, agent.id))
      .all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: existing.id,
      content: "Prefers answers in French",
      sourceMessageId: msg2.id,
    })
  })

  it.each([
    ["API key", "Use my key sk-live-secret1234567890"],
    ["password", "My staging password is correct-horse-battery"],
    ["card number", "My Visa is 4532-0151-1283-0366"],
  ])(
    "saves nothing and does not call the model when user message has %s",
    async (_label, userText) => {
      const { agent, thread, msg1 } = seedConversation(conn.db)
      const generate = vi.fn()

      const saved = await learnFromTurn({
        threadId: thread.id,
        agentId: agent.id,
        sourceMessageId: msg1.id,
        userText,
        replyText: "I will not store that.",
        modelSpec: "openai/gpt-test",
        via: "web",
        turnStatus: "completed",
        database: conn.db,
        generate: generate as never,
        resolveModel: () => fakeModel,
        emitEvent: () => {},
      })

      expect(saved).toEqual([])
      expect(generate).not.toHaveBeenCalled()
      expect(conn.db.select().from(schema.memories).all()).toEqual([])
    }
  )

  it("filters out candidates that look like secrets before writing", async () => {
    const { agent, thread, msg1 } = seedConversation(conn.db)
    const saved = await learnFromTurn({
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: msg1.id,
      userText: "Store my workspace details",
      replyText: "Done.",
      modelSpec: "openai/gpt-test",
      via: "web",
      turnStatus: "completed",
      database: conn.db,
      generate: vi.fn(async () => ({
        text: JSON.stringify({
          items: [
            { content: "GitHub token is ghp_1234567890abcdef1234" },
            { content: "Works in CET timezone" },
          ],
        }),
      })) as never,
      resolveModel: () => fakeModel,
      emitEvent: () => {},
    })

    expect(saved.map((item) => item.content)).toEqual(["Works in CET timezone"])
  })

  it("saves nothing and logs on malformed JSON output", async () => {
    const { agent, thread, msg1 } = seedConversation(conn.db)
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const saved = await learnFromTurn({
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: msg1.id,
      userText: "I prefer answers in Russian",
      replyText: "Sure.",
      modelSpec: "openai/gpt-test",
      via: "web",
      turnStatus: "completed",
      database: conn.db,
      generate: vi.fn(async () => ({ text: "not valid json {" })) as never,
      resolveModel: () => fakeModel,
      emitEvent: () => {},
    })

    expect(saved).toEqual([])
    expect(conn.db.select().from(schema.memories).all()).toEqual([])
    expect(errorSpy).toHaveBeenCalledWith(
      `[xiryn] memory learning failed in thread ${thread.id}:`,
      expect.any(Error)
    )
  })

  it("catches and logs a thrown model error without rejecting", async () => {
    const { agent, thread, msg1 } = seedConversation(conn.db)
    const boom = new Error("provider 500")
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const saved = await learnFromTurn({
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: msg1.id,
      userText: "I prefer answers in Russian",
      replyText: "Sure.",
      modelSpec: "openai/gpt-test",
      via: "web",
      turnStatus: "completed",
      database: conn.db,
      generate: vi.fn(async () => {
        throw boom
      }) as never,
      resolveModel: () => fakeModel,
      emitEvent: () => {},
    })

    expect(saved).toEqual([])
    expect(errorSpy).toHaveBeenCalledWith(
      `[xiryn] memory learning failed in thread ${thread.id}:`,
      boom
    )
  })

  it.each([
    [
      "stopped",
      { turnStatus: "stopped" as const, batchReplaced: false, replyText: "Hi" },
    ],
    ["failed", { turnStatus: "failed" as const, batchReplaced: false, replyText: "Hi" }],
    [
      "batch-replaced",
      { turnStatus: "completed" as const, batchReplaced: true, replyText: "Hi" },
    ],
    [
      "empty reply",
      { turnStatus: "completed" as const, batchReplaced: false, replyText: "   " },
    ],
  ])("skips %s turns without calling the model", async (_label, overrides) => {
    const { agent, thread, msg1 } = seedConversation(conn.db)
    const generate = vi.fn()

    const saved = await learnFromTurn({
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: msg1.id,
      userText: "I prefer answers in Russian",
      replyText: overrides.replyText,
      modelSpec: "openai/gpt-test",
      via: "web",
      turnStatus: overrides.turnStatus,
      batchReplaced: overrides.batchReplaced,
      database: conn.db,
      generate: generate as never,
      resolveModel: () => fakeModel,
      emitEvent: () => {},
    })

    expect(saved).toEqual([])
    expect(generate).not.toHaveBeenCalled()
  })

  it("excludes memory-saved from desktop notifications in lib/events.ts and notifier.tsx", () => {
    const eventsSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../lib/events.ts"),
      "utf8"
    )
    const notifierSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../components/workspace/notifier.tsx"),
      "utf8"
    )
    expect(eventsSrc).toContain('type: "memory-saved"')
    expect(eventsSrc).toContain('event.type !== "memory-saved"')
    expect(notifierSrc).toContain('event.type === "memory-saved"')
  })
})

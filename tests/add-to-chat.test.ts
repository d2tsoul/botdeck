import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import {
  frameQuote,
  MAX_QUOTE_LENGTH,
  normalizeQuote,
  quoteOf,
  SHORT_QUOTE_LENGTH,
  shortenQuote,
} from "@/lib/quote"
import type { XirynMessage } from "@/lib/agent/tools"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return db
}

const current = vi.hoisted(() => ({ db: null as null | ReturnType<typeof openTestDb> }))

vi.mock("@/db", () => ({
  get db() {
    current.db ??= openTestDb()
    return current.db
  },
  DATA_DIR: "",
  DB_PATH: ":memory:",
}))

const { frameQuotes } = await import("@/lib/agent/runtime")
const { UserMessage } = await import("@/components/thread/transcript")
const { POST } = await import("@/app/api/threads/[threadId]/turn/route")

describe("lib/quote helpers", () => {
  it("normalizeQuote collapses whitespace, caps at 500 chars with ellipsis, and returns null for empty input", () => {
    expect(normalizeQuote("")).toBeNull()
    expect(normalizeQuote("   \n\t  ")).toBeNull()
    expect(normalizeQuote("  hello\n\tworld   again  ")).toBe("hello world again")

    const exact = "a".repeat(MAX_QUOTE_LENGTH)
    expect(normalizeQuote(exact)).toBe(exact)

    const over = "a".repeat(MAX_QUOTE_LENGTH + 40)
    const normalized = normalizeQuote(over)
    expect(normalized).not.toBeNull()
    expect(normalized!.length).toBe(MAX_QUOTE_LENGTH)
    expect(normalized!.endsWith("…")).toBe(true)
  })

  it("shortenQuote caps at 80 chars with ellipsis and leaves short quotes unchanged", () => {
    expect(shortenQuote("short passage")).toBe("short passage")

    const exact = "b".repeat(SHORT_QUOTE_LENGTH)
    expect(shortenQuote(exact)).toBe(exact)

    const long = "b".repeat(SHORT_QUOTE_LENGTH + 25)
    const shortened = shortenQuote(long)
    expect(shortened.length).toBe(SHORT_QUOTE_LENGTH)
    expect(shortened.endsWith("…")).toBe(true)
  })

  it("frameQuote formats the exact prompt prefix and text", () => {
    expect(frameQuote("What does this mean?", "the latency budget is 50ms")).toBe(
      'About this part of your reply: "the latency budget is 50ms"\n\nWhat does this mean?'
    )
    expect(frameQuote("", "only a quote")).toBe(
      'About this part of your reply: "only a quote"'
    )
  })

  it("quoteOf extracts a normalized quote or returns null", () => {
    expect(quoteOf({ metadata: { quote: "  line 1\nline 2  " } })).toBe("line 1 line 2")
    expect(quoteOf({ metadata: { quote: "   " } })).toBeNull()
    expect(quoteOf({ metadata: {} })).toBeNull()
    expect(quoteOf({})).toBeNull()
  })
})

describe("frameQuotes", () => {
  it("frames only user messages that have metadata.quote and leaves others unchanged", () => {
    const userQuoted: XirynMessage = {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Can you expand on this?" }],
      metadata: { quote: "use exponential backoff" },
    }
    const userPlain: XirynMessage = {
      id: "u2",
      role: "user",
      parts: [{ type: "text", text: "Thanks!" }],
    }
    const assistantQuoted: XirynMessage = {
      id: "a1",
      role: "assistant",
      parts: [{ type: "text", text: "Sure thing." }],
      metadata: { quote: "should be ignored on assistant" },
    }
    const userImageOnlyQuoted: XirynMessage = {
      id: "u3",
      role: "user",
      parts: [
        {
          type: "file",
          url: "/api/media/uploads/pic.png",
          mediaType: "image/png",
        },
      ],
      metadata: { quote: "see the chart" },
    }

    const framed = frameQuotes([
      userQuoted,
      userPlain,
      assistantQuoted,
      userImageOnlyQuoted,
    ])

    expect(framed[0].parts).toEqual([
      {
        type: "text",
        text: 'About this part of your reply: "use exponential backoff"\n\nCan you expand on this?',
      },
    ])
    // Original message object is not mutated
    expect(userQuoted.parts[0]).toEqual({
      type: "text",
      text: "Can you expand on this?",
    })
    // Unquoted user message and assistant message are untouched
    expect(framed[1]).toBe(userPlain)
    expect(framed[2]).toBe(assistantQuoted)
    // Image-only quoted user message gets a leading text part with the quote
    expect(framed[3].parts[0]).toEqual({
      type: "text",
      text: 'About this part of your reply: "see the chart"',
    })
    expect(framed[3].parts[1]).toEqual(userImageOnlyQuoted.parts[0])
  })
})

describe("UserMessage quote rendering", () => {
  it("renders user-message-quote above the text when metadata.quote is set, and omits it otherwise", () => {
    const withQuote = renderToStaticMarkup(
      React.createElement(UserMessage, {
        message: {
          id: "u1",
          role: "user",
          parts: [{ type: "text", text: "Why does it retry three times?" }],
          metadata: { quote: "retries up to three times with jitter" },
        } as XirynMessage,
      })
    )

    expect(withQuote).toContain('data-testid="user-message-quote"')
    expect(withQuote).toContain('title="retries up to three times with jitter"')
    expect(withQuote.indexOf('data-testid="user-message-quote"')).toBeLessThan(
      withQuote.indexOf("Why does it retry three times?")
    )

    const withoutQuote = renderToStaticMarkup(
      React.createElement(UserMessage, {
        message: {
          id: "u2",
          role: "user",
          parts: [{ type: "text", text: "Plain message" }],
        } as XirynMessage,
      })
    )

    expect(withoutQuote).not.toContain("user-message-quote")
    expect(withoutQuote).toContain("Plain message")
  })
})

describe("POST /api/threads/[threadId]/turn quote validation", () => {
  let threadId: string

  beforeEach(() => {
    current.db = openTestDb()
    const agent = current.db
      .insert(schema.agents)
      .values({ name: "Scout", role: "Triage" })
      .returning()
      .get()
    threadId = current.db
      .insert(schema.threads)
      .values({ agentId: agent.id })
      .returning()
      .get().id
    vi.stubEnv("GHOST_SIMULATE_MISSING_HARNESSES", "claude")
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("accepts metadata.quote up to 500 chars and rejects quotes over 500 chars", async () => {
    const okRes = await POST(
      new Request(`http://localhost/api/threads/${threadId}/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            id: "m-quote-ok",
            role: "user",
            parts: [{ type: "text", text: "explain this" }],
            metadata: { quote: "a".repeat(MAX_QUOTE_LENGTH) },
          },
          model: "harness:claude/claude-opus-5-5",
        }),
      }),
      { params: Promise.resolve({ threadId }) }
    )
    // Passes zod validation and reaches the simulated missing CLI check (428, not 400)
    expect(okRes.status).toBe(428)

    const tooLongRes = await POST(
      new Request(`http://localhost/api/threads/${threadId}/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            id: "m-quote-long",
            role: "user",
            parts: [{ type: "text", text: "explain this" }],
            metadata: { quote: "a".repeat(MAX_QUOTE_LENGTH + 1) },
          },
          model: "harness:claude/claude-opus-5-5",
        }),
      }),
      { params: Promise.resolve({ threadId }) }
    )
    expect(tooLongRes.status).toBe(400)
  })
})

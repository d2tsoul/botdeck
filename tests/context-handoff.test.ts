import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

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

const {
  HANDOFF_HEADER,
  HANDOFF_MAX_CHARS,
  buildHandoffPacket,
  isResumeFailureError,
  prependHandoffToPrompt,
  resolveThreadSessionBinding,
} = await import("@/lib/agent/handoff")

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn?.sqlite.close()
  current.conn = null
})

function createThread() {
  const agent = current
    .conn!.db.insert(schema.agents)
    .values({ name: "Nova", role: "Assistant", model: "harness:claude" })
    .returning()
    .get()
  const thread = current
    .conn!.db.insert(schema.threads)
    .values({ agentId: agent.id })
    .returning()
    .get()
  return { agent, thread }
}

function insertMessage(values: {
  id: string
  threadId: string
  role: "user" | "assistant" | "system"
  parts: unknown[]
  metadata?: Record<string, unknown>
  createdAt: Date
}) {
  return current.conn!.db.insert(schema.messages).values(values).returning().get()
}

describe("resolveThreadSessionBinding", () => {
  it("matches when externalSessionHarness equals targetHarness", () => {
    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "sess-claude-1", externalSessionHarness: "claude" },
        targetHarness: "claude",
      })
    ).toEqual({
      sessionId: "sess-claude-1",
      canResume: true,
      reason: "matched",
    })

    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "sess-agy-1", externalSessionHarness: "agy" },
        targetHarness: "agy",
      })
    ).toEqual({
      sessionId: "sess-agy-1",
      canResume: true,
      reason: "matched",
    })
  })

  it("rejects resume with harness_mismatch when stored harness differs from target", () => {
    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "sess-claude-1", externalSessionHarness: "claude" },
        targetHarness: "agy",
        agentDefaultHarness: "agy",
      })
    ).toEqual({
      sessionId: null,
      canResume: false,
      reason: "harness_mismatch",
    })

    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "sess-agy-1", externalSessionHarness: "agy" },
        targetHarness: "claude",
        agentDefaultHarness: "claude",
      })
    ).toEqual({
      sessionId: null,
      canResume: false,
      reason: "harness_mismatch",
    })
  })

  it("allows legacy null-harness row only when agentDefaultHarness matches targetHarness", () => {
    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "legacy-sess-1", externalSessionHarness: null },
        targetHarness: "claude",
        agentDefaultHarness: "claude",
      })
    ).toEqual({
      sessionId: "legacy-sess-1",
      canResume: true,
      reason: "matched",
    })

    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "legacy-sess-2" },
        targetHarness: "agy",
        agentDefaultHarness: "agy",
      })
    ).toEqual({
      sessionId: "legacy-sess-2",
      canResume: true,
      reason: "matched",
    })
  })

  it("blocks legacy null-harness row with legacy_unverified_mismatch when default harness differs or is unknown", () => {
    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "legacy-sess-1", externalSessionHarness: null },
        targetHarness: "agy",
        agentDefaultHarness: "claude",
      })
    ).toEqual({
      sessionId: null,
      canResume: false,
      reason: "legacy_unverified_mismatch",
    })

    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "legacy-sess-1", externalSessionHarness: null },
        targetHarness: "claude",
        agentDefaultHarness: null,
      })
    ).toEqual({
      sessionId: null,
      canResume: false,
      reason: "legacy_unverified_mismatch",
    })
  })

  it("honors overrideExternalSessionId for both non-null and null overrides", () => {
    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "stored-1", externalSessionHarness: "claude" },
        targetHarness: "agy",
        overrideExternalSessionId: "override-agy-99",
      })
    ).toEqual({
      sessionId: "override-agy-99",
      canResume: true,
      reason: "override",
    })

    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "stored-1", externalSessionHarness: "claude" },
        targetHarness: "claude",
        overrideExternalSessionId: null,
      })
    ).toEqual({
      sessionId: null,
      canResume: false,
      reason: "override",
    })

    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "stored-1", externalSessionHarness: "claude" },
        targetHarness: "claude",
        overrideExternalSessionId: "   ",
      })
    ).toEqual({
      sessionId: null,
      canResume: false,
      reason: "override",
    })
  })

  it("returns no_session when externalSessionId is null or blank", () => {
    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: null, externalSessionHarness: "claude" },
        targetHarness: "claude",
      })
    ).toEqual({
      sessionId: null,
      canResume: false,
      reason: "no_session",
    })

    expect(
      resolveThreadSessionBinding({
        thread: { externalSessionId: "  ", externalSessionHarness: "claude" },
        targetHarness: "claude",
      })
    ).toEqual({
      sessionId: null,
      canResume: false,
      reason: "no_session",
    })
  })
})

describe("isResumeFailureError", () => {
  it.each([
    "No conversation found with session ID: 1234-5678",
    "Error: Session not found",
    "session abc-123 does not exist",
    "Invalid session id provided",
    "Could not resume conversation",
    "couldn't resume session",
    "Resume failed: exit code 1",
    "Unknown session: xyz",
    "Conversation not found",
    "Expired session token for resume",
    "Session expired",
    "Cannot resume from this checkpoint",
    "Failed to resume session abc",
    "ERROR RESUMING SESSION",
  ])("detects resume failure: %s", (message) => {
    expect(isResumeFailureError(message)).toBe(true)
  })

  it.each([
    null,
    undefined,
    "",
    "   ",
    "Rate limit exceeded. Try again in 30 seconds.",
    "Authentication required: invalid API key",
    "File not found: /workspace/index.ts",
    "Model not found: claude-unknown",
    "Network timeout while reading stream",
    "Session started successfully",
    "Please resume work once tests pass",
  ])("does not flag non-resume error: %s", (message) => {
    expect(isResumeFailureError(message)).toBe(false)
  })
})

describe("buildHandoffPacket", () => {
  it("returns null for an empty thread or when all messages are excluded/non-model-input", () => {
    const { thread } = createThread()
    expect(buildHandoffPacket(thread.id, undefined, current.conn!.db)).toBeNull()

    const t = new Date("2026-12-01T10:00:00.000Z")
    insertMessage({
      id: "divider-1",
      threadId: thread.id,
      role: "system",
      parts: [
        {
          type: "data-thread-divider",
          data: { title: "Old", startedAt: t.toISOString() },
        },
      ],
      metadata: { threadDivider: true },
      createdAt: t,
    })
    insertMessage({
      id: "compacted-1",
      threadId: thread.id,
      role: "user",
      parts: [{ type: "text", text: "Folded away message" }],
      metadata: { compactedInto: "cmp_1" },
      createdAt: new Date(t.getTime() + 1_000),
    })
    insertMessage({
      id: "current-turn",
      threadId: thread.id,
      role: "user",
      parts: [{ type: "text", text: "Brand new prompt" }],
      createdAt: new Date(t.getTime() + 2_000),
    })

    expect(
      buildHandoffPacket(
        thread.id,
        { excludeMessageIds: ["current-turn"] },
        current.conn!.db
      )
    ).toBeNull()
  })

  it("excludes current user message and includes recent turns verbatim with tool and file summaries", () => {
    const { thread } = createThread()
    const t0 = new Date("2026-12-01T10:00:00.000Z").getTime()

    insertMessage({
      id: "m1",
      threadId: thread.id,
      role: "user",
      parts: [
        { type: "text", text: "Check the screenshot and search docs." },
        {
          type: "file",
          filename: "foo.png",
          mediaType: "image/png",
          url: "/api/media/uploads/foo.png",
        },
      ],
      createdAt: new Date(t0),
    })
    insertMessage({
      id: "m2",
      threadId: thread.id,
      role: "assistant",
      parts: [
        { type: "reasoning", text: "Internal chain of thought" },
        { type: "tool-web_search", input: { q: "drizzle sqlite" }, output: {} },
        { type: "text", text: "Found it: Drizzle queries run synchronously." },
      ],
      createdAt: new Date(t0),
    })
    insertMessage({
      id: "m3-current",
      threadId: thread.id,
      role: "user",
      parts: [{ type: "text", text: "Now implement the handoff module." }],
      createdAt: new Date(t0 + 1_000),
    })

    const packet = buildHandoffPacket(
      thread.id,
      { excludeMessageIds: ["m3-current"], reason: "provider switch" },
      current.conn!.db
    )

    expect(packet).not.toBeNull()
    expect(packet!).toContain(HANDOFF_HEADER)
    expect(packet!).toContain("provider switch")
    expect(packet!).toContain("history_search")
    expect(packet!).toContain("history_read")
    expect(packet!).toContain("User: Check the screenshot and search docs.")
    expect(packet!).toContain("[file: foo.png]")
    expect(packet!).toContain("[tool: web_search]")
    expect(packet!).toContain("Found it: Drizzle queries run synchronously.")
    expect(packet!).not.toContain("Internal chain of thought")
    expect(packet!).not.toContain("Now implement the handoff module.")
    expect(packet!.indexOf("User: Check the screenshot")).toBeLessThan(
      packet!.indexOf("Assistant: [tool: web_search]")
    )
  })

  it("enforces custom maxChars (1200) with recent verbatim turns, older excerpts, and omission marker", () => {
    const { thread } = createThread()
    const t0 = new Date("2026-12-01T10:00:00.000Z").getTime()

    for (let i = 0; i < 20; i++) {
      insertMessage({
        id: `msg-${String(i).padStart(2, "0")}`,
        threadId: thread.id,
        role: i % 2 === 0 ? "user" : "assistant",
        parts: [
          {
            type: "text",
            text: `Turn ${String(i).padStart(2, "0")} detail payload: ${"alpha ".repeat(24)}end-${i}`,
          },
        ],
        createdAt: new Date(t0 + i * 1_000),
      })
    }

    const packet = buildHandoffPacket(
      thread.id,
      { maxChars: 1_200, reason: "resume fallback" },
      current.conn!.db
    )

    expect(packet).not.toBeNull()
    expect(packet!.length).toBeLessThanOrEqual(1_200)
    expect(packet!).toContain(HANDOFF_HEADER)
    expect(packet!).toContain("resume fallback")
    expect(packet!).toContain("## Earlier turns (excerpts)")
    expect(packet!).toContain("## Recent turns")
    expect(packet!).toMatch(
      /\[\.\.\.\d+ earlier messages omitted — use history_search\/history_read for exact quotes\]/
    )
    // Newest turn is kept verbatim in Recent turns
    expect(packet!).toContain("Turn 19 detail payload:")
    expect(packet!).toContain("end-19")
    // Earlier excerpt appears before Recent turns (chronological order)
    expect(packet!.indexOf("## Earlier turns (excerpts)")).toBeLessThan(
      packet!.indexOf("## Recent turns")
    )
  })

  it("enforces HANDOFF_MAX_CHARS (32,000) across a very long transcript", () => {
    expect(HANDOFF_MAX_CHARS).toBe(32_000)
    const { thread } = createThread()
    const t0 = new Date("2026-12-01T10:00:00.000Z").getTime()

    // 120 messages * ~600 chars = ~72,000 chars total
    for (let i = 0; i < 120; i++) {
      insertMessage({
        id: `long-${String(i).padStart(3, "0")}`,
        threadId: thread.id,
        role: i % 2 === 0 ? "user" : "assistant",
        parts: [
          {
            type: "text",
            text: `Message ${String(i).padStart(3, "0")}: ${"lorem ipsum dolor sit amet ".repeat(22)}tail-${i}`,
          },
        ],
        createdAt: new Date(t0 + i * 1_000),
      })
    }

    const packet = buildHandoffPacket(thread.id, undefined, current.conn!.db)
    expect(packet).not.toBeNull()
    expect(packet!.length).toBeLessThanOrEqual(HANDOFF_MAX_CHARS)
    expect(packet!.length).toBeGreaterThan(20_000)
    expect(packet!).toContain("Message 119:")
    expect(packet!).toContain("tail-119")
    expect(packet!).toMatch(
      /\[\.\.\.\d+ earlier messages omitted — use history_search\/history_read for exact quotes\]/
    )
  })

  it("caps output strictly to maxChars even when individual messages are huge", () => {
    const { thread } = createThread()
    const t0 = new Date("2026-12-01T10:00:00.000Z").getTime()

    insertMessage({
      id: "earlier-1",
      threadId: thread.id,
      role: "user",
      parts: [{ type: "text", text: "Earlier short question about deployment." }],
      createdAt: new Date(t0),
    })
    insertMessage({
      id: "huge-latest",
      threadId: thread.id,
      role: "assistant",
      parts: [{ type: "text", text: "X".repeat(50_000) }],
      createdAt: new Date(t0 + 1_000),
    })

    const packet = buildHandoffPacket(thread.id, undefined, current.conn!.db)
    expect(packet).not.toBeNull()
    expect(packet!.length).toBeLessThanOrEqual(HANDOFF_MAX_CHARS)
    expect(packet!).toContain("Earlier short question about deployment.")
    expect(packet!).toContain("… [truncated]")

    // Single huge message alone also stays strictly <= maxChars
    const { thread: singleThread } = createThread()
    insertMessage({
      id: "solo-huge",
      threadId: singleThread.id,
      role: "assistant",
      parts: [{ type: "text", text: "Y".repeat(60_000) }],
      createdAt: new Date(t0),
    })
    const soloPacket = buildHandoffPacket(
      singleThread.id,
      { maxChars: 1_000 },
      current.conn!.db
    )
    expect(soloPacket).not.toBeNull()
    expect(soloPacket!.length).toBeLessThanOrEqual(1_000)
    expect(soloPacket!).toContain("… [truncated]")
  })
})

describe("prependHandoffToPrompt", () => {
  it("wraps non-empty handoff cleanly around the prompt", () => {
    const wrapped = prependHandoffToPrompt("# Handoff\nBody", "Continue the work.")
    expect(wrapped).toBe(
      "<conversation_handoff>\n# Handoff\nBody\n</conversation_handoff>\n\nContinue the work."
    )
  })

  it("returns the prompt unchanged when handoff is null or blank", () => {
    expect(prependHandoffToPrompt(null, "Hello")).toBe("Hello")
    expect(prependHandoffToPrompt("", "Hello")).toBe("Hello")
    expect(prependHandoffToPrompt("   \n  ", "Hello")).toBe("Hello")
  })
})

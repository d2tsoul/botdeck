import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import type { XirynMessage } from "@/lib/agent/tools"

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

const { POST } = await import("@/app/api/messages/[messageId]/reactions/route")
const { loadMessages, saveMessage } = await import("@/lib/agent/runtime")
const { markReactionsReported, reactionFeedback } =
  await import("@/lib/agent/instructions")
const { AgentMessage, ThreadDivider, UserMessage } =
  await import("@/components/thread/transcript")

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn?.sqlite.close()
  current.conn = null
})

function seedThread() {
  const db = current.conn!.db
  const agent = db
    .insert(schema.agents)
    .values({ name: "Nova", role: "Helper" })
    .returning()
    .get()
  const thread = db.insert(schema.threads).values({ agentId: agent.id }).returning().get()
  return { agent, thread }
}

function seedMessage(
  threadId: string,
  id: string,
  role: "user" | "assistant" | "system",
  text: string,
  createdAt = new Date()
) {
  current
    .conn!.db.insert(schema.messages)
    .values({
      id,
      threadId,
      role,
      parts: [{ type: "text", text }],
      metadata: null,
      createdAt,
    })
    .run()
}

function postReaction(messageId: string, body: unknown) {
  const req = new Request(`http://127.0.0.1:6796/api/messages/${messageId}/reactions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
  return POST(req, { params: Promise.resolve({ messageId }) })
}

describe("POST /api/messages/[messageId]/reactions", () => {
  it("adds and removes reactions and returns them in REACTION_EMOJI order", async () => {
    const { thread } = seedThread()
    seedMessage(thread.id, "m1", "assistant", "Hello")

    // Add 👎 then 👍; returned order follows REACTION_EMOJI
    const addDown = await postReaction("m1", { emoji: "👎" })
    expect(addDown.status).toBe(200)
    expect(await addDown.json()).toEqual({ reactions: ["👎"] })

    const addUp = await postReaction("m1", { emoji: "👍" })
    expect(addUp.status).toBe(200)
    expect(await addUp.json()).toEqual({ reactions: ["👍", "👎"] })

    // Toggling 👎 again removes it
    const removeDown = await postReaction("m1", { emoji: "👎" })
    expect(removeDown.status).toBe(200)
    expect(await removeDown.json()).toEqual({ reactions: ["👍"] })

    // Toggling 👍 again empties the list
    const removeUp = await postReaction("m1", { emoji: "👍" })
    expect(removeUp.status).toBe(200)
    expect(await removeUp.json()).toEqual({ reactions: [] })
  })

  it("returns 400 for an unknown emoji or bad JSON without changing the database", async () => {
    const { thread } = seedThread()
    seedMessage(thread.id, "m1", "assistant", "Hello")

    const badEmoji = await postReaction("m1", { emoji: "🔥" })
    expect(badEmoji.status).toBe(400)

    const badJson = await postReaction("m1", "{not json")
    expect(badJson.status).toBe(400)

    const rows = current.conn!.db.select().from(schema.messageReactions).all()
    expect(rows).toEqual([])
  })

  it("returns 404 for an unknown message id without changing the database", async () => {
    const res = await postReaction("does-not-exist", { emoji: "❤️" })
    expect(res.status).toBe(404)

    const rows = current.conn!.db.select().from(schema.messageReactions).all()
    expect(rows).toEqual([])
  })
})

describe("loadMessages and cascading deletes", () => {
  it("returns metadata.reactions in REACTION_EMOJI order, omits it when empty, and survives saveMessage", async () => {
    const { thread } = seedThread()
    const t1 = new Date("2026-12-16T10:00:00.000Z")
    const t2 = new Date("2026-12-16T10:01:00.000Z")
    seedMessage(thread.id, "u1", "user", "Hi", t1)
    seedMessage(thread.id, "a1", "assistant", "Hey there", t2)

    await postReaction("a1", { emoji: "😮" })
    await postReaction("a1", { emoji: "❤️" })

    const loaded = loadMessages(thread.id)
    expect(loaded).toHaveLength(2)
    expect(loaded[0].metadata).not.toHaveProperty("reactions")
    expect(loaded[1].metadata?.reactions).toEqual(["❤️", "😮"])

    // Re-saving the message overwrites messages.metadata, but reactions survive
    saveMessage(
      thread.id,
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "text", text: "Hey there (updated)" }],
        metadata: { model: "openai/gpt-5" },
      } as XirynMessage,
      t2
    )

    const reloaded = loadMessages(thread.id)
    expect(reloaded[1].metadata?.model).toBe("openai/gpt-5")
    expect(reloaded[1].metadata?.reactions).toEqual(["❤️", "😮"])
  })

  it("cascades reactions when a message or thread is deleted", async () => {
    const { thread } = seedThread()
    seedMessage(thread.id, "m1", "assistant", "One")
    seedMessage(thread.id, "m2", "assistant", "Two")
    await postReaction("m1", { emoji: "👍" })
    await postReaction("m2", { emoji: "❤️" })

    // Deleting one message cascades only its reactions
    current.conn!.db.delete(schema.messages).where(eq(schema.messages.id, "m1")).run()
    expect(current.conn!.db.select().from(schema.messageReactions).all()).toHaveLength(1)

    // Deleting the thread cascades the rest
    current.conn!.db.delete(schema.threads).where(eq(schema.threads.id, thread.id)).run()
    expect(current.conn!.db.select().from(schema.messageReactions).all()).toEqual([])
  })
})

describe("reactionFeedback", () => {
  it("returns null when there are no unreported reactions", () => {
    const { thread } = seedThread()
    seedMessage(thread.id, "a1", "assistant", "Hello")
    expect(reactionFeedback(thread.id, current.conn!.db)).toBeNull()
  })

  it("formats last reply, earlier reply, and user message reactions, and reports each once", async () => {
    const { thread } = seedThread()
    seedMessage(thread.id, "a1", "assistant", "First reply", new Date(1_000))
    seedMessage(thread.id, "u1", "user", "Follow up", new Date(2_000))
    seedMessage(thread.id, "a2", "assistant", "Latest reply", new Date(3_000))

    await postReaction("a2", { emoji: "❤️" })
    await postReaction("a1", { emoji: "😂" })
    await postReaction("u1", { emoji: "👍" })

    const block = reactionFeedback(thread.id, current.conn!.db)
    expect(block).not.toBeNull()
    expect(block).toContain("# Feedback from the person")
    expect(block).toContain("The owner reacted ❤️ to your last reply")
    expect(block).toContain("The owner reacted 😂 to an earlier reply of yours")
    expect(block).toContain("The owner reacted 👍 to their own message")

    // Once marked reported when the turn starts, the same reactions are not reported again
    markReactionsReported(thread.id, current.conn!.db)
    expect(reactionFeedback(thread.id, current.conn!.db)).toBeNull()

    // A reaction added and removed before the next turn is never reported
    await postReaction("a2", { emoji: "😮" })
    await postReaction("a2", { emoji: "😮" })
    expect(reactionFeedback(thread.id, current.conn!.db)).toBeNull()
  })
})

describe("Transcript reaction rendering", () => {
  const members = [{ id: "a", name: "Nova", role: "Helper", glyph: "n", model: null }]
  const html = (element: React.ReactElement) => renderToStaticMarkup(element)

  it("renders the reaction button and chips on finished assistant and plain user bubbles", () => {
    const assistantHtml = html(
      React.createElement(AgentMessage, {
        message: {
          id: "a1",
          role: "assistant",
          parts: [{ type: "text", text: "Done!" }],
          metadata: { reactions: ["👍", "❤️"] },
        } as XirynMessage,
        members,
        streaming: false,
      })
    )
    expect(assistantHtml).toContain('data-testid="message-copy"')
    expect(assistantHtml).toContain('data-testid="message-react"')
    expect(assistantHtml).toContain('aria-label="React"')
    expect(assistantHtml.match(/data-testid="message-reaction"/g)).toHaveLength(2)
    expect(assistantHtml).toContain("👍")
    expect(assistantHtml).toContain("❤️")

    const userHtml = html(
      React.createElement(UserMessage, {
        message: {
          id: "u1",
          role: "user",
          parts: [{ type: "text", text: "Thanks" }],
          metadata: { reactions: ["😂"] },
        } as XirynMessage,
      })
    )
    expect(userHtml).toContain('data-testid="message-react"')
    expect(userHtml).toContain('aria-label="React"')
    expect(userHtml.match(/data-testid="message-reaction"/g)).toHaveLength(1)
    expect(userHtml).toContain("😂")
  })

  it("omits the reaction button on streaming, handback, vault, and thread-divider messages", () => {
    const streamingHtml = html(
      React.createElement(AgentMessage, {
        message: {
          id: "a2",
          role: "assistant",
          parts: [{ type: "text", text: "Working..." }],
        } as XirynMessage,
        members,
        streaming: true,
      })
    )
    expect(streamingHtml).not.toContain('data-testid="message-react"')

    const handbackHtml = html(
      React.createElement(UserMessage, {
        message: {
          id: "u2",
          role: "user",
          parts: [{ type: "text", text: "Handed back" }],
          metadata: { handback: { note: "Signed in" } },
        } as XirynMessage,
      })
    )
    expect(handbackHtml).not.toContain('data-testid="message-react"')

    const vaultHtml = html(
      React.createElement(UserMessage, {
        message: {
          id: "u3",
          role: "user",
          parts: [{ type: "text", text: "Approved" }],
          metadata: { vault: { action: "approved", summary: "$10" } },
        } as XirynMessage,
      })
    )
    expect(vaultHtml).not.toContain('data-testid="message-react"')

    const dividerHtml = html(
      React.createElement(ThreadDivider, {
        title: "Old chat",
        startedAt: new Date("2026-12-16T08:00:00.000Z"),
      })
    )
    expect(dividerHtml).not.toContain('data-testid="message-react"')
  })
})

describe("migration 0020_message_reactions", () => {
  it("applies cleanly when upgrading a database already migrated through 0019_memory_source", () => {
    const migrationsFolder = path.resolve(import.meta.dirname, "../db/migrations")
    const journal = JSON.parse(
      fs.readFileSync(path.join(migrationsFolder, "meta/_journal.json"), "utf8")
    ) as { entries: Array<{ tag: string; when: number }> }

    const prev = journal.entries.find((e) => e.tag === "0019_memory_source")
    const next = journal.entries.find((e) => e.tag === "0020_message_reactions")
    expect(prev).toBeDefined()
    expect(next).toBeDefined()
    expect(next!.when).toBeGreaterThan(prev!.when)

    // Simulate an existing DB that has already recorded 0019_memory_source
    const sqlite = new Database(":memory:")
    try {
      sqlite.exec(`
        CREATE TABLE __drizzle_migrations (
          id SERIAL PRIMARY KEY,
          hash text NOT NULL,
          created_at numeric
        );
        CREATE TABLE messages (
          id text PRIMARY KEY NOT NULL,
          thread_id text NOT NULL,
          role text NOT NULL,
          parts text NOT NULL,
          metadata text,
          original_thread_id text,
          created_at integer NOT NULL
        );
        CREATE TABLE memories (
          id text PRIMARY KEY NOT NULL,
          agent_id text,
          scope text DEFAULT 'bot' NOT NULL,
          content text NOT NULL,
          origin text DEFAULT 'bot' NOT NULL,
          source_message_id text,
          created_at integer NOT NULL
        );
        CREATE TABLE threads (
          id text PRIMARY KEY NOT NULL,
          agent_id text,
          squad_id text,
          title text,
          preview text,
          active_at integer NOT NULL,
          created_at integer NOT NULL
        );
        CREATE TABLE agents (
          id text PRIMARY KEY NOT NULL,
          name text NOT NULL,
          role text NOT NULL,
          created_at integer NOT NULL,
          updated_at integer NOT NULL
        );
      `)
      sqlite
        .prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)")
        .run("0019_memory_source", prev!.when)

      const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
      migrate(db, { migrationsFolder })

      const table = sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'message_reactions'"
        )
        .get() as { name: string } | undefined
      expect(table?.name).toBe("message_reactions")
    } finally {
      sqlite.close()
    }
  })
})

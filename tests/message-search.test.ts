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

const { buildFtsQuery, searchMessages, SNIPPET_END, SNIPPET_START } =
  await import("@/queries/search")
const { MessageSearchResults, messageResultHref, splitSnippet } =
  await import("@/components/workspace/message-search-results")
const { shouldLoadOlderForJump } = await import("@/components/thread/thread-view")

const ROOT = path.resolve(import.meta.dirname, "..")

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn?.sqlite.close()
  current.conn = null
})

function seedAgentThread(name = "Nova") {
  const db = current.conn!.db
  const agent = db
    .insert(schema.agents)
    .values({ name, role: "Helper", avatarUrl: "/api/media/uploads/nova.png" })
    .returning()
    .get()
  const thread = db.insert(schema.threads).values({ agentId: agent.id }).returning().get()
  return { agent, thread }
}

function seedSquadThread(name = "Alpha Squad") {
  const db = current.conn!.db
  const squad = db.insert(schema.squads).values({ name }).returning().get()
  const thread = db.insert(schema.threads).values({ squadId: squad.id }).returning().get()
  return { squad, thread }
}

function insertMessage(
  threadId: string,
  id: string,
  role: "user" | "assistant" | "system",
  parts: unknown[],
  createdAt = new Date()
) {
  current
    .conn!.db.insert(schema.messages)
    .values({ id, threadId, role, parts, metadata: null, createdAt })
    .run()
}

describe("messages_fts triggers and searchMessages", () => {
  it("indexes on insert, updates on parts/role update, and removes on delete", () => {
    const { agent, thread } = seedAgentThread("Mira")
    insertMessage(
      thread.id,
      "m1",
      "user",
      [{ type: "text", text: "Deploy the orbital telescope tomorrow" }],
      new Date(1_700_000_000_000)
    )

    const hits = searchMessages("orbital")
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({
      messageId: "m1",
      threadId: thread.id,
      agentId: agent.id,
      squadId: null,
      botName: "Mira",
      avatarUrl: "/api/media/uploads/nova.png",
      glyph: agent.glyph,
      role: "user",
      createdAt: 1_700_000_000_000,
    })

    // Update parts: old word disappears, new word matches
    current
      .conn!.db.update(schema.messages)
      .set({ parts: [{ type: "text", text: "Calibrate the lunar barometer" }] })
      .where(eq(schema.messages.id, "m1"))
      .run()
    expect(searchMessages("orbital")).toEqual([])
    expect(searchMessages("barometer").map((h) => h.messageId)).toEqual(["m1"])

    // Updating role to system removes it from the index
    current
      .conn!.db.update(schema.messages)
      .set({ role: "system" })
      .where(eq(schema.messages.id, "m1"))
      .run()
    expect(searchMessages("barometer")).toEqual([])

    // Changing back to assistant re-indexes it
    current
      .conn!.db.update(schema.messages)
      .set({ role: "assistant" })
      .where(eq(schema.messages.id, "m1"))
      .run()
    expect(searchMessages("barometer").map((h) => h.messageId)).toEqual(["m1"])

    // Delete removes it from the index
    current.conn!.db.delete(schema.messages).where(eq(schema.messages.id, "m1")).run()
    expect(searchMessages("barometer")).toEqual([])
  })

  it("excludes system rows, tool parts, reasoning, and data-* parts", () => {
    const { thread } = seedAgentThread("Vega")
    insertMessage(thread.id, "m-sys", "system", [
      { type: "text", text: "secretSystemToken" },
    ])
    insertMessage(thread.id, "m-rich", "assistant", [
      { type: "reasoning", text: "secretReasoningToken" },
      {
        type: "tool-bash",
        toolCallId: "tc1",
        state: "output-available",
        input: { command: "echo secretToolInput" },
        output: "secretToolOutput",
      },
      { type: "data-steer", data: { text: "secretSteerToken" } },
      {
        type: "data-side-reply",
        data: { id: "s1", status: "done", text: "secretSideToken" },
      },
      {
        type: "data-memory-saved",
        data: { memoryId: "mem1", content: "secretMemoryToken" },
      },
      { type: "text", text: "Visible assistant answer" },
    ])

    expect(searchMessages("secretSystemToken")).toEqual([])
    expect(searchMessages("secretReasoningToken")).toEqual([])
    expect(searchMessages("secretToolInput")).toEqual([])
    expect(searchMessages("secretToolOutput")).toEqual([])
    expect(searchMessages("secretSteerToken")).toEqual([])
    expect(searchMessages("secretSideToken")).toEqual([])
    expect(searchMessages("secretMemoryToken")).toEqual([])
    expect(searchMessages("Visible").map((h) => h.messageId)).toEqual(["m-rich"])
  })

  it("orders results newest-first, limits to 30, and skips orphan threads", () => {
    const { thread } = seedAgentThread("Orion")
    const orphanThread = current
      .conn!.db.insert(schema.threads)
      .values({})
      .returning()
      .get()
    insertMessage(
      orphanThread.id,
      "m-orphan",
      "user",
      [{ type: "text", text: "constellation orphan" }],
      new Date(9_999_999_999_999)
    )

    for (let i = 0; i < 35; i++) {
      insertMessage(
        thread.id,
        `m-${i}`,
        i % 2 === 0 ? "user" : "assistant",
        [{ type: "text", text: `constellation message number ${i}` }],
        new Date(1_700_000_000_000 + i * 1000)
      )
    }

    const hits = searchMessages("constellation")
    expect(hits).toHaveLength(30)
    expect(hits[0].messageId).toBe("m-34")
    expect(hits[29].messageId).toBe("m-5")
    expect(hits.some((h) => h.messageId === "m-orphan")).toBe(false)
  })

  it("returns squad threads with squadId and builds agent/squad jump hrefs", () => {
    const { agent, thread: agentThread } = seedAgentThread("Nova")
    const { squad, thread: squadThread } = seedSquadThread("Research Squad")

    insertMessage(
      agentThread.id,
      "m-agent",
      "assistant",
      [{ type: "text", text: "quasar reading confirmed" }],
      new Date(1_700_000_001_000)
    )
    insertMessage(
      squadThread.id,
      "m-squad",
      "assistant",
      [{ type: "text", text: "quasar summary from squad" }],
      new Date(1_700_000_002_000)
    )

    const hits = searchMessages("quasar")
    expect(hits.map((h) => h.messageId)).toEqual(["m-squad", "m-agent"])
    expect(messageResultHref(hits[0])).toBe(
      `/s/${squad.id}/${squadThread.id}?message=m-squad`
    )
    expect(messageResultHref(hits[1])).toBe(`/a/${agent.id}?message=m-agent`)
    expect(hits[0].botName).toBe("Research Squad")
  })

  it("returns [] for under-2-character queries and never throws on FTS syntax", () => {
    const { thread } = seedAgentThread("Nova")
    insertMessage(thread.id, "m1", "user", [
      { type: "text", text: "NEAR the edge (alpha) - beta * gamma" },
    ])

    for (const short of ["", " ", "a", " a ", "\t"]) {
      expect(buildFtsQuery(short)).toBeNull()
      expect(searchMessages(short)).toEqual([])
    }

    const tricky = [
      '"',
      '""',
      '"""',
      "**",
      "--",
      "NEAR",
      "NEAR/2",
      "((",
      "))",
      "AND OR NOT",
      'foo"bar',
      "body:edge",
      "^edge",
      "edge*",
      "-edge",
    ]
    for (const q of tricky) {
      expect(() => searchMessages(q)).not.toThrow()
    }
    expect(searchMessages("NEAR").map((h) => h.messageId)).toEqual(["m1"])
  })

  it("returns sentinel-marked snippets and renders <mark> without dangerouslySetInnerHTML", () => {
    const { thread } = seedAgentThread("Nova")
    insertMessage(thread.id, "m1", "assistant", [
      { type: "text", text: "Check the café telemetry before launch" },
    ])

    // unicode61 remove_diacritics 2 matches "cafe" against "café"
    const hits = searchMessages("cafe")
    expect(hits).toHaveLength(1)
    expect(hits[0].snippet).toContain(`${SNIPPET_START}café${SNIPPET_END}`)

    const parts = splitSnippet(hits[0].snippet)
    expect(parts.some((p) => p.match && p.text === "café")).toBe(true)

    const html = renderToStaticMarkup(
      React.createElement(MessageSearchResults, {
        results: hits,
        loading: false,
        onSelect: () => {},
      })
    )
    expect(html).toContain('data-testid="message-search-result"')
    expect(html).toContain("<mark")
    expect(html).toContain("café</mark>")

    const emptyHtml = renderToStaticMarkup(
      React.createElement(MessageSearchResults, {
        results: [],
        loading: false,
        onSelect: () => {},
      })
    )
    expect(emptyHtml).toContain("No messages found")

    const componentSrc = fs.readFileSync(
      path.join(ROOT, "components/workspace/message-search-results.tsx"),
      "utf8"
    )
    expect(componentSrc).not.toContain("dangerouslySetInnerHTML")
  })

  it("finds a word in the oldest of 3,000 seeded messages in under 500 ms", () => {
    const { thread } = seedAgentThread("SpeedBot")
    const insert = current.conn!.sqlite.prepare(
      "INSERT INTO messages (id, thread_id, role, parts, metadata, created_at) VALUES (?, ?, ?, ?, NULL, ?)"
    )
    const seedMany = current.conn!.sqlite.transaction(() => {
      insert.run(
        "m-oldest",
        thread.id,
        "user",
        JSON.stringify([{ type: "text", text: "Ancient xylophonechronometer clue" }]),
        1_700_000_000_000
      )
      for (let i = 1; i < 3000; i++) {
        insert.run(
          `m-${i}`,
          thread.id,
          i % 2 === 0 ? "user" : "assistant",
          JSON.stringify([
            { type: "text", text: `Routine status update number ${i} from the fleet` },
          ]),
          1_700_000_000_000 + i * 1000
        )
      }
    })
    seedMany()

    const start = performance.now()
    const hits = searchMessages("xylophonechronometer")
    const elapsedMs = performance.now() - start

    expect(hits.map((h) => h.messageId)).toEqual(["m-oldest"])
    expect(elapsedMs).toBeLessThan(500)
  })
})

describe("far-up message jump and sidebar search wiring", () => {
  it("loads older pages only while targetId is missing and hasOlder is true", () => {
    expect(
      shouldLoadOlderForJump({
        targetId: "m-old",
        messageIds: ["m-101", "m-102"],
        hasOlder: true,
      })
    ).toBe(true)
    expect(
      shouldLoadOlderForJump({
        targetId: "m-101",
        messageIds: ["m-101", "m-102"],
        hasOlder: true,
      })
    ).toBe(false)
    expect(
      shouldLoadOlderForJump({
        targetId: "m-unknown",
        messageIds: ["m-101", "m-102"],
        hasOlder: false,
      })
    ).toBe(false)
    expect(
      shouldLoadOlderForJump({
        targetId: null,
        messageIds: ["m-101", "m-102"],
        hasOlder: true,
      })
    ).toBe(false)
  })

  it("wires Escape clear/close in SearchButton and 150ms debounced search in Sidebar", () => {
    const searchBtn = fs.readFileSync(
      path.join(ROOT, "components/ghost/search-button.tsx"),
      "utf8"
    )
    expect(searchBtn).toContain('event.key === "Escape"')
    expect(searchBtn).toContain('onValueChange("")')
    expect(searchBtn).toContain("onOpenChange(false)")

    const sidebar = fs.readFileSync(
      path.join(ROOT, "components/workspace/sidebar.tsx"),
      "utf8"
    )
    expect(sidebar).toContain("150")
    expect(sidebar).toContain("searchMessagesAction")
    expect(sidebar).toContain("<MessageSearchResults")
  })
})

describe("migration 0021_message_search", () => {
  it("applies cleanly when upgrading from 0020_message_reactions and backfills existing messages", () => {
    const migrationsFolder = path.resolve(import.meta.dirname, "../db/migrations")
    const journal = JSON.parse(
      fs.readFileSync(path.join(migrationsFolder, "meta/_journal.json"), "utf8")
    ) as { entries: Array<{ tag: string; when: number }> }

    const prev = journal.entries.find((e) => e.tag === "0020_message_reactions")
    const next = journal.entries.find((e) => e.tag === "0021_message_search")
    expect(prev).toBeDefined()
    expect(next).toBeDefined()
    expect(next!.when).toBeGreaterThan(prev!.when)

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
        .run("0020_message_reactions", prev!.when)
      const insert = sqlite.prepare(
        "INSERT INTO messages (id, thread_id, role, parts, metadata, created_at) VALUES (?, ?, ?, ?, NULL, ?)"
      )
      insert.run(
        "legacy-u1",
        "t1",
        "user",
        JSON.stringify([{ type: "text", text: "Pre-upgrade nebula observation" }]),
        1_700_000_000_000
      )
      insert.run(
        "legacy-s1",
        "t1",
        "system",
        JSON.stringify([{ type: "text", text: "Pre-upgrade nebula system note" }]),
        1_700_000_001_000
      )

      const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
      migrate(db, { migrationsFolder })

      const rows = sqlite
        .prepare("SELECT message_id FROM messages_fts WHERE messages_fts MATCH ?")
        .all('"nebula"*') as Array<{ message_id: string }>
      expect(rows.map((r) => r.message_id)).toEqual(["legacy-u1"])
    } finally {
      sqlite.close()
    }
  })
})

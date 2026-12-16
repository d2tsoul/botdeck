import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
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
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  DATA_DIR: "/tmp",
  DB_PATH: ":memory:",
}))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))

const {
  consumePendingMemoryFocus,
  escapeCssAttrValue,
  groupMemories,
  MEMORY_HIGHLIGHT_MS,
  memorySourceHref,
  memorySourceLabel,
  OPEN_MEMORY_EVENT,
  setPendingMemoryFocus,
  sortMemoriesNewestFirst,
  UNDO_TOAST_TIMEOUT_MS,
  validateMemoryContent,
} = await import("@/components/workbench/memory")
const memoryActions = await import("@/actions/memory")
const { memoryPrompt } = await import("@/lib/agent/instructions")
const { Transcript } = await import("@/components/thread/transcript")

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn?.sqlite.close()
})

describe("MemoryPanel grouping and ordering", () => {
  it("groups bot and shared memories separately, each sorted newest first by createdAt", () => {
    const items = [
      {
        id: "bot-old",
        agentId: "bot-1",
        scope: "bot" as const,
        content: "Older bot memory",
        origin: "bot" as const,
        sourceMessageId: null,
        sourceThreadId: null,
        sourceAgentId: null,
        createdAt: new Date("2026-12-01T10:00:00.000Z"),
      },
      {
        id: "shared-old",
        agentId: null,
        scope: "shared" as const,
        content: "Older shared memory",
        origin: "owner" as const,
        sourceMessageId: null,
        sourceThreadId: null,
        sourceAgentId: null,
        createdAt: new Date("2026-12-02T10:00:00.000Z"),
      },
      {
        id: "bot-new",
        agentId: "bot-1",
        scope: "bot" as const,
        content: "Newer bot memory",
        origin: "owner" as const,
        sourceMessageId: null,
        sourceThreadId: null,
        sourceAgentId: null,
        createdAt: new Date("2026-12-16T10:00:00.000Z"),
      },
      {
        id: "shared-new",
        agentId: null,
        scope: "shared" as const,
        content: "Newer shared memory",
        origin: "bot" as const,
        sourceMessageId: null,
        sourceThreadId: null,
        sourceAgentId: null,
        createdAt: new Date("2026-12-15T10:00:00.000Z"),
      },
    ]

    const grouped = groupMemories(items)
    expect(grouped.bot.map((m) => m.id)).toEqual(["bot-new", "bot-old"])
    expect(grouped.shared.map((m) => m.id)).toEqual(["shared-new", "shared-old"])
    expect(sortMemoriesNewestFirst(items).map((m) => m.id)).toEqual([
      "bot-new",
      "shared-new",
      "shared-old",
      "bot-old",
    ])
  })
})

describe("MemoryPanel source labels and link URLs", () => {
  it('shows "from chat, Dec 16" with a deep link when sourceMessageId is set', () => {
    const item = {
      agentId: "bot-1",
      origin: "bot" as const,
      sourceMessageId: "msg-42",
      sourceThreadId: "thread-9",
      sourceAgentId: "bot-1",
      createdAt: new Date(2026, 11, 16, 14, 30),
    }

    expect(memorySourceHref(item)).toBe("/a/bot-1/thread-9?message=msg-42")
    expect(memorySourceLabel(item)).toEqual({
      kind: "chat",
      label: "from chat, Dec 16",
      href: "/a/bot-1/thread-9?message=msg-42",
    })
  })

  it("uses the source thread's owning agentId for shared memories from another bot's chat", async () => {
    const item = {
      agentId: null,
      origin: "bot" as const,
      sourceMessageId: "msg/7",
      sourceThreadId: "t 1",
      sourceAgentId: "bot-writer",
      createdAt: new Date(2026, 11, 16, 9, 0),
    }

    expect(memorySourceHref(item)).toBe("/a/bot-writer/t%201?message=msg%2F7")
    expect(memorySourceHref({ ...item, sourceAgentId: null })).toBeNull()

    // End-to-end through the joined query: bot B writes a shared memory, viewed from bot A
    const { db } = current.conn!
    const botB = db
      .insert(schema.agents)
      .values({ name: "WriterBot", role: "Helper" })
      .returning()
      .get()
    const threadB = db
      .insert(schema.threads)
      .values({ agentId: botB.id })
      .returning()
      .get()
    db.insert(schema.messages)
      .values({
        id: "msg-shared-b",
        threadId: threadB.id,
        role: "user",
        parts: [{ type: "text", text: "We deploy on Tuesdays" }],
      })
      .run()
    db.insert(schema.memories)
      .values({
        id: "mem-shared-b",
        agentId: null,
        scope: "shared",
        content: "Deployments happen on Tuesdays",
        origin: "bot",
        sourceMessageId: "msg-shared-b",
      })
      .run()

    const [sharedRow] = await memoryActions.listSharedMemory()
    expect(sharedRow.sourceAgentId).toBe(botB.id)
    expect(sharedRow.sourceThreadId).toBe(threadB.id)
    expect(memorySourceHref(sharedRow)).toBe(
      `/a/${botB.id}/${threadB.id}?message=msg-shared-b`
    )
  })

  it('shows "added by you" when origin is "owner" and there is no sourceMessageId', () => {
    expect(
      memorySourceLabel({
        agentId: "bot-1",
        origin: "owner",
        sourceMessageId: null,
        sourceThreadId: null,
        sourceAgentId: null,
        createdAt: new Date(2026, 11, 16, 9, 0),
      })
    ).toEqual({
      kind: "owner",
      label: "added by you",
    })
  })

  it("shows no source label when origin is bot and sourceMessageId is null", () => {
    expect(
      memorySourceLabel({
        agentId: "bot-1",
        origin: "bot",
        sourceMessageId: null,
        sourceThreadId: null,
        sourceAgentId: null,
        createdAt: new Date(2026, 11, 16, 9, 0),
      })
    ).toBeNull()
  })
})

describe("MemoryPanel edit validation", () => {
  it("returns the zod validation error for empty or >2000-character content", () => {
    const empty = validateMemoryContent("   ")
    expect(empty).toEqual({ ok: false, error: "Write something to remember." })

    const tooLong = validateMemoryContent("a".repeat(2001))
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) {
      expect(tooLong.error).toContain("2000")
    }

    expect(validateMemoryContent("  Keep replies short  ")).toEqual({
      ok: true,
      content: "Keep replies short",
    })
  })
})

describe("MemoryPanel delete followed by undo", () => {
  it("removes the row immediately and restores the exact row on undo", async () => {
    const { db } = current.conn!
    const agent = db
      .insert(schema.agents)
      .values({ name: "Nova", role: "Helper" })
      .returning()
      .get()
    const thread = db
      .insert(schema.threads)
      .values({ agentId: agent.id })
      .returning()
      .get()
    const createdAt = new Date("2026-12-16T08:00:00.000Z")
    db.insert(schema.messages)
      .values({
        id: "msg-origin",
        threadId: thread.id,
        role: "user",
        parts: [{ type: "text", text: "Use metric units" }],
        createdAt,
      })
      .run()
    db.insert(schema.memories)
      .values({
        id: "mem-undo-1",
        agentId: agent.id,
        scope: "bot",
        content: "Use metric units",
        origin: "bot",
        sourceMessageId: "msg-origin",
        createdAt,
      })
      .run()

    const [row] = await memoryActions.listMemories(agent.id)
    expect(row.id).toBe("mem-undo-1")
    expect(row.sourceThreadId).toBe(thread.id)

    const afterDelete = await memoryActions.deleteMemory(agent.id, row.id)
    expect(afterDelete).toEqual([])

    const restored = await memoryActions.restoreMemory({
      id: row.id,
      agentId: row.agentId,
      scope: row.scope,
      content: row.content,
      createdAt: row.createdAt,
      origin: row.origin,
      sourceMessageId: row.sourceMessageId,
    })
    expect(restored).toEqual(row)
    expect(await memoryActions.listMemories(agent.id)).toEqual([row])
  })

  it("wires Undo toast timeout (5s) and restoreMemory in components/workbench/memory.tsx", () => {
    expect(UNDO_TOAST_TIMEOUT_MS).toBe(5_000)
    const source = fs.readFileSync(
      path.resolve(import.meta.dirname, "../components/workbench/memory.tsx"),
      "utf8"
    )
    expect(source).toContain('children: "Undo"')
    expect(source).toContain("restoreMemory(")
    expect(source).toContain("timeout: UNDO_TOAST_TIMEOUT_MS")
  })
})

describe("Transcript message jump markers", () => {
  it("renders data-message-id on each message wrapper", () => {
    const html = renderToStaticMarkup(
      React.createElement(Transcript, {
        messages: [
          {
            id: "msg-user-1",
            role: "user",
            parts: [{ type: "text", text: "Remember this" }],
          },
          {
            id: "msg-bot-1",
            role: "assistant",
            parts: [{ type: "text", text: "Saved it." }],
          },
        ],
        members: [{ id: "bot-1", name: "Nova", role: "Helper", glyph: "g", model: null }],
        status: "ready",
        isSquad: false,
        empty: null,
      })
    )
    expect(html).toContain('data-message-id="msg-user-1"')
    expect(html).toContain('data-message-id="msg-bot-1"')
  })

  it('renders data-memory-saved as a quiet "Remembered: …" line linked to the memory id', () => {
    const html = renderToStaticMarkup(
      React.createElement(Transcript, {
        messages: [
          {
            id: "msg-bot-learned",
            role: "assistant",
            parts: [
              { type: "text", text: "Sure, I will answer in Russian." },
              {
                type: "data-memory-saved",
                data: { memoryId: "mem-ru-1", content: "Prefers answers in Russian" },
              },
            ],
          },
        ],
        members: [{ id: "bot-1", name: "Nova", role: "Helper", glyph: "g", model: null }],
        status: "ready",
        isSquad: false,
        empty: null,
      })
    )
    expect(html).toContain('data-testid="memory-saved-line"')
    expect(html).toContain('data-memory-id="mem-ru-1"')
    expect(html).toContain("Remembered: Prefers answers in Russian")
  })
})

describe("MemoryPanel focus-on-open", () => {
  it("stores and consumes a pending focus memory id once", () => {
    expect(OPEN_MEMORY_EVENT).toBe("ghost:open-memory")
    expect(MEMORY_HIGHLIGHT_MS).toBeGreaterThan(0)
    expect(consumePendingMemoryFocus()).toBeNull()
    setPendingMemoryFocus("mem-focus-1")
    expect(consumePendingMemoryFocus()).toBe("mem-focus-1")
    expect(consumePendingMemoryFocus()).toBeNull()
    expect(escapeCssAttrValue('a"b\\c')).toBe('a\\"b\\\\c')
  })

  it("wires ghost:open-memory in ThreadView and scroll+highlight in MemoryPanel", () => {
    const threadViewSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../components/thread/thread-view.tsx"),
      "utf8"
    )
    const memorySrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../components/workbench/memory.tsx"),
      "utf8"
    )
    expect(threadViewSrc).toContain("OPEN_MEMORY_EVENT")
    expect(threadViewSrc).toContain('openPanel("memory")')
    expect(memorySrc).toContain("OPEN_MEMORY_EVENT")
    expect(memorySrc).toContain("scrollIntoView(")
    expect(memorySrc).toContain(
      'data-highlighted={highlightedId === note.id ? "true" : undefined}'
    )
  })
})

describe("Memory persistence across app restarts", () => {
  it("keeps adds, edits, and deletes on disk after closing and reopening SQLite", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-memory-restart-"))
    const dbFile = path.join(tmpDir, "xiryn.db")
    const openFileDb = () => {
      const sqlite = new Database(dbFile)
      sqlite.pragma("foreign_keys = ON")
      const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
      migrate(db, {
        migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations"),
      })
      return { sqlite, db }
    }

    try {
      current.conn?.sqlite.close()
      current.conn = openFileDb()
      const agent = current.conn.db
        .insert(schema.agents)
        .values({ name: "PersistBot", role: "Helper" })
        .returning()
        .get()

      await memoryActions.addMemory(agent.id, "Keep this note")
      const [toEdit] = await memoryActions.addMemory(agent.id, "Draft note")
      const [toDelete] = await memoryActions.addMemory(agent.id, "Temporary note")
      await memoryActions.updateMemory(toEdit.id, "Edited note")
      await memoryActions.deleteMemory(agent.id, toDelete.id)
      await memoryActions.addSharedMemory("Shared across restarts")

      // Simulate app restart: close SQLite and reopen from the same file
      current.conn.sqlite.close()
      current.conn = openFileDb()

      const botRows = await memoryActions.listMemories(agent.id)
      const sharedRows = await memoryActions.listSharedMemory()
      expect(botRows.map((m) => m.content)).toEqual(["Edited note", "Keep this note"])
      expect(sharedRows.map((m) => m.content)).toEqual(["Shared across restarts"])

      const prompt = memoryPrompt(agent.id)
      expect(prompt).toContain("Edited note")
      expect(prompt).toContain("Keep this note")
      expect(prompt).toContain("Shared across restarts")
      expect(prompt).not.toContain("Temporary note")
      expect(prompt).not.toContain("Draft note")
    } finally {
      current.conn?.sqlite.close()
      current.conn = null
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

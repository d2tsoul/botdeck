import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import type { UIMessageChunk } from "ai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import type { HarnessTurnInput } from "@/lib/harnesses/runner"

const MIGRATIONS = path.resolve(import.meta.dirname, "../db/migrations")

function openDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  return { sqlite, db }
}

// The migrations folder as it was before 0014
function migrationsBefore0014() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "permission-migrations-"))
  fs.cpSync(MIGRATIONS, dir, { recursive: true })
  const journalFile = path.join(dir, "meta", "_journal.json")
  const journal = JSON.parse(fs.readFileSync(journalFile, "utf8")) as {
    entries: { idx: number; tag: string }[]
  }
  journal.entries = journal.entries.filter((entry) => entry.idx < 14)
  fs.writeFileSync(journalFile, JSON.stringify(journal))
  fs.rmSync(path.join(dir, "0014_claude_permission_mode.sql"))
  return dir
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openDb>,
  calls: [] as HarnessTurnInput[],
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  DATA_DIR: os.tmpdir(),
  DB_PATH: ":memory:",
}))
vi.mock("@/lib/workstation", () => ({
  closeTakeoverLink: () => {},
  isWorkstationConfigured: () => false,
}))
// An older Claude Code: every turn falls back to Ask mode
vi.mock("@/lib/harnesses/detect", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/harnesses/detect")>()),
  harnessAuthStatus: async () => ({ signedIn: true, plan: null }),
}))
vi.mock("@/lib/harnesses/runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/harnesses/runner")>()),
  findHarnessBinary: () => "/fake/claude",
  runHarnessTurn: async (input: HarnessTurnInput) => {
    current.calls.push(input)
    input.onText?.("Done.")
    return {
      text: "Done.",
      sessionId: null,
      exitCode: 0,
      error: null,
      images: [],
      permissionFallback: true,
    }
  },
}))

const { startTurn } = await import("@/lib/agent/runtime")
const { ensureCanonicalAgentThread } = await import("@/lib/workers")

beforeEach(() => {
  current.conn = openDb()
  migrate(current.conn.db, { migrationsFolder: MIGRATIONS })
  current.calls = []
})

afterEach(() => {
  current.conn?.sqlite.close()
})

describe("agents.permission_mode migration", () => {
  it("gives an existing agent auto", () => {
    const before = migrationsBefore0014()
    const { sqlite, db } = openDb()
    try {
      migrate(db, { migrationsFolder: before })
      sqlite
        .prepare(
          "INSERT INTO agents (id, name, role, glyph, created_at, updated_at) VALUES ('old', 'Old', 'Helps', 'g', 0, 0)"
        )
        .run()
      migrate(db, { migrationsFolder: MIGRATIONS })
      const row = db.select().from(schema.agents).where(eq(schema.agents.id, "old")).get()
      expect(row?.permissionMode).toBe("auto")
    } finally {
      sqlite.close()
      fs.rmSync(before, { recursive: true, force: true })
    }
  })

  it("keeps a bot set to default when migrate() runs again", () => {
    const { db } = current.conn!
    db.insert(schema.agents)
      .values({ id: "ask", name: "Ask", role: "Helps", permissionMode: "default" })
      .run()
    migrate(db, { migrationsFolder: MIGRATIONS })
    const row = db.select().from(schema.agents).where(eq(schema.agents.id, "ask")).get()
    expect(row?.permissionMode).toBe("default")
  })
})

describe("agentInputSchema permissionMode", () => {
  const base = { name: "Mira", role: "Helps", glyph: "g" }

  it("accepts auto, default and acceptEdits, and no value", () => {
    for (const permissionMode of schema.CLAUDE_PERMISSION_MODES)
      expect(agentInput({ ...base, permissionMode }).success).toBe(true)
    expect(agentInput(base).success).toBe(true)
  })

  it("rejects bypassPermissions and any other string", () => {
    for (const permissionMode of ["bypassPermissions", "dontAsk", "plan", "AUTO", ""])
      expect(agentInput({ ...base, permissionMode }).success).toBe(false)
  })

  const agentInput = (value: unknown) => schema.agentInputSchema.safeParse(value)
})

describe("Ask-mode fallback note", () => {
  const NOTE =
    "This version of Claude Code doesn't support auto permissions, so Mira is running in Ask mode. Update Claude Code to fix this."

  async function turn(threadId: string, agentId: string) {
    const run = await startTurn({
      threadId,
      agentId,
      message: {
        id: crypto.randomUUID(),
        role: "user",
        parts: [{ type: "text", text: "hi" }],
      },
    })
    await run.ended
    return run.chunks
      .filter(
        (chunk): chunk is Extract<UIMessageChunk, { type: "text-delta" }> =>
          chunk.type === "text-delta"
      )
      .map((chunk) => chunk.delta)
      .join("")
  }

  it("is published once per agent across two turns", async () => {
    const { db } = current.conn!
    db.insert(schema.agents)
      .values({ id: "mira", name: "Mira", role: "Helps", model: "harness:claude" })
      .run()
    const threadId = ensureCanonicalAgentThread("mira").id

    expect(await turn(threadId, "mira")).toBe(`Done.\n\n${NOTE}`)
    expect(await turn(threadId, "mira")).toBe("Done.")
    expect(current.calls.map((call) => call.permissionMode)).toEqual(["auto", "auto"])

    const saved = db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.threadId, threadId))
      .all()
      .filter((row) => row.role === "assistant")
      .map((row) => JSON.stringify(row.parts))
    expect(saved.filter((parts) => parts.includes("Ask mode"))).toHaveLength(1)
  })
})

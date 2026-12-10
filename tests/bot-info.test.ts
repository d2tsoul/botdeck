import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import { agents, memories, threads } from "@/db/schema"
import { getBotInfo } from "@/lib/bot-info"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.join(process.cwd(), "db", "migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | { sqlite: unknown; db: unknown },
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
}))

let conn: ReturnType<typeof openTestDb>

beforeEach(() => {
  conn = openTestDb()
  current.conn = conn
})

afterEach(() => {
  conn.sqlite.close()
  current.conn = null
})

async function seedBot() {
  const { db } = conn
  await db.insert(agents).values([
    {
      id: "bot-1",
      name: "Scout",
      role: "Research",
      model: "anthropic/claude",
      glyph: "g1",
    },
    { id: "bot-2", name: "Other", role: "Other", glyph: "g2" },
  ])
  await db
    .insert(threads)
    .values([{ agentId: "bot-1" }, { agentId: "bot-1" }, { agentId: "bot-2" }])
  const base = Date.UTC(2026, 0, 1)
  await db.insert(memories).values([
    ...Array.from({ length: 7 }, (_, i) => ({
      id: `m${i}`,
      agentId: "bot-1",
      content: `memory ${i}`,
      createdAt: new Date(base + i * 1000),
    })),
    { id: "other", agentId: "bot-2", content: "not mine", createdAt: new Date(base) },
  ])
}

function dropIssuesTable() {
  conn.sqlite.exec("DROP TABLE IF EXISTS issues")
}

describe("getBotInfo", () => {
  it("returns null for an unknown agent", async () => {
    expect(await getBotInfo("missing", conn)).toBeNull()
  })

  it("summarises threads and the latest five memories, with zeroed issues when the table is missing", async () => {
    await seedBot()
    dropIssuesTable()
    const info = await getBotInfo("bot-1", conn)

    expect(info).toMatchObject({
      id: "bot-1",
      name: "Scout",
      role: "Research",
      instructions: null,
      model: "anthropic/claude",
      glyph: "g1",
      workstationId: null,
    })
    expect(info!.createdAt).toBeInstanceOf(Date)
    expect(info!.updatedAt).toBeInstanceOf(Date)
    expect(info!.stats).toEqual({
      threadCount: 2,
      memoryCount: 7,
      issueCounts: {
        triage: 0,
        backlog: 0,
        in_progress: 0,
        in_review: 0,
        done: 0,
        total: 0,
      },
    })
    expect(info!.recentMemories.map((m) => m.id)).toEqual(["m6", "m5", "m4", "m3", "m2"])
    expect(info!.recentMemories[0]).toEqual({
      id: "m6",
      content: "memory 6",
      createdAt: new Date(Date.UTC(2026, 0, 1) + 6000),
    })
  })

  it("scopes counts to the requested bot and returns zero issues when it has none", async () => {
    await seedBot()
    const info = await getBotInfo("bot-2", { db: conn.db, sqlite: conn.sqlite })
    expect(info!.stats.threadCount).toBe(1)
    expect(info!.stats.memoryCount).toBe(1)
    expect(info!.stats.issueCounts.total).toBe(0)
  })

  it("counts issues by status when the issues table exists", async () => {
    await seedBot()
    const insert = conn.sqlite.prepare(
      `INSERT INTO issues (id, identifier, title, status, agent_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    const rows: Array<[string, string, string]> = [
      ["i1", "bot-1", "triage"],
      ["i2", "bot-1", "backlog"],
      ["i3", "bot-1", "backlog"],
      ["i4", "bot-1", "in_progress"],
      ["i5", "bot-1", "in_review"],
      ["i6", "bot-1", "done"],
      ["i7", "bot-1", "done"],
      ["i8", "bot-1", "done"],
      ["i9", "bot-2", "triage"],
    ]
    const now = Date.now()
    for (const [id, agentId, status] of rows) {
      insert.run(id, `ISS-${id}`, `Issue ${id}`, status, agentId, now, now)
    }

    const info = await getBotInfo("bot-1", conn)
    expect(info!.stats.issueCounts).toEqual({
      triage: 1,
      backlog: 2,
      in_progress: 1,
      in_review: 1,
      done: 3,
      total: 8,
    })
  })

  it("uses the default database when no options are given", async () => {
    await seedBot()
    const info = await getBotInfo("bot-1")
    expect(info?.name).toBe("Scout")
  })
})

describe("GET /api/bots/[agentId]", () => {
  async function call(agentId: string) {
    const { GET } = await import("@/app/api/bots/[agentId]/route")
    return GET(new Request(`http://localhost/api/bots/${agentId}`), {
      params: Promise.resolve({ agentId }),
    })
  }

  it("returns 200 with the bot summary for an existing bot", async () => {
    await seedBot()
    const res = await call("bot-1")
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.id).toBe("bot-1")
    expect(body.stats.threadCount).toBe(2)
    expect(body.recentMemories).toHaveLength(5)
  })

  it("returns 404 for an unknown bot", async () => {
    const res = await call("nope")
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Bot not found" })
  })
})

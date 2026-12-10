import type BetterSqlite3 from "better-sqlite3"
import { count, desc, eq } from "drizzle-orm"

import { db as defaultDb, sqlite as defaultSqlite, type DB } from "@/db"
import { agents, memories, threads } from "@/db/schema"

export const ISSUE_STATUSES = [
  "triage",
  "backlog",
  "in_progress",
  "in_review",
  "done",
] as const

export type IssueStatus = (typeof ISSUE_STATUSES)[number]

export type IssueCounts = Record<IssueStatus, number> & { total: number }

export type BotInfo = {
  id: string
  name: string
  role: string
  instructions: string | null
  model: string | null
  glyph: string
  workstationId: string | null
  createdAt: Date
  updatedAt: Date
  stats: {
    threadCount: number
    memoryCount: number
    issueCounts: IssueCounts
  }
  recentMemories: Array<{ id: string; content: string; createdAt: Date }>
}

export type BotInfoOptions = {
  db?: DB
  sqlite?: BetterSqlite3.Database
}

const RECENT_MEMORY_LIMIT = 5

function emptyIssueCounts(): IssueCounts {
  return { triage: 0, backlog: 0, in_progress: 0, in_review: 0, done: 0, total: 0 }
}

// The issues table ships in a later migration, so it may not exist yet. Read
// it with raw SQL and fall back to zeroes when the table (or its columns) is
// missing.
function countIssues(sqlite: BetterSqlite3.Database, agentId: string): IssueCounts {
  const counts = emptyIssueCounts()
  const columns = sqlite.prepare("PRAGMA table_info(issues)").all() as Array<{
    name: string
  }>
  const names = new Set(columns.map((column) => column.name))
  if (!names.has("agent_id") || !names.has("status")) return counts

  const rows = sqlite
    .prepare(
      "SELECT status, COUNT(*) AS n FROM issues WHERE agent_id = ? GROUP BY status"
    )
    .all(agentId) as Array<{ status: string; n: number }>
  for (const { status, n } of rows) {
    if ((ISSUE_STATUSES as readonly string[]).includes(status)) {
      counts[status as IssueStatus] = n
    }
    counts.total += n
  }
  return counts
}

export async function getBotInfo(
  agentId: string,
  options: BotInfoOptions = {}
): Promise<BotInfo | null> {
  const db = options.db ?? defaultDb
  const sqlite = options.sqlite ?? defaultSqlite

  const agent = await db.query.agents.findFirst({ where: eq(agents.id, agentId) })
  if (!agent) return null

  const [[threadRow], [memoryRow], recentMemories] = await Promise.all([
    db.select({ n: count() }).from(threads).where(eq(threads.agentId, agentId)),
    db.select({ n: count() }).from(memories).where(eq(memories.agentId, agentId)),
    db
      .select({
        id: memories.id,
        content: memories.content,
        createdAt: memories.createdAt,
      })
      .from(memories)
      .where(eq(memories.agentId, agentId))
      .orderBy(desc(memories.createdAt), desc(memories.id))
      .limit(RECENT_MEMORY_LIMIT),
  ])

  return {
    id: agent.id,
    name: agent.name,
    role: agent.role,
    instructions: agent.instructions,
    model: agent.model,
    glyph: agent.glyph,
    workstationId: agent.workstationId,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    stats: {
      threadCount: threadRow?.n ?? 0,
      memoryCount: memoryRow?.n ?? 0,
      issueCounts: countIssues(sqlite, agentId),
    },
    recentMemories,
  }
}

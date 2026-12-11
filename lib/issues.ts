import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm"
import { z } from "zod"

import { db as defaultDb, type DB } from "@/db"
import {
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  issues,
  type Issue,
  type IssuePriority,
  type IssueStatus,
} from "@/db/schema"

export { ISSUE_PRIORITIES, ISSUE_STATUSES }
export type { Issue, IssuePriority, IssueStatus }

// New issues are numbered GH-1, GH-2, … in the order they were created.
// Issues made before the switch keep their BOT-n identifiers, and the
// numbering carries on after them so no number is ever reused.
export const ISSUE_PREFIX = "GH"
export const LEGACY_ISSUE_PREFIXES = ["BOT"] as const

const issueFields = {
  title: z
    .string()
    .trim()
    .min(1, "Give the issue a title.")
    .max(200, "Keep it under 200 characters."),
  description: z.string().trim().max(10_000, "Keep it under 10000 characters.").nullish(),
  status: z.enum(ISSUE_STATUSES),
  priority: z.enum(ISSUE_PRIORITIES),
  labels: z.array(z.string().trim().min(1).max(40)).max(20),
  agentId: z.string().min(1).nullish(),
}

export const createIssueSchema = z.object({
  ...issueFields,
  status: issueFields.status.optional(),
  priority: issueFields.priority.optional(),
  labels: issueFields.labels.optional(),
})

export const updateIssueSchema = z.object(issueFields).partial()

export type CreateIssueInput = z.input<typeof createIssueSchema>
export type UpdateIssueInput = z.input<typeof updateIssueSchema>

export type IssueFilter = {
  status?: IssueStatus
  priority?: IssuePriority
  // A bot's id, or null for issues nobody is assigned to
  agentId?: string | null
  // Case-insensitive match on identifier, title or description
  search?: string
}

export function listIssues(filter: IssueFilter = {}, db: DB = defaultDb): Issue[] {
  const where: SQL[] = []
  if (filter.status) where.push(eq(issues.status, filter.status))
  if (filter.priority) where.push(eq(issues.priority, filter.priority))
  if (filter.agentId === null) where.push(isNull(issues.agentId))
  else if (filter.agentId) where.push(eq(issues.agentId, filter.agentId))
  const search = filter.search?.trim().toLowerCase()
  if (search) {
    // instr() rather than LIKE so "%" and "_" in the query match literally
    where.push(
      sql`(instr(lower(${issues.identifier}), ${search}) > 0
        or instr(lower(${issues.title}), ${search}) > 0
        or instr(lower(coalesce(${issues.description}, '')), ${search}) > 0)`
    )
  }
  return db
    .select()
    .from(issues)
    .where(and(...where))
    .orderBy(desc(issues.createdAt), desc(sql`rowid`))
    .all()
}

export function getIssueById(id: string, db: DB = defaultDb): Issue | undefined {
  return db.select().from(issues).where(eq(issues.id, id)).get()
}

export function createIssue(input: CreateIssueInput, db: DB = defaultDb): Issue {
  const values = createIssueSchema.parse(input)
  // Numbering and insert in one transaction so two creates can't share a number
  return db.transaction((tx) => {
    const prefixes = [ISSUE_PREFIX, ...LEGACY_ISSUE_PREFIXES]
    const row = tx
      .select({
        last: sql<
          number | null
        >`max(cast(substr(${issues.identifier}, instr(${issues.identifier}, '-') + 1) as integer))`,
      })
      .from(issues)
      .where(
        sql`substr(${issues.identifier}, 1, instr(${issues.identifier}, '-') - 1) in (${sql.join(
          prefixes.map((prefix) => sql`${prefix}`),
          sql`, `
        )})`
      )
      .get()
    const identifier = `${ISSUE_PREFIX}-${(row?.last ?? 0) + 1}`
    return tx
      .insert(issues)
      .values({ ...values, identifier })
      .returning()
      .get()
  })
}

export function updateIssue(
  id: string,
  input: UpdateIssueInput,
  db: DB = defaultDb
): Issue | undefined {
  const values = updateIssueSchema.parse(input)
  return db
    .update(issues)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(issues.id, id))
    .returning()
    .get()
}

export function deleteIssue(id: string, db: DB = defaultDb): boolean {
  return db.delete(issues).where(eq(issues.id, id)).run().changes > 0
}

export function countIssuesByStatus(db: DB = defaultDb): Record<IssueStatus, number> {
  const counts = Object.fromEntries(ISSUE_STATUSES.map((s) => [s, 0])) as Record<
    IssueStatus,
    number
  >
  const rows = db
    .select({ status: issues.status, count: sql<number>`count(*)` })
    .from(issues)
    .groupBy(issues.status)
    .all()
  for (const row of rows) counts[row.status] = row.count
  return counts
}

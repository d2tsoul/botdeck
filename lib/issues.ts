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
import { emit } from "@/lib/events"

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

/* ─────────────── tasks a model writes into its reply ───────────────
 * A native CLI harness has no issue tools, so it writes a fenced
 * ```ghost-task (or ```ghost-issue) JSON block instead. Ghost saves each
 * task as a real issue and swaps the block for a ```ghost-task-created
 * block that the chat renders as a task card.
 * ────────────────────────────────────────────────────────────────── */

export type GhostTaskDraft = {
  title: string
  description?: string
  priority?: IssuePriority
  status?: IssueStatus
  labels?: string[]
}

// The tag must end the fence line, so ```ghost-task-created never matches
const GHOST_TASK_BLOCK_RE = /```[ \t]*ghost-(?:task|issue)[ \t]*\r?\n([\s\S]*?)```/gi

function normalizeTaskDraft(value: unknown): GhostTaskDraft | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const item = value as Record<string, unknown>
  const title = typeof item.title === "string" ? item.title.trim().slice(0, 200) : ""
  if (!title) return null
  const description =
    typeof item.description === "string" ? item.description.trim().slice(0, 10_000) : ""
  const labels = Array.isArray(item.labels)
    ? [
        ...new Set(
          item.labels
            .filter((label): label is string => typeof label === "string")
            .map((label) => label.trim().slice(0, 40))
            .filter(Boolean)
        ),
      ].slice(0, 20)
    : []
  return {
    title,
    ...(description && { description }),
    priority: (ISSUE_PRIORITIES as readonly unknown[]).includes(item.priority)
      ? (item.priority as IssuePriority)
      : "medium",
    status: (ISSUE_STATUSES as readonly unknown[]).includes(item.status)
      ? (item.status as IssueStatus)
      : "backlog",
    ...(labels.length > 0 && { labels }),
  }
}

export function parseGhostTaskBlocks(text: string): {
  tasks: GhostTaskDraft[]
  blocks: { raw: string; tasks: GhostTaskDraft[] }[]
} {
  const blocks: { raw: string; tasks: GhostTaskDraft[] }[] = []
  for (const match of text.matchAll(GHOST_TASK_BLOCK_RE)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(match[1])
    } catch {
      continue
    }
    const tasks = (Array.isArray(parsed) ? parsed : [parsed])
      .map(normalizeTaskDraft)
      .filter((task): task is GhostTaskDraft => task !== null)
    if (tasks.length > 0) blocks.push({ raw: match[0], tasks })
  }
  return { tasks: blocks.flatMap((block) => block.tasks), blocks }
}

// What a task card shows for an issue
export function issueCardData(issue: Issue) {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    status: issue.status,
    priority: issue.priority,
    labels: issue.labels,
  }
}

export function emitIssueChanged(
  issue: Pick<Issue, "id" | "identifier">,
  action: "created" | "updated" | "deleted"
) {
  emit({
    type: "issues-changed",
    issueId: issue.id,
    identifier: issue.identifier,
    action,
    via: "web",
  })
}

export function createIssuesFromReplyText(
  text: string,
  agentId: string | null,
  db?: DB
): { created: Issue[]; text: string } {
  const created: Issue[] = []
  let result = text
  for (const block of parseGhostTaskBlocks(text).blocks) {
    const made: Issue[] = []
    for (const task of block.tasks) {
      try {
        made.push(createIssue({ ...task, agentId }, db ?? defaultDb))
      } catch (error) {
        console.error("[xiryn] saving a ghost-task block failed:", error)
      }
    }
    if (made.length === 0) continue
    created.push(...made)
    const card = `\`\`\`ghost-task-created\n${JSON.stringify(made.map(issueCardData))}\n\`\`\``
    result = result.replace(block.raw, () => card)
  }
  // Only the app's own database has Issues tabs watching it
  if (!db) for (const issue of created) emitIssueChanged(issue, "created")
  return { created, text: result }
}

import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm"
import { z } from "zod"

import { db as defaultDb, type DB } from "@/db"
import {
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  issueComments,
  issueRelations,
  issues,
  milestones,
  type CommentAuthorType,
  type Issue as IssueRow,
  type IssueComment,
  type IssuePriority,
  type IssueStatus,
} from "@/db/schema"
import { emit } from "@/lib/events"
import { recordIssueEvent, type Conn } from "@/lib/issue-events"

export { ISSUE_PRIORITIES, ISSUE_STATUSES }
export type { CommentAuthorType, IssueComment, IssuePriority, IssueStatus }

// An issue row plus the ids of the issues blocking it
export type Issue = IssueRow & { blockedBy: string[] }

// A milestone or blocker link the request can't use; routes answer 400 with the message
export class IssueLinkError extends Error {}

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
  milestoneId: z.string().min(1).nullish(),
  // Ids of the issues that must be done first; duplicates are dropped
  blockedBy: z
    .array(z.string().min(1))
    .max(50, "An issue can have at most 50 blockers.")
    .transform((ids) => [...new Set(ids)]),
}

export const createIssueSchema = z.object({
  ...issueFields,
  status: issueFields.status.optional(),
  priority: issueFields.priority.optional(),
  labels: issueFields.labels.optional(),
  blockedBy: issueFields.blockedBy.optional(),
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
  // A milestone's id, or null for issues in no milestone
  milestoneId?: string | null
}

// blockedBy for each of the given issues, in one query
function withBlockers(rows: IssueRow[], db: Conn): Issue[] {
  if (rows.length === 0) return []
  const relations =
    rows.length === 1
      ? db
          .select()
          .from(issueRelations)
          .where(eq(issueRelations.issueId, rows[0].id))
          .all()
      : db.select().from(issueRelations).all()
  const byIssue = new Map<string, string[]>()
  for (const { issueId, blockedById } of relations) {
    const list = byIssue.get(issueId)
    if (list) list.push(blockedById)
    else byIssue.set(issueId, [blockedById])
  }
  return rows.map((row) => ({ ...row, blockedBy: byIssue.get(row.id) ?? [] }))
}

// True when making `issueId` blocked by `blockedBy` closes a loop: some
// blocker is (directly or transitively) already blocked by `issueId`.
// Depth-first over issue_relations, following "is blocked by" edges.
export function wouldCreateCycle(
  issueId: string,
  blockedBy: readonly string[],
  db: Conn = defaultDb
): boolean {
  if (blockedBy.includes(issueId)) return true
  const seen = new Set<string>()
  const stack = [...blockedBy]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current === issueId) return true
    if (seen.has(current)) continue
    seen.add(current)
    const next = db
      .select({ id: issueRelations.blockedById })
      .from(issueRelations)
      .where(eq(issueRelations.issueId, current))
      .all()
    for (const { id } of next) if (!seen.has(id)) stack.push(id)
  }
  return false
}

function assertMilestoneExists(milestoneId: string | null | undefined, tx: Conn) {
  if (!milestoneId) return
  const found = tx
    .select({ id: milestones.id })
    .from(milestones)
    .where(eq(milestones.id, milestoneId))
    .get()
  if (!found) throw new IssueLinkError("Milestone does not exist.")
}

// Checks the blockers, then replaces the issue's blocker set and records a
// link.added / link.removed event per change. Runs inside the caller's
// transaction so a refusal writes nothing.
function replaceBlockers(
  issueId: string,
  milestoneId: string | null,
  blockedBy: string[] | undefined,
  tx: Conn
) {
  if (blockedBy === undefined) return
  if (blockedBy.includes(issueId))
    throw new IssueLinkError("An issue can't block itself.")
  if (blockedBy.length > 0) {
    const known = tx
      .select({ id: issues.id })
      .from(issues)
      .where(inArray(issues.id, blockedBy))
      .all()
    if (known.length !== blockedBy.length) {
      throw new IssueLinkError("Blocking issue does not exist.")
    }
    if (wouldCreateCycle(issueId, blockedBy, tx)) {
      throw new IssueLinkError("That link would create a cycle.")
    }
  }
  const before = tx
    .select({ id: issueRelations.blockedById })
    .from(issueRelations)
    .where(eq(issueRelations.issueId, issueId))
    .all()
    .map(({ id }) => id)
  const added = blockedBy.filter((id) => !before.includes(id))
  const removed = before.filter((id) => !blockedBy.includes(id))
  if (removed.length > 0) {
    tx.delete(issueRelations)
      .where(
        and(
          eq(issueRelations.issueId, issueId),
          inArray(issueRelations.blockedById, removed)
        )
      )
      .run()
  }
  if (added.length > 0) {
    tx.insert(issueRelations)
      .values(added.map((blockedById) => ({ issueId, blockedById })))
      .run()
  }
  for (const [type, ids] of [
    ["link.added", added],
    ["link.removed", removed],
  ] as const) {
    for (const blockedById of ids) {
      recordIssueEvent(tx, { type, issueId, milestoneId, data: { blockedById } })
    }
  }
}

// Fields an issue.updated event compares; updatedAt is left out on purpose
const TRACKED_FIELDS = [
  "identifier",
  "title",
  "description",
  "status",
  "priority",
  "labels",
  "agentId",
  "milestoneId",
] as const satisfies readonly (keyof IssueRow)[]

function changedFields(before: IssueRow, after: IssueRow) {
  const changes: Record<string, { from: unknown; to: unknown }> = {}
  for (const field of TRACKED_FIELDS) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
      changes[field] = { from: before[field], to: after[field] }
    }
  }
  return changes
}

export function listIssues(filter: IssueFilter = {}, db: DB = defaultDb): Issue[] {
  const where: SQL[] = []
  if (filter.status) where.push(eq(issues.status, filter.status))
  if (filter.priority) where.push(eq(issues.priority, filter.priority))
  if (filter.agentId === null) where.push(isNull(issues.agentId))
  else if (filter.agentId) where.push(eq(issues.agentId, filter.agentId))
  if (filter.milestoneId === null) where.push(isNull(issues.milestoneId))
  else if (filter.milestoneId) where.push(eq(issues.milestoneId, filter.milestoneId))
  const search = filter.search?.trim().toLowerCase()
  if (search) {
    // instr() rather than LIKE so "%" and "_" in the query match literally
    where.push(
      sql`(instr(lower(${issues.identifier}), ${search}) > 0
        or instr(lower(${issues.title}), ${search}) > 0
        or instr(lower(coalesce(${issues.description}, '')), ${search}) > 0)`
    )
  }
  const rows = db
    .select()
    .from(issues)
    .where(and(...where))
    .orderBy(desc(issues.createdAt), desc(sql`rowid`))
    .all()
  return withBlockers(rows, db)
}

export function getIssueById(id: string, db: DB = defaultDb): Issue | undefined {
  const row = db.select().from(issues).where(eq(issues.id, id)).get()
  return row && withBlockers([row], db)[0]
}

export function createIssue(input: CreateIssueInput, db: DB = defaultDb): Issue {
  const { blockedBy, ...values } = createIssueSchema.parse(input)
  // Numbering, insert and links in one transaction so two creates can't
  // share a number and a refused link writes nothing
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
    assertMilestoneExists(values.milestoneId, tx)
    const created = tx
      .insert(issues)
      .values({ ...values, identifier })
      .returning()
      .get()
    recordIssueEvent(tx, {
      type: "issue.created",
      issueId: created.id,
      milestoneId: created.milestoneId,
      data: {
        identifier: created.identifier,
        title: created.title,
        status: created.status,
        priority: created.priority,
        agentId: created.agentId,
        milestoneId: created.milestoneId,
      },
    })
    replaceBlockers(created.id, created.milestoneId, blockedBy, tx)
    return { ...created, blockedBy: blockedBy ?? [] }
  })
}

export function updateIssue(
  id: string,
  input: UpdateIssueInput,
  db: DB = defaultDb
): Issue | undefined {
  const { blockedBy, ...values } = updateIssueSchema.parse(input)
  return db.transaction((tx) => {
    assertMilestoneExists(values.milestoneId, tx)
    const before = tx.select().from(issues).where(eq(issues.id, id)).get()
    if (!before) return undefined
    const row = tx
      .update(issues)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(issues.id, id))
      .returning()
      .get()
    if (!row) return undefined
    const changes = changedFields(before, row)
    if (Object.keys(changes).length > 0) {
      recordIssueEvent(tx, {
        type: "issue.updated",
        issueId: id,
        milestoneId: row.milestoneId,
        data: { changes },
      })
    }
    replaceBlockers(id, row.milestoneId, blockedBy, tx)
    return withBlockers([row], tx)[0]
  })
}

export function deleteIssue(id: string, db: DB = defaultDb): boolean {
  return db.transaction((tx) => {
    const row = tx.delete(issues).where(eq(issues.id, id)).returning().get()
    if (!row) return false
    recordIssueEvent(tx, {
      type: "issue.deleted",
      issueId: id,
      milestoneId: row.milestoneId,
      data: { identifier: row.identifier },
    })
    return true
  })
}

export const createCommentSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Write a comment.")
    .max(10_000, "Keep it under 10000 characters."),
  // The bot the comment is from; only honoured for orchestrator requests
  agentId: z.string().min(1).optional(),
})

export type CreateCommentInput = z.input<typeof createCommentSchema>

// An issue's comments, oldest first (rowid breaks ties within a millisecond)
export function listIssueComments(issueId: string, db: DB = defaultDb): IssueComment[] {
  return db
    .select()
    .from(issueComments)
    .where(eq(issueComments.issueId, issueId))
    .orderBy(asc(issueComments.createdAt), asc(sql`rowid`))
    .all()
}

// Adds a comment, or returns undefined when the issue doesn't exist. agentId is
// stored only for "agent" comments; an unknown agentId throws a foreign-key error.
export function addIssueComment(
  issueId: string,
  input: CreateCommentInput,
  authorType: CommentAuthorType,
  db: DB = defaultDb
): IssueComment | undefined {
  const { body, agentId } = createCommentSchema.parse(input)
  return db.transaction((tx) => {
    const issue = tx
      .select({ id: issues.id, milestoneId: issues.milestoneId })
      .from(issues)
      .where(eq(issues.id, issueId))
      .get()
    if (!issue) return undefined
    const comment = tx
      .insert(issueComments)
      .values({
        issueId,
        authorType,
        agentId: authorType === "agent" ? (agentId ?? null) : null,
        body,
      })
      .returning()
      .get()
    recordIssueEvent(tx, {
      type: "comment.created",
      issueId,
      milestoneId: issue.milestoneId,
      data: {
        commentId: comment.id,
        authorType: comment.authorType,
        agentId: comment.agentId,
      },
    })
    return comment
  })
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

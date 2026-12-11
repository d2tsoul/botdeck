import { and, desc, eq, notInArray, sql, type SQL } from "drizzle-orm"
import { z } from "zod"

import { db as defaultDb, type DB } from "@/db"
import {
  agents,
  HARNESS_IDS,
  issues,
  threads,
  WORKER_STATUSES,
  workerSessions,
  type HarnessId,
  type IssueStatus,
  type Thread,
  type WorkerSession,
  type WorkerStatus,
} from "@/db/schema"
import { createIssue, getIssueById, updateIssue } from "@/lib/issues"

export { HARNESS_IDS, WORKER_STATUSES }
export type { HarnessId, WorkerSession, WorkerStatus }

// A worker with the issue it is bound to
export type Worker = WorkerSession & {
  issueIdentifier: string | null
  issueTitle: string | null
  issueStatus: IssueStatus | null
}

export type WorkerFilter = { agentId?: string; issueId?: string; status?: WorkerStatus }

// Thrown for input that names an agent or issue that doesn't exist
export class WorkerInputError extends Error {}

const sessionId = z.string().trim().min(1).max(200)

export const createWorkerSchema = z.object({
  agentId: z.string().min(1),
  title: z.string().trim().min(1, "Give the worker a title.").max(200),
  role: z.string().trim().min(1).max(60).optional(),
  harness: z.enum(HARNESS_IDS).optional(),
  issueId: z.string().min(1).nullish(),
  cwd: z.string().trim().min(1).max(1000).nullish(),
  externalSessionId: sessionId.nullish(),
})

export const updateWorkerSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    status: z.enum(WORKER_STATUSES),
    summary: z.string().trim().max(10_000).nullable(),
    externalSessionId: sessionId.nullable(),
    cwd: z.string().trim().min(1).max(1000).nullable(),
  })
  .partial()

export type CreateWorkerInput = z.input<typeof createWorkerSchema>
export type UpdateWorkerInput = z.input<typeof updateWorkerSchema>

const workerThreadIds = (db: DB) =>
  db.select({ id: workerSessions.threadId }).from(workerSessions)

// The agent's one main session: its latest thread that no worker owns
export function ensureCanonicalAgentThread(agentId: string, db: DB = defaultDb): Thread {
  const existing = db
    .select()
    .from(threads)
    .where(and(eq(threads.agentId, agentId), notInArray(threads.id, workerThreadIds(db))))
    .orderBy(desc(threads.activeAt), desc(sql`rowid`))
    .limit(1)
    .get()
  if (existing) return existing
  return db.insert(threads).values({ agentId }).returning().get()
}

function selectWorkers(db: DB, where?: SQL) {
  return db
    .select({
      worker: workerSessions,
      issueIdentifier: issues.identifier,
      issueTitle: issues.title,
      issueStatus: issues.status,
    })
    .from(workerSessions)
    .leftJoin(issues, eq(workerSessions.issueId, issues.id))
    .where(where)
    .orderBy(desc(workerSessions.startedAt), desc(sql`${workerSessions}.rowid`))
    .all()
    .map((row): Worker => ({
      ...row.worker,
      issueIdentifier: row.issueIdentifier,
      issueTitle: row.issueTitle,
      issueStatus: row.issueStatus,
    }))
}

export function listWorkers(filter: WorkerFilter = {}, db: DB = defaultDb): Worker[] {
  const where: SQL[] = []
  if (filter.agentId) where.push(eq(workerSessions.agentId, filter.agentId))
  if (filter.issueId) where.push(eq(workerSessions.issueId, filter.issueId))
  if (filter.status) where.push(eq(workerSessions.status, filter.status))
  return selectWorkers(db, and(...where))
}

export function getWorker(id: string, db: DB = defaultDb): Worker | undefined {
  return selectWorkers(db, eq(workerSessions.id, id))[0]
}

export function getWorkerByThreadId(
  threadId: string,
  db: DB = defaultDb
): Worker | undefined {
  return selectWorkers(db, eq(workerSessions.threadId, threadId))[0]
}

// Spawns a worker: its own thread, bound to the given issue (now in
// progress) or to a new in-progress issue named after it
export function createWorker(input: CreateWorkerInput, db: DB = defaultDb): Worker {
  const values = createWorkerSchema.parse(input)
  const agent = db
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.id, values.agentId))
    .get()
  if (!agent) throw new WorkerInputError("Agent does not exist.")

  let issueId: string
  if (values.issueId) {
    if (!getIssueById(values.issueId, db))
      throw new WorkerInputError("Issue does not exist.")
    issueId = values.issueId
    updateIssue(issueId, { status: "in_progress" }, db)
  } else {
    issueId = createIssue(
      { title: values.title, status: "in_progress", agentId: values.agentId },
      db
    ).id
  }

  const externalSessionId = values.externalSessionId ?? null
  const thread = db
    .insert(threads)
    .values({ agentId: values.agentId, title: values.title, externalSessionId })
    .returning()
    .get()
  const worker = db
    .insert(workerSessions)
    .values({
      agentId: values.agentId,
      threadId: thread.id,
      issueId,
      title: values.title,
      role: values.role,
      harness: values.harness,
      cwd: values.cwd ?? null,
      externalSessionId,
      status: "working",
    })
    .returning()
    .get()
  return getWorker(worker.id, db)!
}

// Ends a worker. A finished worker moves its in-progress issue to review.
export function finishWorker(
  id: string,
  options: { status?: "finished" | "failed"; summary?: string | null } = {},
  db: DB = defaultDb
): Worker | undefined {
  const status = options.status ?? "finished"
  const now = new Date()
  const row = db
    .update(workerSessions)
    .set({
      status,
      finishedAt: now,
      updatedAt: now,
      ...(options.summary !== undefined ? { summary: options.summary } : {}),
    })
    .where(eq(workerSessions.id, id))
    .returning()
    .get()
  if (!row) return undefined
  if (status === "finished" && row.issueId) {
    const issue = getIssueById(row.issueId, db)
    if (issue?.status === "in_progress")
      updateIssue(issue.id, { status: "in_review" }, db)
  }
  return getWorker(id, db)
}

// Fails "working" rows with no live run that were last touched before the
// cutoff (orphaned by a restart, or idle too long), so none stay stuck
export function reconcileStaleWorkers(
  options: { activeThreadIds: ReadonlySet<string>; cutoffMs: number },
  db: DB = defaultDb
): number {
  const stale = db
    .select()
    .from(workerSessions)
    .where(eq(workerSessions.status, "working"))
    .all()
    .filter(
      (row) =>
        !options.activeThreadIds.has(row.threadId) &&
        row.updatedAt.getTime() < options.cutoffMs
    )
  for (const row of stale) {
    finishWorker(
      row.id,
      { status: "failed", summary: row.summary || "Session ended before finishing." },
      db
    )
  }
  return stale.length
}

export function updateWorker(
  id: string,
  patch: UpdateWorkerInput,
  db: DB = defaultDb
): Worker | undefined {
  const { status, ...rest } = updateWorkerSchema.parse(patch)
  const current = getWorker(id, db)
  if (!current) return undefined

  if (Object.keys(rest).length > 0) {
    db.update(workerSessions)
      .set({ ...rest, updatedAt: new Date() })
      .where(eq(workerSessions.id, id))
      .run()
    // Keep the backing thread resumable with the same native session
    if (rest.externalSessionId !== undefined || rest.title !== undefined) {
      db.update(threads)
        .set({
          ...(rest.externalSessionId !== undefined
            ? { externalSessionId: rest.externalSessionId }
            : {}),
          ...(rest.title !== undefined ? { title: rest.title } : {}),
        })
        .where(eq(threads.id, current.threadId))
        .run()
    }
  }

  if (status && status !== current.status) {
    if (status === "working") {
      db.update(workerSessions)
        .set({ status, finishedAt: null, updatedAt: new Date() })
        .where(eq(workerSessions.id, id))
        .run()
    } else {
      return finishWorker(id, { status }, db)
    }
  }
  return getWorker(id, db)
}

// Removes the worker and its backing thread; its issue stays
export function deleteWorker(id: string, db: DB = defaultDb): boolean {
  const row = db
    .delete(workerSessions)
    .where(eq(workerSessions.id, id))
    .returning({ threadId: workerSessions.threadId })
    .get()
  if (!row) return false
  db.delete(threads).where(eq(threads.id, row.threadId)).run()
  return true
}

export function formatZodError(error: z.ZodError): string {
  return (
    error.issues
      .map((issue) =>
        issue.path.length > 0
          ? `${issue.path.join(".")}: ${issue.message}`
          : issue.message
      )
      .join("; ") || "Invalid request."
  )
}

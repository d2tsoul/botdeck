import { and, desc, eq, isNull, notInArray, sql, type SQL } from "drizzle-orm"
import { nanoid } from "nanoid"
import { z } from "zod"

import { db as defaultDb, type DB } from "@/db"
import {
  agents,
  HARNESS_IDS,
  issues,
  messages,
  threads,
  WORKER_SOURCES,
  WORKER_STATUSES,
  workerSessions,
  type HarnessId,
  type IssueStatus,
  type Thread,
  type WorkerSession,
  type WorkerSource,
  type WorkerStatus,
} from "@/db/schema"
import { parseHarnessStreamLine } from "@/lib/harnesses/runner"
import { createIssue, getIssueById, updateIssue } from "@/lib/issues"

export { HARNESS_IDS, WORKER_SOURCES, WORKER_STATUSES }
export type { HarnessId, WorkerSession, WorkerSource, WorkerStatus }

// An orchestrator worker that sends nothing for this long shows as lost
export const ORCHESTRATOR_LOST_MS = 600_000

// A worker with the issue it is bound to
export type Worker = WorkerSession & {
  issueIdentifier: string | null
  issueTitle: string | null
  issueStatus: IssueStatus | null
  lost: boolean
}

export function isWorkerLost(
  worker: Pick<WorkerSession, "source" | "status" | "updatedAt">,
  now = Date.now()
): boolean {
  return (
    worker.source === "orchestrator" &&
    worker.status === "working" &&
    now - worker.updatedAt.getTime() > ORCHESTRATOR_LOST_MS
  )
}

export type WorkerFilter = {
  agentId?: string
  issueId?: string
  status?: WorkerStatus
  source?: WorkerSource
}

// Thrown for input that names an agent or issue that doesn't exist
export class WorkerInputError extends Error {}

const sessionId = z.string().trim().min(1).max(200)

export const createWorkerSchema = z.object({
  // Optional only for orchestrator workers, which fall back to the issue's agent
  agentId: z.string().min(1).optional(),
  source: z.enum(WORKER_SOURCES).optional(),
  // An issue identifier such as GHO-227, instead of issueId
  issueKey: z.string().trim().min(1).max(50).optional(),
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

// The database or a transaction on it
type Queryable = Pick<DB, "select" | "insert">

const workerThreadIds = (db: Queryable) =>
  db.select({ id: workerSessions.threadId }).from(workerSessions)

// The one ongoing chat of an agent or a squad: its latest thread that no
// worker owns and that was not merged into another
function ensureCanonicalThread(
  owner: { agentId: string } | { squadId: string },
  db: Queryable
): Thread {
  const ownedBy =
    "agentId" in owner
      ? eq(threads.agentId, owner.agentId)
      : and(eq(threads.squadId, owner.squadId), isNull(threads.agentId))
  const existing = db
    .select()
    .from(threads)
    .where(
      and(
        ownedBy,
        isNull(threads.mergedIntoThreadId),
        notInArray(threads.id, workerThreadIds(db))
      )
    )
    .orderBy(desc(threads.activeAt), desc(sql`rowid`))
    .limit(1)
    .get()
  if (existing) return existing
  return db.insert(threads).values(owner).returning().get()
}

export function ensureCanonicalAgentThread(
  agentId: string,
  db: Queryable = defaultDb
): Thread {
  return ensureCanonicalThread({ agentId }, db)
}

export function ensureCanonicalSquadThread(
  squadId: string,
  db: Queryable = defaultDb
): Thread {
  return ensureCanonicalThread({ squadId }, db)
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
      lost: isWorkerLost(row.worker),
    }))
}

export function listWorkers(filter: WorkerFilter = {}, db: DB = defaultDb): Worker[] {
  const where: SQL[] = []
  if (filter.agentId) where.push(eq(workerSessions.agentId, filter.agentId))
  if (filter.issueId) where.push(eq(workerSessions.issueId, filter.issueId))
  if (filter.status) where.push(eq(workerSessions.status, filter.status))
  if (filter.source) where.push(eq(workerSessions.source, filter.source))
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
  const source = values.source ?? "ghost"

  let issue: { id: string; agentId: string | null } | undefined
  if (values.issueKey) {
    issue = db
      .select({ id: issues.id, agentId: issues.agentId })
      .from(issues)
      .where(eq(issues.identifier, values.issueKey.toUpperCase()))
      .get()
    if (!issue) throw new WorkerInputError(`Issue ${values.issueKey} does not exist.`)
  } else if (values.issueId) {
    issue = getIssueById(values.issueId, db)
    if (!issue) throw new WorkerInputError("Issue does not exist.")
  }

  const agentId =
    values.agentId ?? (source === "orchestrator" ? issue?.agentId : undefined)
  if (!agentId) {
    throw new WorkerInputError(
      source === "orchestrator"
        ? "agentId is required when the issue has no agent."
        : "agentId is required."
    )
  }
  const agent = db
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.id, agentId))
    .get()
  if (!agent) throw new WorkerInputError("Agent does not exist.")

  let issueId: string
  if (issue) {
    issueId = issue.id
    updateIssue(issueId, { status: "in_progress" }, db)
  } else {
    issueId = createIssue({ title: values.title, status: "in_progress", agentId }, db).id
  }

  const externalSessionId = values.externalSessionId ?? null
  const thread = db
    .insert(threads)
    .values({ agentId, title: values.title, externalSessionId })
    .returning()
    .get()
  const worker = db
    .insert(workerSessions)
    .values({
      agentId,
      source,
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
// cutoff (orphaned by a restart, or idle too long), so none stay stuck.
// Orchestrator rows never have a run in Ghost; they show as lost instead.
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
        row.source !== "orchestrator" &&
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

export const workerEventsSchema = z
  .object({
    lines: z.array(z.string().max(1_000_000, "Each line must be 1MB or less.")).max(500),
    status: z.enum(["finished", "failed"]),
    summary: z.string().trim().max(10_000),
  })
  .partial()

export type WorkerEventsInput = z.infer<typeof workerEventsSchema>

export type WorkerEventsResult =
  | { ok: true; worker: Worker; saved: number }
  | { ok: false; status: 404 | 409; error: string }

// Takes one batch of an orchestrator worker's stream-json output: its text
// becomes one assistant message on the worker's thread, a session id is kept
// for resuming, and a status ends the worker. Malformed lines are skipped.
export function appendWorkerEvents(
  id: string,
  input: WorkerEventsInput,
  db: DB = defaultDb
): WorkerEventsResult {
  const worker = getWorker(id, db)
  if (!worker) return { ok: false, status: 404, error: "Worker not found." }
  if (worker.source !== "orchestrator")
    return { ok: false, status: 409, error: "Only orchestrator workers take events." }
  if (worker.status !== "working")
    return { ok: false, status: 409, error: "This worker has already ended." }

  let text = ""
  let sessionId: string | null = null
  for (const line of input.lines ?? []) {
    for (const event of parseHarnessStreamLine(worker.harness, line)) {
      if (event.type === "text") text += event.delta
      else if (event.type === "session") sessionId = event.sessionId
    }
  }

  const now = new Date()
  let saved = 0
  if (text) {
    db.insert(messages)
      .values({
        id: nanoid(),
        threadId: worker.threadId,
        role: "assistant",
        parts: [{ type: "text", text }],
        createdAt: now,
      })
      .run()
    db.update(threads).set({ activeAt: now }).where(eq(threads.id, worker.threadId)).run()
    saved = 1
  }
  if (sessionId && sessionId !== worker.externalSessionId)
    updateWorker(id, { externalSessionId: sessionId }, db)
  db.update(workerSessions).set({ updatedAt: now }).where(eq(workerSessions.id, id)).run()

  const result = input.status
    ? finishWorker(id, { status: input.status, summary: input.summary }, db)
    : getWorker(id, db)
  return { ok: true, worker: result!, saved }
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

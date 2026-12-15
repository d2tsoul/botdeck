import { asc, gt, lt } from "drizzle-orm"

import { db as defaultDb, type DB } from "@/db"
import { issueEvents } from "@/db/schema"

// The app's database or an open transaction on it
export type Conn = DB | Parameters<Parameters<DB["transaction"]>[0]>[0]

export const ISSUE_EVENT_TYPES = [
  "issue.created",
  "issue.updated",
  "issue.deleted",
  "comment.created",
  "milestone.created",
  "link.added",
  "link.removed",
] as const
export type IssueEventType = (typeof ISSUE_EVENT_TYPES)[number]

export type IssueEvent = {
  seq: number
  type: IssueEventType
  issueId: string | null
  milestoneId: string | null
  data: Record<string, unknown>
  createdAt: Date
}

export const ISSUE_EVENTS_DEFAULT_LIMIT = 500
export const ISSUE_EVENTS_MAX_LIMIT = 1000
export const ISSUE_EVENT_RETENTION_MS = 30 * 24 * 60 * 60_000

// Appends one event. Call it with the transaction that makes the change, so
// the event and the change commit (or roll back) together.
export function recordIssueEvent(
  tx: Conn,
  event: {
    type: IssueEventType
    issueId?: string | null
    milestoneId?: string | null
    data: Record<string, unknown>
  }
) {
  tx.insert(issueEvents)
    .values({
      type: event.type,
      issueId: event.issueId ?? null,
      milestoneId: event.milestoneId ?? null,
      data: event.data,
    })
    .run()
}

// Events with seq > after, oldest first
export function listIssueEvents(
  after = 0,
  limit = ISSUE_EVENTS_DEFAULT_LIMIT,
  db: DB = defaultDb
): IssueEvent[] {
  return db
    .select()
    .from(issueEvents)
    .where(gt(issueEvents.seq, after))
    .orderBy(asc(issueEvents.seq))
    .limit(limit)
    .all() as IssueEvent[]
}

// Deletes events older than 30 days; AUTOINCREMENT means no seq is reused
export function pruneIssueEvents(now: number = Date.now(), db: DB = defaultDb): number {
  return db
    .delete(issueEvents)
    .where(lt(issueEvents.createdAt, new Date(now - ISSUE_EVENT_RETENTION_MS)))
    .run().changes
}

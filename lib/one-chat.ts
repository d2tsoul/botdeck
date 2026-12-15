import { asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm"

import type { DB } from "@/db"
import { messages, routines, threads, workerSessions, type Thread } from "@/db/schema"

// Each bot and each squad keeps one ongoing chat. Older installs had many
// threads per owner; this folds them into the newest one, once, at startup.
// Nothing is deleted: moved messages remember where they came from and the
// old thread rows stay, marked as merged, so `unmergeOneChat` can undo it.

export const THREAD_DIVIDER_PART = "data-thread-divider"

export type ThreadDividerData = { title: string | null; startedAt: string }

const dividerId = (threadId: string) => `divider-${threadId}`

// A merged-in divider marking where an old thread started
export function isThreadDivider(message: { metadata?: unknown }) {
  const metadata = message.metadata as Record<string, unknown> | null | undefined
  return metadata?.threadDivider === true
}

// A message folded into a compaction summary: kept on screen, left out of
// what the model reads
export function isCompacted(message: { metadata?: unknown }) {
  const metadata = message.metadata as Record<string, unknown> | null | undefined
  return typeof metadata?.compactedInto === "string"
}

function ownerKey(thread: Pick<Thread, "agentId" | "squadId">) {
  if (thread.agentId) return `a:${thread.agentId}`
  if (thread.squadId) return `s:${thread.squadId}`
  return null
}

export function mergeIntoOneChat(db: DB) {
  return db.transaction((tx) => {
    const workerThreads = tx
      .select({ id: workerSessions.threadId })
      .from(workerSessions)
      .all()
      .map((row) => row.id)
    const candidates = tx
      .select()
      .from(threads)
      .where(isNull(threads.mergedIntoThreadId))
      .orderBy(desc(threads.activeAt), desc(sql`rowid`))
      .all()
      .filter((thread) => !workerThreads.includes(thread.id))

    const byOwner = new Map<string, Thread[]>()
    for (const thread of candidates) {
      const key = ownerKey(thread)
      if (!key) continue
      byOwner.set(key, [...(byOwner.get(key) ?? []), thread])
    }

    let merged = 0
    for (const owned of byOwner.values()) {
      if (owned.length < 2) continue
      // Newest first, so the first one is the chat that stays
      const [kept, ...others] = owned
      const otherIds = others.map((thread) => thread.id)

      for (const thread of owned) {
        const first = tx
          .select({ createdAt: messages.createdAt })
          .from(messages)
          .where(eq(messages.threadId, thread.id))
          .orderBy(asc(messages.createdAt))
          .limit(1)
          .get()
        if (!first) continue
        const data: ThreadDividerData = {
          title: thread.title,
          startedAt: thread.createdAt.toISOString(),
        }
        tx.insert(messages)
          .values({
            id: dividerId(thread.id),
            threadId: kept.id,
            role: "system",
            parts: [{ type: THREAD_DIVIDER_PART, data }],
            metadata: { threadDivider: true },
            originalThreadId: thread.id,
            createdAt: new Date(first.createdAt.getTime() - 1),
          })
          .onConflictDoNothing()
          .run()
      }

      tx.update(messages)
        .set({ threadId: kept.id, originalThreadId: sql`${messages.threadId}` })
        .where(inArray(messages.threadId, otherIds))
        .run()
      tx.update(threads)
        .set({ mergedIntoThreadId: kept.id })
        .where(inArray(threads.id, otherIds))
        .run()
      tx.update(routines)
        .set({ threadId: kept.id })
        .where(inArray(routines.threadId, otherIds))
        .run()
      merged += others.length
    }
    return { merged }
  })
}

// Puts every message back in the thread it came from
export function unmergeOneChat(db: DB) {
  return db.transaction((tx) => {
    tx.delete(messages)
      .where(sql`json_extract(${messages.metadata}, '$.threadDivider') = 1`)
      .run()
    tx.update(messages)
      .set({ threadId: sql`${messages.originalThreadId}`, originalThreadId: null })
      .where(isNotNull(messages.originalThreadId))
      .run()
    const restored = tx
      .update(threads)
      .set({ mergedIntoThreadId: null })
      .where(isNotNull(threads.mergedIntoThreadId))
      .run().changes
    return { restored }
  })
}

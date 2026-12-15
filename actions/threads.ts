"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/db"
import { threads } from "@/db/schema"
import {
  loadMessages,
  MESSAGE_PAGE_SIZE,
  stopRun,
  stopRunAndWait,
} from "@/lib/agent/runtime"

// Settings → Data → Clear all threads. Agents and their memory stay.
export async function clearAllThreads() {
  const all = db.select({ id: threads.id }).from(threads).all()
  await Promise.all(all.map((thread) => stopRunAndWait(thread.id)))
  const removed = db.delete(threads).run().changes
  revalidatePath("/", "layout")
  return { removed }
}

// What's saved in a thread, for a page catching up with a turn that started
// elsewhere (Telegram, an answered request)
export async function threadMessages(threadId: string) {
  return loadMessages(z.string().min(1).parse(threadId))
}

// The page of messages before `beforeId`, for a long chat scrolled to the top
export async function olderMessages(threadId: string, beforeId: string) {
  return loadMessages(z.string().min(1).parse(threadId), {
    beforeId: z.string().min(1).parse(beforeId),
    limit: MESSAGE_PAGE_SIZE,
  })
}

// The pages showing one thread. A title or message change only touches these,
// so normal chat turns never invalidate the whole workspace shell (layout);
// only creating, deleting or clearing threads does.
function threadPaths(thread: {
  id: string
  agentId: string | null
  squadId: string | null
}): string[] {
  const owner = thread.agentId
    ? `/a/${encodeURIComponent(thread.agentId)}`
    : thread.squadId
      ? `/s/${encodeURIComponent(thread.squadId)}`
      : null
  return owner ? [owner, `${owner}/${encodeURIComponent(thread.id)}`] : []
}

export async function renameThread(threadId: string, title: string) {
  const value = z.string().trim().min(1).max(80).parse(title)
  const thread = db
    .update(threads)
    .set({ title: value })
    .where(eq(threads.id, threadId))
    .returning({ id: threads.id, agentId: threads.agentId, squadId: threads.squadId })
    .get()
  if (!thread) return
  for (const path of threadPaths(thread)) revalidatePath(path)
}

export async function deleteThread(threadId: string) {
  stopRun(threadId)
  db.delete(threads).where(eq(threads.id, threadId)).run()
  revalidatePath("/", "layout")
}

export async function stopThread(threadId: string) {
  return stopRun(threadId)
}

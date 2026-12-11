"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/db"
import { agents, squads, threads } from "@/db/schema"
import { loadMessages, stopRun, stopRunAndWait } from "@/lib/agent/runtime"

export async function createThread(owner: { agentId?: string; squadId?: string }) {
  if (owner.agentId) {
    const agent = db
      .select({ id: agents.id })
      .from(agents)
      .where(eq(agents.id, owner.agentId))
      .get()
    if (!agent) throw new Error("Agent not found")
  } else if (owner.squadId) {
    const squad = db
      .select({ id: squads.id })
      .from(squads)
      .where(eq(squads.id, owner.squadId))
      .get()
    if (!squad) throw new Error("Squad not found")
  } else {
    throw new Error("A thread belongs to an agent or a squad")
  }

  const [thread] = db
    .insert(threads)
    .values({ agentId: owner.agentId ?? null, squadId: owner.squadId ?? null })
    .returning({ id: threads.id })
    .all()
  revalidatePath("/", "layout")
  return thread.id
}

// A new conversation with one bot. Its memory comes along: bot memory is
// shared across all of a bot's threads.
export async function createAgentThread(agentId: string) {
  return createThread({ agentId: z.string().min(1).parse(agentId) })
}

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

// Swipe left on a thread: hide it from Threads under "Archived (N)"
export async function archiveThread(threadId: string) {
  setArchived(threadId, new Date())
}

export async function unarchiveThread(threadId: string) {
  setArchived(threadId, null)
}

function setArchived(threadId: string, archivedAt: Date | null) {
  db.update(threads)
    .set({ archivedAt })
    .where(eq(threads.id, z.string().min(1).parse(threadId)))
    .run()
  revalidatePath("/", "layout")
}

export async function stopThread(threadId: string) {
  return stopRun(threadId)
}

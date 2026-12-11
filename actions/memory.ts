"use server"

import { and, eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"

import { db } from "@/db"
import { memories, memoryInputSchema } from "@/db/schema"
import { listSharedMemories } from "@/lib/agent/instructions"
import { getMemories } from "@/queries/workspace"

// Two levels, both kept only in Xiryn's own database:
// a bot's private memory (every thread of that bot sees it) and the shared
// memory every bot in this app sees.

/* ─────────────────────────── bot memory ─────────────────────────── */

export async function listMemories(agentId: string) {
  return getMemories(agentId)
}

export async function addMemory(agentId: string, content: string) {
  const data = memoryInputSchema.parse({ content })
  db.insert(memories).values({ agentId, scope: "bot", content: data.content }).run()
  revalidatePath("/", "layout")
  return getMemories(agentId)
}

export async function deleteMemory(agentId: string, memoryId: string) {
  db.delete(memories)
    .where(
      and(
        eq(memories.id, memoryId),
        eq(memories.scope, "bot"),
        eq(memories.agentId, agentId)
      )
    )
    .run()
  revalidatePath("/", "layout")
  return getMemories(agentId)
}

export async function clearMemories(agentId: string) {
  db.delete(memories)
    .where(and(eq(memories.scope, "bot"), eq(memories.agentId, agentId)))
    .run()
  revalidatePath("/", "layout")
  return getMemories(agentId)
}

/* ────────────────────────── shared memory ───────────────────────── */

// Newest first, like a bot's own memory
const sharedNewestFirst = () => listSharedMemories().reverse()

export async function listSharedMemory() {
  return sharedNewestFirst()
}

export async function addSharedMemory(content: string) {
  const data = memoryInputSchema.parse({ content })
  db.insert(memories)
    .values({ agentId: null, scope: "shared", content: data.content })
    .run()
  revalidatePath("/", "layout")
  return sharedNewestFirst()
}

export async function deleteSharedMemory(memoryId: string) {
  db.delete(memories)
    .where(and(eq(memories.id, memoryId), eq(memories.scope, "shared")))
    .run()
  revalidatePath("/", "layout")
  return sharedNewestFirst()
}

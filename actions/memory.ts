"use server"

import { and, eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/db"
import {
  memories,
  MEMORY_ORIGINS,
  MEMORY_SCOPES,
  memoryInputSchema,
  messages,
} from "@/db/schema"
import { getMemories, getMemoryById, getSharedMemories } from "@/queries/workspace"

// Two levels, both kept only in Xiryn's own database:
// a bot's private memory (every thread of that bot sees it) and the shared
// memory every bot in this app sees.

const restoreMemorySchema = z.object({
  id: z.string().min(1),
  agentId: z.string().nullable(),
  scope: z.enum(MEMORY_SCOPES),
  content: memoryInputSchema.shape.content,
  createdAt: z.coerce.date(),
  origin: z.enum(MEMORY_ORIGINS),
  sourceMessageId: z.string().nullable().optional(),
})

export type RestoreMemoryInput = z.input<typeof restoreMemorySchema>

/* ─────────────────────────── bot memory ─────────────────────────── */

export async function listMemories(agentId: string) {
  return getMemories(agentId)
}

export async function addMemory(agentId: string, content: string) {
  const data = memoryInputSchema.parse({ content })
  db.insert(memories)
    .values({
      agentId,
      scope: "bot",
      content: data.content,
      origin: "owner",
      sourceMessageId: null,
    })
    .run()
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

export async function listSharedMemory() {
  return getSharedMemories()
}

export async function addSharedMemory(content: string) {
  const data = memoryInputSchema.parse({ content })
  db.insert(memories)
    .values({
      agentId: null,
      scope: "shared",
      content: data.content,
      origin: "owner",
      sourceMessageId: null,
    })
    .run()
  revalidatePath("/", "layout")
  return getSharedMemories()
}

export async function deleteSharedMemory(memoryId: string) {
  db.delete(memories)
    .where(and(eq(memories.id, memoryId), eq(memories.scope, "shared")))
    .run()
  revalidatePath("/", "layout")
  return getSharedMemories()
}

/* ──────────────────────── edit & undo restore ───────────────────── */

export async function updateMemory(memoryId: string, content: string) {
  const data = memoryInputSchema.parse({ content })
  db.update(memories)
    .set({ content: data.content })
    .where(eq(memories.id, memoryId))
    .run()
  revalidatePath("/", "layout")
  return getMemoryById(memoryId)
}

export async function restoreMemory(row: RestoreMemoryInput) {
  const data = restoreMemorySchema.parse(row)
  // Keep the source link when its message still exists; drop it cleanly otherwise
  const sourceMessageId =
    data.sourceMessageId &&
    db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.id, data.sourceMessageId))
      .get()
      ? data.sourceMessageId
      : null

  db.insert(memories)
    .values({
      id: data.id,
      agentId: data.scope === "shared" ? null : data.agentId,
      scope: data.scope,
      content: data.content,
      createdAt: data.createdAt,
      origin: data.origin,
      sourceMessageId,
    })
    .onConflictDoNothing()
    .run()
  revalidatePath("/", "layout")
  return getMemoryById(data.id)
}

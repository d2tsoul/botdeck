import { and, eq } from "drizzle-orm"

import { db, type DB } from "@/db"
import {
  memories,
  memoryInputSchema,
  type Memory,
  type MemoryOrigin,
  type MemoryTier,
} from "@/db/schema"

export type InsertBotMemoryInput = {
  agentId: string
  content: string
  origin?: MemoryOrigin
  sourceMessageId?: string | null
  tier?: MemoryTier
}

export function insertBotMemory(input: InsertBotMemoryInput, database: DB = db): Memory {
  const data = memoryInputSchema.parse({ content: input.content })
  return database
    .insert(memories)
    .values({
      agentId: input.agentId,
      scope: "bot",
      content: data.content,
      origin: input.origin ?? "bot",
      sourceMessageId: input.sourceMessageId ?? null,
      tier: input.tier ?? "essential",
    })
    .returning()
    .get()
}

export type UpdateMemoryOptions = {
  agentId?: string
  sourceMessageId?: string | null
  tier?: MemoryTier
}

export function updateMemoryContent(
  memoryId: string,
  content: string,
  options: UpdateMemoryOptions = {},
  database: DB = db
): Memory | null {
  const data = memoryInputSchema.parse({ content })
  const where =
    options.agentId !== undefined
      ? and(
          eq(memories.id, memoryId),
          eq(memories.scope, "bot"),
          eq(memories.agentId, options.agentId)
        )
      : eq(memories.id, memoryId)
  const set = {
    content: data.content,
    ...(options.sourceMessageId !== undefined
      ? { sourceMessageId: options.sourceMessageId }
      : {}),
    ...(options.tier !== undefined ? { tier: options.tier } : {}),
  }
  return database.update(memories).set(set).where(where).returning().get() ?? null
}

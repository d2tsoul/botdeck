import { asc, eq, inArray, sql } from "drizzle-orm"
import { nanoid } from "nanoid"

import { db, type DB } from "@/db"
import {
  agents,
  memories,
  messages,
  squadMembers,
  threads,
  type Agent,
  type MessageRow,
} from "@/db/schema"
import { listBotMemories, listSharedMemories } from "@/lib/agent/instructions"

export const CONTEXT_LIMIT = 200_000
export const COMPACT_KEEP_RECENT = 4

export type ContextBreakdown = {
  chat: number
  files: number
  tools: number
  system: number
  memory: number
}

export type ThreadContextSnapshot = {
  threadId: string
  limit: number
  total: number
  breakdown: ContextBreakdown
  messageCount: number
  canCompact: boolean
}

export type CompactContextResult = ThreadContextSnapshot & {
  compacted: boolean
  removedCount: number
  keptCount: number
  summaryId: string | null
}

// Fast, deterministic ~4 chars/token heuristic for local context accounting
export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0
  const trimmed = text.trim()
  if (!trimmed) return 0
  return Math.max(1, Math.ceil(trimmed.length / 4))
}

function estimatePartTokens(
  part: unknown,
  acc: Pick<ContextBreakdown, "chat" | "files" | "tools">
): void {
  if (!part || typeof part !== "object") return
  const record = part as Record<string, unknown>
  const type = typeof record.type === "string" ? record.type : ""

  if (type === "text" || type === "reasoning") {
    if (typeof record.text === "string") {
      acc.chat += estimateTokens(record.text)
    }
    return
  }

  if (type === "file") {
    const mediaType = typeof record.mediaType === "string" ? record.mediaType : ""
    const filename = typeof record.filename === "string" ? record.filename : ""
    const url = typeof record.url === "string" ? record.url : ""
    if (mediaType.startsWith("image/")) {
      // Vision models budget roughly ~1.2k–1.6k tokens per attached/generated image
      acc.files += 1_400 + estimateTokens(filename)
    } else if (url.startsWith("data:")) {
      // Cap inline base64 payloads so one file doesn't overflow the meter artificially
      acc.files += Math.min(24_000, Math.max(256, Math.ceil(url.length / 16)))
    } else {
      acc.files += Math.max(256, estimateTokens(filename) + estimateTokens(url))
    }
    return
  }

  if (type.startsWith("tool-")) {
    const serialized = JSON.stringify({
      type,
      input: record.input,
      output: record.output,
      errorText: record.errorText,
    })
    acc.tools += estimateTokens(serialized)
  }
}

function resolveThreadAgent(
  thread: typeof threads.$inferSelect,
  database: DB
): Agent | null {
  if (thread.agentId) {
    return (
      database.select().from(agents).where(eq(agents.id, thread.agentId)).get() ?? null
    )
  }
  if (thread.squadId) {
    const firstMember = database
      .select({ agentId: squadMembers.agentId })
      .from(squadMembers)
      .where(eq(squadMembers.squadId, thread.squadId))
      .orderBy(asc(squadMembers.position))
      .get()
    if (firstMember) {
      return (
        database.select().from(agents).where(eq(agents.id, firstMember.agentId)).get() ??
        null
      )
    }
  }
  return null
}

function loadThreadMessages(threadId: string, database: DB): MessageRow[] {
  return database
    .select()
    .from(messages)
    .where(eq(messages.threadId, threadId))
    .orderBy(asc(messages.createdAt), asc(sql`rowid`))
    .all()
}

export function computeThreadContext(
  threadId: string,
  database: DB = db
): ThreadContextSnapshot | null {
  const thread = database.select().from(threads).where(eq(threads.id, threadId)).get()
  if (!thread) return null

  const rows = loadThreadMessages(threadId, database)
  const agent = resolveThreadAgent(thread, database)

  const breakdown: ContextBreakdown = {
    chat: 0,
    files: 0,
    tools: 0,
    system: 0,
    memory: 0,
  }

  // System instructions: base Ghost prompt + agent identity & standing orders
  if (agent) {
    const basePromptOverhead = 320
    breakdown.system +=
      basePromptOverhead +
      estimateTokens(agent.name) +
      estimateTokens(agent.role) +
      estimateTokens(agent.instructions)
  }

  // 2-level Ghost memories (private bot memories + workspace shared memories)
  const botNotes = agent ? listBotMemories(agent.id, database) : []
  const sharedNotes = listSharedMemories(database)
  for (const note of botNotes) {
    breakdown.memory += estimateTokens(note.content) + 6
  }
  for (const note of sharedNotes) {
    breakdown.memory += estimateTokens(note.content) + 6
  }

  // Thread messages: chat, files, tools, and any inline system messages
  for (const row of rows) {
    const parts = Array.isArray(row.parts) ? row.parts : []
    if (row.role === "system") {
      for (const part of parts) {
        if (
          part &&
          typeof part === "object" &&
          typeof (part as { text?: unknown }).text === "string"
        ) {
          breakdown.system += estimateTokens((part as { text: string }).text)
        }
      }
      continue
    }

    for (const part of parts) {
      estimatePartTokens(part, breakdown)
    }
  }

  const total =
    breakdown.chat +
    breakdown.files +
    breakdown.tools +
    breakdown.system +
    breakdown.memory

  return {
    threadId,
    limit: CONTEXT_LIMIT,
    total,
    breakdown,
    messageCount: rows.length,
    canCompact: rows.length > COMPACT_KEEP_RECENT,
  }
}

function extractMessageText(row: MessageRow): string {
  const parts = Array.isArray(row.parts) ? row.parts : []
  const chunks: string[] = []
  for (const part of parts) {
    if (!part || typeof part !== "object") continue
    const rec = part as Record<string, unknown>
    if (rec.type === "text" && typeof rec.text === "string" && rec.text.trim()) {
      chunks.push(rec.text.trim())
    } else if (rec.type === "file" && typeof rec.filename === "string") {
      chunks.push(`[file: ${rec.filename}]`)
    } else if (typeof rec.type === "string" && rec.type.startsWith("tool-")) {
      chunks.push(`[tool: ${rec.type.slice("tool-".length)}]`)
    }
  }
  return chunks.join(" ").replace(/\s+/g, " ").trim()
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

function buildCompactSummary(older: MessageRow[]): {
  checkpointText: string
  memoryNote: string
} {
  const highlights: string[] = []
  const maxHighlights = 4
  const step = Math.max(1, Math.floor(older.length / maxHighlights))

  for (let i = 0; i < older.length && highlights.length < maxHighlights; i += step) {
    const row = older[i]
    const text = extractMessageText(row)
    if (!text) continue
    const speaker = row.role === "user" ? "User" : "Assistant"
    highlights.push(`- ${speaker}: ${clip(text, 90)}`)
  }

  const header = `Compacted ${older.length} earlier messages into a checkpoint:`
  const body =
    highlights.length > 0
      ? highlights.join("\n")
      : "- Earlier conversation turns were condensed."

  const checkpointText = clip(`${header}\n${body}`, 480)
  const memoryNote = clip(
    `Compacted thread checkpoint (${older.length} turns): ${highlights
      .map((line) => line.replace(/^- /, ""))
      .join(" | ")}`,
    220
  )

  return { checkpointText, memoryNote }
}

export function compactThreadContext(
  threadId: string,
  database: DB = db
): CompactContextResult | null {
  const thread = database.select().from(threads).where(eq(threads.id, threadId)).get()
  if (!thread) return null

  const rows = loadThreadMessages(threadId, database)
  if (rows.length <= COMPACT_KEEP_RECENT) {
    const current = computeThreadContext(threadId, database)!
    return {
      ...current,
      compacted: false,
      removedCount: 0,
      keptCount: rows.length,
      summaryId: null,
    }
  }

  const splitAt = rows.length - COMPACT_KEEP_RECENT
  const older = rows.slice(0, splitAt)
  const recent = rows.slice(splitAt)
  const olderIds = older.map((r) => r.id)

  const { checkpointText, memoryNote } = buildCompactSummary(older)
  const summaryId = `cmp_${nanoid(10)}`
  const oldestKeptTime = recent[0]?.createdAt?.getTime() ?? Date.now()
  const checkpointTime = new Date(Math.max(0, oldestKeptTime - 1000))

  database.transaction((tx) => {
    tx.delete(messages).where(inArray(messages.id, olderIds)).run()

    tx.insert(messages)
      .values({
        id: summaryId,
        threadId,
        role: "assistant",
        parts: [{ type: "text", text: checkpointText }],
        metadata: {
          compacted: true,
          compactedCount: older.length,
          ...(thread.agentId ? { agentId: thread.agentId } : {}),
        },
        createdAt: checkpointTime,
      })
      .run()

    if (thread.agentId) {
      tx.insert(memories)
        .values({
          agentId: thread.agentId,
          scope: "bot",
          content: memoryNote,
        })
        .run()
    }

    tx.update(threads).set({ activeAt: new Date() }).where(eq(threads.id, threadId)).run()
  })

  const updated = computeThreadContext(threadId, database)!
  return {
    ...updated,
    compacted: true,
    removedCount: older.length,
    keptCount: recent.length,
    summaryId,
  }
}

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ threadId: string }> }
) {
  const { threadId } = await ctx.params
  const snapshot = computeThreadContext(threadId)
  if (!snapshot) {
    return Response.json({ error: "Thread not found." }, { status: 404 })
  }
  return Response.json(snapshot, {
    headers: { "Cache-Control": "no-store" },
  })
}

export async function POST(
  _request: Request,
  ctx: { params: Promise<{ threadId: string }> }
) {
  const { threadId } = await ctx.params
  const result = compactThreadContext(threadId)
  if (!result) {
    return Response.json({ error: "Thread not found." }, { status: 404 })
  }
  return Response.json(result, {
    headers: { "Cache-Control": "no-store" },
  })
}

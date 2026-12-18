import { asc, eq, sql } from "drizzle-orm"

import { db, type DB } from "@/db"
import { messages, type MessageRow } from "@/db/schema"
import { isThreadDivider } from "@/lib/one-chat"
import { buildFtsQuery } from "@/queries/search"

export const HISTORY_SEARCH_DEFAULT_LIMIT = 10
export const HISTORY_SEARCH_MAX_LIMIT = 50
export const HISTORY_READ_DEFAULT_LIMIT = 20
export const HISTORY_READ_MAX_LIMIT = 50
export const HISTORY_READ_DEFAULT_BEFORE = 5
export const HISTORY_READ_DEFAULT_AFTER = 5
export const HISTORY_READ_MAX_WINDOW = 50
export const HISTORY_READ_DEFAULT_MAX_CHARS = 24_000
export const HISTORY_READ_MAX_CHARS = 200_000

const SNIPPET_TOKENS = 16
const PREVIEW_MAX_CHARS = 240

export type HistorySearchInput = {
  query: string
  threadId?: string | null
  agentId?: string | null
  limit?: number
}

export type HistorySearchHit = {
  messageId: string
  threadId: string
  role: string
  createdAt: number
  snippet: string
  textPreview: string
}

export type HistoryReadInput = {
  threadId: string
  aroundMessageId?: string | null
  before?: number
  after?: number
  limit?: number
  offset?: number
  maxChars?: number
}

export type HistoryReadMessage = {
  messageId: string
  role: string
  createdAt: number
  text: string
  tools: string[]
}

export type HistoryReadResult = {
  threadId: string
  totalMessages: number
  startIndex: number
  endIndex: number
  hasMoreBefore: boolean
  hasMoreAfter: boolean
  messages: HistoryReadMessage[]
}

function clampInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.floor(value)))
}

function clipText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  if (maxChars <= 1) return "…"
  return `${text.slice(0, maxChars - 1).trimEnd()}…`
}

function makeTextPreview(body: string): string {
  const normalized = body.replace(/\s+/g, " ").trim()
  return clipText(normalized, PREVIEW_MAX_CHARS)
}

type RawSearchRow = {
  messageId: string
  threadId: string
  role: string
  createdAt: number
  snippet: string | null
  body: string | null
}

// Full-text recall over `messages_fts`, scoped to a thread, an agent, or all
// non-orphan threads, ordered by BM25 relevance then recency.
export function historySearch(
  input: HistorySearchInput,
  database: DB = db
): HistorySearchHit[] {
  const match = buildFtsQuery(input.query)
  if (!match) return []

  const limit = clampInt(
    input.limit,
    HISTORY_SEARCH_DEFAULT_LIMIT,
    1,
    HISTORY_SEARCH_MAX_LIMIT
  )
  const threadId = input.threadId?.trim() || null
  const agentId = !threadId ? input.agentId?.trim() || null : null

  const conditions = ["messages_fts MATCH ?"]
  const params: unknown[] = [SNIPPET_TOKENS, match]

  if (threadId) {
    conditions.push("m.thread_id = ?")
    params.push(threadId)
  } else if (agentId) {
    conditions.push("t.agent_id = ?")
    params.push(agentId)
  } else {
    conditions.push("(t.agent_id IS NOT NULL OR t.squad_id IS NOT NULL)")
  }

  params.push(limit)

  const querySql = `
SELECT
  m.id AS messageId,
  m.thread_id AS threadId,
  m.role AS role,
  m.created_at AS createdAt,
  snippet(messages_fts, 1, '', '', '…', ?) AS snippet,
  messages_fts.body AS body
FROM messages_fts
JOIN messages m ON m.id = messages_fts.message_id
JOIN threads t ON t.id = m.thread_id
WHERE ${conditions.join(" AND ")}
ORDER BY bm25(messages_fts) ASC, m.created_at DESC
LIMIT ?
`

  const rows = database.$client.prepare(querySql).all(...params) as RawSearchRow[]
  return rows.map((row) => {
    const body = row.body ?? ""
    const snippet = (row.snippet ?? body).replace(/\s+/g, " ").trim()
    return {
      messageId: row.messageId,
      threadId: row.threadId,
      role: row.role,
      createdAt: Number(row.createdAt),
      snippet,
      textPreview: makeTextPreview(body),
    }
  })
}

function formatMessageRow(row: MessageRow): HistoryReadMessage {
  const parts = Array.isArray(row.parts) ? row.parts : []
  const textChunks: string[] = []
  const tools: string[] = []

  for (const part of parts) {
    if (!part || typeof part !== "object") continue
    const rec = part as Record<string, unknown>
    const type = typeof rec.type === "string" ? rec.type : ""

    if (type === "text" && typeof rec.text === "string" && rec.text.trim()) {
      textChunks.push(rec.text.trim())
    } else if (type === "file") {
      const filename = typeof rec.filename === "string" ? rec.filename.trim() : ""
      const mediaType = typeof rec.mediaType === "string" ? rec.mediaType.trim() : ""
      const label = filename || mediaType || "attachment"
      textChunks.push(`[file: ${label}]`)
    } else if (type === "dynamic-tool" || type === "tool-call") {
      if (typeof rec.toolName === "string" && rec.toolName.trim()) {
        tools.push(rec.toolName.trim())
      }
    } else if (type.startsWith("tool-") && type !== "tool-result") {
      const toolName =
        typeof rec.toolName === "string" && rec.toolName.trim()
          ? rec.toolName.trim()
          : type.slice("tool-".length)
      if (toolName) tools.push(toolName)
    }
  }

  return {
    messageId: row.id,
    role: row.role,
    createdAt: row.createdAt.getTime(),
    text: textChunks.join("\n"),
    tools,
  }
}

// Chronological exact reader over a thread's saved messages (excluding synthetic
// one-chat dividers, but including compacted older turns), supporting either an
// `aroundMessageId` window or offset/limit pagination with a `maxChars` cap.
export function historyRead(
  input: HistoryReadInput,
  database: DB = db
): HistoryReadResult {
  const threadId = input.threadId.trim()
  const rows = database
    .select()
    .from(messages)
    .where(eq(messages.threadId, threadId))
    .orderBy(asc(messages.createdAt), asc(sql`rowid`))
    .all()
    .filter((row) => !isThreadDivider(row))

  const totalMessages = rows.length
  if (totalMessages === 0) {
    return {
      threadId,
      totalMessages: 0,
      startIndex: 0,
      endIndex: 0,
      hasMoreBefore: false,
      hasMoreAfter: false,
      messages: [],
    }
  }

  const maxChars = clampInt(
    input.maxChars,
    HISTORY_READ_DEFAULT_MAX_CHARS,
    1,
    HISTORY_READ_MAX_CHARS
  )
  const aroundMessageId = input.aroundMessageId?.trim() || null

  let startIndex = 0
  let exclusiveEnd = 0

  if (aroundMessageId) {
    const pos = rows.findIndex((row) => row.id === aroundMessageId)
    if (pos === -1) {
      return {
        threadId,
        totalMessages,
        startIndex: 0,
        endIndex: 0,
        hasMoreBefore: false,
        hasMoreAfter: false,
        messages: [],
      }
    }
    const before = clampInt(
      input.before,
      HISTORY_READ_DEFAULT_BEFORE,
      0,
      HISTORY_READ_MAX_WINDOW
    )
    const after = clampInt(
      input.after,
      HISTORY_READ_DEFAULT_AFTER,
      0,
      HISTORY_READ_MAX_WINDOW
    )
    startIndex = Math.max(0, pos - before)
    exclusiveEnd = Math.min(totalMessages, pos + after + 1)
  } else {
    const limit = clampInt(
      input.limit,
      HISTORY_READ_DEFAULT_LIMIT,
      1,
      HISTORY_READ_MAX_LIMIT
    )
    const rawOffset =
      typeof input.offset === "number" && Number.isFinite(input.offset)
        ? Math.trunc(input.offset)
        : 0
    startIndex =
      rawOffset < 0
        ? Math.max(0, totalMessages + rawOffset)
        : Math.min(totalMessages, rawOffset)
    exclusiveEnd = Math.min(totalMessages, startIndex + limit)
  }

  const slice = rows.slice(startIndex, exclusiveEnd)
  const formatted: HistoryReadMessage[] = []
  let remainingChars = maxChars

  for (const row of slice) {
    if (remainingChars <= 0) break
    const msg = formatMessageRow(row)
    if (msg.text.length <= remainingChars) {
      formatted.push(msg)
      remainingChars -= msg.text.length
    } else {
      formatted.push({
        ...msg,
        text: clipText(msg.text, remainingChars),
      })
      remainingChars = 0
      break
    }
  }

  const endIndex = startIndex + formatted.length
  return {
    threadId,
    totalMessages,
    startIndex,
    endIndex,
    hasMoreBefore: startIndex > 0,
    hasMoreAfter: endIndex < totalMessages,
    messages: formatted,
  }
}

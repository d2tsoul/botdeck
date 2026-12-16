import { sqlite } from "@/db"

export const SNIPPET_START = "\u0002"
export const SNIPPET_END = "\u0003"
export const SEARCH_MIN_CHARS = 2
export const SEARCH_LIMIT = 30
const SNIPPET_TOKENS = 12

export type MessageSearchResult = {
  messageId: string
  threadId: string
  agentId: string | null
  squadId: string | null
  botName: string
  avatarUrl: string | null
  glyph: string | null
  role: "user" | "assistant"
  createdAt: number
  snippet: string
}

// Quote every whitespace token as an FTS5 phrase prefix (`"tok"*`) so FTS
// operators (`"`, `*`, `-`, `NEAR`, `(`, …) are treated as literal text and
// never throw a syntax error.
export function buildFtsQuery(rawQuery: string): string | null {
  const trimmed = rawQuery.trim()
  if (trimmed.length < SEARCH_MIN_CHARS) return null
  const tokens = trimmed
    .split(/\s+/)
    .map((token) => token.replace(/"/g, '""'))
    .filter((token) => token.replace(/"/g, "").length > 0)
  if (tokens.length === 0) return null
  return tokens.map((token) => `"${token}"*`).join(" ")
}

const SEARCH_SQL = `
SELECT
  m.id AS messageId,
  m.thread_id AS threadId,
  t.agent_id AS agentId,
  t.squad_id AS squadId,
  COALESCE(a.name, s.name, 'Chat') AS botName,
  a.avatar_url AS avatarUrl,
  a.glyph AS glyph,
  m.role AS role,
  m.created_at AS createdAt,
  snippet(messages_fts, 1, ?, ?, '…', ?) AS snippet
FROM messages_fts
JOIN messages m ON m.id = messages_fts.message_id
JOIN threads t ON t.id = m.thread_id
LEFT JOIN agents a ON a.id = t.agent_id
LEFT JOIN squads s ON s.id = t.squad_id
WHERE messages_fts MATCH ?
  AND (t.agent_id IS NOT NULL OR t.squad_id IS NOT NULL)
ORDER BY m.created_at DESC
LIMIT ?
`

export function searchMessages(query: string): MessageSearchResult[] {
  const match = buildFtsQuery(query)
  if (!match) return []
  return sqlite
    .prepare(SEARCH_SQL)
    .all(
      SNIPPET_START,
      SNIPPET_END,
      SNIPPET_TOKENS,
      match,
      SEARCH_LIMIT
    ) as MessageSearchResult[]
}

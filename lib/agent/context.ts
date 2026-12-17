import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm"
import { nanoid } from "nanoid"

import { db, type DB } from "@/db"
import {
  agents,
  messages,
  settings,
  squadMembers,
  threads,
  turns,
  type Agent,
  type MessageRow,
} from "@/db/schema"
import { selectMemories } from "@/lib/agent/instructions"
import {
  parseHarnessSpec,
  pickInstalledHarness,
  type HarnessSpec,
} from "@/lib/harnesses/runner"
import { isCompacted, isThreadDivider } from "@/lib/one-chat"
import { resolveModelSpec } from "@/lib/providers/registry"

export const CONTEXT_LIMIT = 200_000
const COMPACT_KEEP_RECENT = 4
export const AGY_COMPACT_UNAVAILABLE_REASON = "Gemini bots can't compact yet"

type ContextBreakdown = {
  chat: number
  files: number
  tools: number
  system: number
  memory: number
}

export type ThreadContextSnapshot = {
  threadId: string
  agentId?: string | null
  limit: number
  total: number
  breakdown: ContextBreakdown
  messageCount: number
  canCompact: boolean
  // Set when this bot's runtime cannot compact yet (e.g. Antigravity)
  compactUnavailableReason?: string
  // "reported": total and limit are what Claude Code said after its last
  // turn, and only the breakdown is estimated. "estimated": all of it is.
  source: "reported" | "estimated"
  estimatedBreakdown?: true
}

export type CompactContextResult = ThreadContextSnapshot & {
  compacted: boolean
  removedCount: number
  keptCount: number
  summaryId: string | null
  preTokens?: number
  postTokens?: number
  reason?: "no-session" | "too-few-messages"
}

// Fast, deterministic ~4 chars/token heuristic for local context accounting
function estimateTokens(text: string | null | undefined): number {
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

export function resolveThreadAgent(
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

// Same harness resolution as runtime.ts, kept here to avoid an import cycle
export function resolveAgentHarness(
  agent: Pick<Agent, "model"> | null
): HarnessSpec | null {
  if (!agent) return null
  const spec = resolveModelSpec(agent.model)
  const explicit = parseHarnessSpec(spec)
  if (explicit) return explicit
  if (spec) return null
  const installed = pickInstalledHarness()
  return installed ? { harness: installed } : null
}

// What the model still reads: merge dividers and messages already folded
// into a compaction summary stay on screen but are left out
export function isModelInput(message: { metadata?: unknown }) {
  return !isThreadDivider(message) && !isCompacted(message)
}

function loadThreadMessages(threadId: string, database: DB): MessageRow[] {
  return database
    .select()
    .from(messages)
    .where(eq(messages.threadId, threadId))
    .orderBy(asc(messages.createdAt), asc(sql`rowid`))
    .all()
    .filter(isModelInput)
}

// The context Claude Code reported after this thread's newest turn that had one
function reportedContext(threadId: string, database: DB) {
  return database
    .select({ tokens: turns.contextTokens, window: turns.contextWindow })
    .from(turns)
    .where(and(eq(turns.threadId, threadId), isNotNull(turns.contextTokens)))
    .orderBy(desc(turns.createdAt), desc(sql`rowid`))
    .get()
}

const BREAKDOWN_KEYS = ["chat", "files", "tools", "system", "memory"] as const

// The estimate's shares, in whole tokens that add up to exactly `total`;
// the rounding remainder goes to the largest category
export function scaleBreakdown(
  estimate: ContextBreakdown,
  total: number
): ContextBreakdown {
  const sum = BREAKDOWN_KEYS.reduce((acc, key) => acc + estimate[key], 0)
  if (sum <= 0) return { chat: total, files: 0, tools: 0, system: 0, memory: 0 }
  const scaled = { ...estimate }
  let largest: keyof ContextBreakdown = "chat"
  for (const key of BREAKDOWN_KEYS) {
    scaled[key] = Math.floor((estimate[key] * total) / sum)
    if (estimate[key] > estimate[largest]) largest = key
  }
  scaled[largest] += total - BREAKDOWN_KEYS.reduce((acc, key) => acc + scaled[key], 0)
  return scaled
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

  // 2-level Ghost memories (only the notes that fit the prompt budget)
  const { selected: selectedNotes } = selectMemories(agent?.id ?? null, database)
  for (const note of selectedNotes) {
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

  const harness = resolveAgentHarness(agent)
  const isAgy = harness?.harness === "agy"
  const isClaude = harness?.harness === "claude"
  const common = {
    threadId,
    agentId: agent?.id ?? null,
    messageCount: rows.length,
    canCompact: isAgy
      ? false
      : isClaude
        ? Boolean(thread.externalSessionId)
        : rows.length > COMPACT_KEEP_RECENT,
    ...(isAgy ? { compactUnavailableReason: AGY_COMPACT_UNAVAILABLE_REASON } : {}),
  }
  const reported = reportedContext(threadId, database)
  if (reported?.tokens != null) {
    return {
      ...common,
      limit: reported.window ?? CONTEXT_LIMIT,
      total: reported.tokens,
      breakdown: scaleBreakdown(breakdown, reported.tokens),
      source: "reported" as const,
      estimatedBreakdown: true as const,
    }
  }
  return {
    ...common,
    limit: CONTEXT_LIMIT,
    total,
    breakdown,
    source: "estimated",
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

function buildCompactSummary(older: MessageRow[]): string {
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

  return clip(`${header}\n${body}`, 480)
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
      reason: "too-few-messages",
    }
  }

  const splitAt = rows.length - COMPACT_KEEP_RECENT
  const older = rows.slice(0, splitAt)
  const recent = rows.slice(splitAt)
  const olderIds = older.map((r) => r.id)

  const checkpointText = buildCompactSummary(older)
  const summaryId = `cmp_${nanoid(10)}`
  // Right between the last folded message and the first kept one
  const lastOlderTime = older[older.length - 1].createdAt.getTime()
  const checkpointTime = new Date(
    Math.max(lastOlderTime + 1, (recent[0]?.createdAt.getTime() ?? Date.now()) - 1)
  )

  database.transaction((tx) => {
    // Older messages stay in the chat; they only leave the model's input
    tx.update(messages)
      .set({
        metadata: sql`json_set(coalesce(${messages.metadata}, '{}'), '$.compactedInto', ${summaryId})`,
      })
      .where(inArray(messages.id, olderIds))
      .run()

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

// Where the context meter turns to its warning: the same 0.8 as
// CONTEXT_WARNING_RATIO in components/ghost/context-meter.tsx, which is a
// client module and so can't be imported here (a test keeps them equal)
export const AUTO_COMPACT_RATIO = 0.8

// Settings → General → Auto-compact, on unless switched off
export function autoCompactEnabled(database: DB = db) {
  const row = database
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, "ghost.auto_compact"))
    .get()
  return row?.value !== "off"
}

// After a turn: an API-model chat near its context limit compacts instead of
// starting over. Native CLI harnesses manage their own session compaction.
export function autoCompactThread(threadId: string, database: DB = db) {
  if (!autoCompactEnabled(database)) return null
  const thread = database.select().from(threads).where(eq(threads.id, threadId)).get()
  if (!thread) return null
  const agent = resolveThreadAgent(thread, database)
  if (resolveAgentHarness(agent)) return null
  const snapshot = computeThreadContext(threadId, database)
  if (!snapshot?.canCompact) return null
  if (snapshot.total < AUTO_COMPACT_RATIO * snapshot.limit) return null
  return compactThreadContext(threadId, database)
}

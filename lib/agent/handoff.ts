import { asc, eq, sql } from "drizzle-orm"

import { db, type DB } from "@/db"
import { messages, type HarnessId, type MessageRow } from "@/db/schema"
import { isModelInput } from "@/lib/agent/context"

export const HANDOFF_MAX_CHARS = 32_000
export const HANDOFF_HEADER = "# Conversation Handoff (from Ghost SQLite)"

const RECENT_SECTION_HEADER = "## Recent turns"
const EARLIER_SECTION_HEADER = "## Earlier turns (excerpts)"
const RECENT_BUDGET_RATIO = 0.7
const EXCERPT_MAX_LINE_CHARS = 140
const EXCERPT_MIN_LINE_CHARS = 48
const TRUNCATED_SUFFIX = "\n… [truncated]"

export type SessionBindingReason =
  | "override"
  | "matched"
  | "no_session"
  | "harness_mismatch"
  | "legacy_unverified_mismatch"

export type ThreadSessionBindingInput = {
  thread: {
    externalSessionId: string | null
    externalSessionHarness?: HarnessId | null
  }
  targetHarness: HarnessId
  agentDefaultHarness?: HarnessId | null
  overrideExternalSessionId?: string | null | undefined
}

export type ThreadSessionBinding = {
  sessionId: string | null
  canResume: boolean
  reason: SessionBindingReason
}

// Resolves whether a thread's stored external session can be resumed on `targetHarness`.
// Prevents resuming a Claude session id under `agy` (or vice versa) and guards legacy
// rows saved before `external_session_harness` existed.
export function resolveThreadSessionBinding(
  input: ThreadSessionBindingInput
): ThreadSessionBinding {
  const { thread, targetHarness, agentDefaultHarness, overrideExternalSessionId } = input

  if (overrideExternalSessionId !== undefined) {
    const normalized = overrideExternalSessionId?.trim() || null
    return {
      sessionId: normalized,
      canResume: Boolean(normalized),
      reason: "override",
    }
  }

  const sessionId = thread.externalSessionId?.trim() || null
  if (!sessionId) {
    return {
      sessionId: null,
      canResume: false,
      reason: "no_session",
    }
  }

  if (thread.externalSessionHarness != null) {
    if (thread.externalSessionHarness === targetHarness) {
      return {
        sessionId,
        canResume: true,
        reason: "matched",
      }
    }
    return {
      sessionId: null,
      canResume: false,
      reason: "harness_mismatch",
    }
  }

  // Legacy row created before migration 0022: only allow resume when the agent's
  // default harness matches the target harness.
  if (agentDefaultHarness === targetHarness) {
    return {
      sessionId,
      canResume: true,
      reason: "matched",
    }
  }

  return {
    sessionId: null,
    canResume: false,
    reason: "legacy_unverified_mismatch",
  }
}

const RESUME_FAILURE_PATTERNS: readonly RegExp[] = [
  /\bno\s+(?:conversation|session)\s+found\b/i,
  /\bconversation\b[^.\n]{0,60}\b(?:not\s+found|does\s+not\s+exist|doesn['’]t\s+exist|expired|invalid|missing)\b/i,
  /\bsession\b[^.\n]{0,60}\b(?:not\s+found|does\s+not\s+exist|doesn['’]t\s+exist|expired|invalid|unknown|missing)\b/i,
  /\b(?:invalid|unknown|expired|missing)\s+(?:session|conversation)\b/i,
  /\b(?:could\s+not|couldn['’]t|cannot|can['’]t|failed\s+to|unable\s+to)\s+resume\b/i,
  /\bresume\s+failed\b/i,
  /\berror\s+resuming\b/i,
  /\bfailed\s+resuming\b/i,
]

// Detects native CLI errors indicating `--resume <sessionId>` failed so the caller
// can cleanly retry with a fresh session + SQLite handoff packet.
export function isResumeFailureError(errorText: string | null | undefined): boolean {
  if (!errorText) return false
  const trimmed = errorText.trim()
  if (!trimmed) return false
  return RESUME_FAILURE_PATTERNS.some((pattern) => pattern.test(trimmed))
}

export type BuildHandoffPacketOptions = {
  maxChars?: number
  excludeMessageIds?: string[]
  reason?: string
}

type FormattedEntry = {
  speaker: string
  body: string
  verbatim: string
}

function clipText(text: string, maxLen: number, suffix = "…"): string {
  if (maxLen <= 0) return ""
  if (text.length <= maxLen) return text
  if (maxLen <= suffix.length) return text.slice(0, maxLen)
  const sliceLen = maxLen - suffix.length
  return `${text.slice(0, sliceLen).trimEnd()}${suffix}`
}

function speakerLabel(role: MessageRow["role"]): string {
  if (role === "user") return "User"
  if (role === "assistant") return "Assistant"
  return "System"
}

function fileLabel(record: Record<string, unknown>): string {
  if (typeof record.filename === "string" && record.filename.trim()) {
    return record.filename.trim()
  }
  if (
    typeof record.url === "string" &&
    record.url.trim() &&
    !record.url.startsWith("data:")
  ) {
    const cleanUrl = record.url.split(/[?#]/)[0]
    const base = cleanUrl.split("/").filter(Boolean).pop()
    if (base) return base
  }
  if (typeof record.mediaType === "string" && record.mediaType.trim()) {
    return record.mediaType.trim()
  }
  return "attachment"
}

function extractMessageBody(row: MessageRow): string {
  const parts = Array.isArray(row.parts) ? row.parts : []
  const chunks: string[] = []
  for (const part of parts) {
    if (!part || typeof part !== "object") continue
    const rec = part as Record<string, unknown>
    const type = typeof rec.type === "string" ? rec.type : ""

    if (type === "text" && typeof rec.text === "string" && rec.text.trim()) {
      chunks.push(rec.text.trim())
    } else if (type === "file") {
      chunks.push(`[file: ${fileLabel(rec)}]`)
    } else if (type.startsWith("tool-")) {
      const toolName = type.slice("tool-".length).trim()
      if (toolName) chunks.push(`[tool: ${toolName}]`)
    } else if (
      type === "dynamic-tool" &&
      typeof rec.toolName === "string" &&
      rec.toolName.trim()
    ) {
      chunks.push(`[tool: ${rec.toolName.trim()}]`)
    } else if (type === "data-steer") {
      const data = rec.data as { text?: unknown; images?: unknown } | undefined
      const steerParts: string[] = []
      if (typeof data?.text === "string" && data.text.trim()) {
        steerParts.push(`[steer: ${data.text.trim()}]`)
      }
      if (Array.isArray(data?.images)) {
        for (const img of data.images) {
          if (img && typeof img === "object") {
            steerParts.push(`[file: ${fileLabel(img as Record<string, unknown>)}]`)
          }
        }
      }
      if (steerParts.length > 0) chunks.push(steerParts.join(" "))
    } else if (type === "data-side-reply") {
      const data = rec.data as { text?: unknown } | undefined
      if (typeof data?.text === "string" && data.text.trim()) {
        chunks.push(`[side-reply: ${data.text.trim()}]`)
      }
    }
  }
  return chunks.join("\n").trim()
}

function buildHeader(reason?: string): string {
  const reasonSuffix = reason?.trim() ? ` (${reason.trim()})` : ""
  return [
    HANDOFF_HEADER,
    `Resumed context snapshot from Ghost's local SQLite transcript${reasonSuffix}. Use \`history_search\` or \`history_read\` if you need exact older details.`,
  ].join("\n")
}

function omissionMarker(omittedCount: number): string {
  return `[...${omittedCount} earlier messages omitted — use history_search/history_read for exact quotes]`
}

function buildEarlierSection(entries: FormattedEntry[], budget: number): string {
  const total = entries.length
  const headerPrefix = `${EARLIER_SECTION_HEADER}\n`
  const contentBudget = budget - headerPrefix.length
  const worstMarker = omissionMarker(total)

  if (contentBudget < worstMarker.length) {
    return budget >= worstMarker.length ? worstMarker : ""
  }

  const remainingAfterMarker = contentBudget - worstMarker.length - 1
  const lineCap =
    remainingAfterMarker >= EXCERPT_MIN_LINE_CHARS * 2 + 1
      ? Math.min(EXCERPT_MAX_LINE_CHARS, Math.floor((remainingAfterMarker - 1) / 2))
      : Math.min(EXCERPT_MAX_LINE_CHARS, Math.max(24, remainingAfterMarker))

  const excerpts = entries.map((entry) => {
    const oneLine = entry.body.replace(/\s+/g, " ").trim()
    return clipText(`- ${entry.speaker}: ${oneLine}`, lineCap)
  })

  const allJoined = excerpts.join("\n")
  if (allJoined.length <= contentBudget) {
    return `${headerPrefix}${allJoined}`
  }

  const kept: string[] = []
  for (let i = total - 1; i >= 1; i--) {
    const candidateLines = [excerpts[i], ...kept]
    const omitted = i
    const candidate = [omissionMarker(omitted), ...candidateLines].join("\n")
    if (candidate.length > contentBudget) break
    kept.unshift(excerpts[i])
  }

  const omittedCount = total - kept.length
  const lines = [omissionMarker(omittedCount), ...kept]
  return `${headerPrefix}${lines.join("\n")}`
}

// Builds a bounded, chronological handoff snapshot from Ghost's SQLite transcript
// when starting a fresh CLI session, switching harnesses, or recovering from a failed resume.
export function buildHandoffPacket(
  threadId: string,
  options?: BuildHandoffPacketOptions,
  database: DB = db
): string | null {
  const maxChars = Math.max(0, Math.floor(options?.maxChars ?? HANDOFF_MAX_CHARS))
  if (maxChars === 0) return null

  const excluded = options?.excludeMessageIds?.length
    ? new Set(options.excludeMessageIds)
    : null

  const rows = database
    .select()
    .from(messages)
    .where(eq(messages.threadId, threadId))
    .orderBy(asc(messages.createdAt), asc(sql`rowid`))
    .all()
    .filter((row) => isModelInput(row) && (!excluded || !excluded.has(row.id)))

  const entries: FormattedEntry[] = []
  for (const row of rows) {
    const body = extractMessageBody(row)
    if (!body) continue
    const speaker = speakerLabel(row.role)
    entries.push({ speaker, body, verbatim: `${speaker}: ${body}` })
  }

  if (entries.length === 0) return null

  const header = buildHeader(options?.reason)
  if (maxChars <= header.length) {
    return clipText(header, maxChars)
  }

  const bodyBudget = maxChars - header.length - 2
  if (bodyBudget <= 0) {
    return clipText(header, maxChars)
  }

  const fullRecentSection = `${RECENT_SECTION_HEADER}\n${entries.map((entry) => entry.verbatim).join("\n\n")}`
  if (fullRecentSection.length <= bodyBudget) {
    return `${header}\n\n${fullRecentSection}`
  }

  if (entries.length === 1) {
    const itemBudget = bodyBudget - (RECENT_SECTION_HEADER.length + 1)
    if (itemBudget <= 0) {
      return clipText(`${header}\n\n${entries[0].verbatim}`, maxChars)
    }
    const clipped = clipText(entries[0].verbatim, itemBudget, TRUNCATED_SUFFIX)
    return `${header}\n\n${RECENT_SECTION_HEADER}\n${clipped}`
  }

  const recentTargetBudget = Math.floor(bodyBudget * RECENT_BUDGET_RATIO)
  const recentItemsBudget = recentTargetBudget - (RECENT_SECTION_HEADER.length + 1)

  const recentBlocks: string[] = []
  let recentChars = 0
  let splitIndex = entries.length

  if (recentItemsBudget > 0) {
    for (let i = entries.length - 1; i >= 0; i--) {
      const block = entries[i].verbatim
      const addition = recentBlocks.length === 0 ? block.length : block.length + 2
      if (recentChars + addition > recentItemsBudget) break
      recentBlocks.unshift(block)
      recentChars += addition
      splitIndex = i
    }
  }

  // Always preserve at least the newest message (clipped to budget if huge)
  if (recentBlocks.length === 0) {
    const newest = entries[entries.length - 1]
    const fallbackBudget = Math.max(
      0,
      recentItemsBudget > 0
        ? recentItemsBudget
        : bodyBudget - (RECENT_SECTION_HEADER.length + 1)
    )
    if (fallbackBudget > 0) {
      recentBlocks.push(clipText(newest.verbatim, fallbackBudget, TRUNCATED_SUFFIX))
      splitIndex = entries.length - 1
    }
  }

  const recentSection =
    recentBlocks.length > 0
      ? `${RECENT_SECTION_HEADER}\n${recentBlocks.join("\n\n")}`
      : ""

  const earlierEntries = entries.slice(0, splitIndex)
  let earlierSection = ""
  if (earlierEntries.length > 0) {
    const earlierBudget = recentSection
      ? bodyBudget - recentSection.length - 2
      : bodyBudget
    if (earlierBudget > 0) {
      earlierSection = buildEarlierSection(earlierEntries, earlierBudget)
    }
  }

  const assembled = [header, earlierSection, recentSection].filter(Boolean).join("\n\n")
  return assembled.length <= maxChars ? assembled : clipText(assembled, maxChars)
}

export function prependHandoffToPrompt(handoff: string | null, prompt: string): string {
  if (!handoff || !handoff.trim()) return prompt
  return `<conversation_handoff>\n${handoff}\n</conversation_handoff>\n\n${prompt}`
}

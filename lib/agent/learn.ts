import { generateText, type LanguageModel } from "ai"
import { and, asc, eq } from "drizzle-orm"
import { z } from "zod"

import { db, type DB } from "@/db"
import { memories, MEMORY_TIERS, memoryInputSchema, type MemoryTier } from "@/db/schema"
import type { MemorySavedData } from "@/lib/agent/tools"
import { emit, type XirynEvent } from "@/lib/events"
import { insertBotMemory, updateMemoryContent } from "@/lib/memory"
import { createModel } from "@/lib/providers/registry"

export const MEMORY_EXTRACT_MARKER = "XIRYN_MEMORY_EXTRACT"
export const MAX_LEARN_INPUT_CHARS = 4_000
export const MAX_LEARN_OUTPUT_TOKENS = 300
export const MAX_LEARN_ITEMS_PER_TURN = 3

/* ─────────────────────────── secret guard ─────────────────────────── */

const SECRET_PREFIX_RE =
  /\b(?:sk-[A-Za-z0-9_-]{6,}|(?:ghp_|github_pat_)[A-Za-z0-9_]{4,}|AKIA[0-9A-Z]{8,}|xox[bp]-[A-Za-z0-9-]{6,})/
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i
const HEX_RUN_RE = /(?<![A-Za-z0-9])[0-9a-fA-F]{32,}(?![A-Za-z0-9])/
const BASE64_RUN_RE = /(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{32,}={0,2}(?![A-Za-z0-9+/=])/g
const CARD_CANDIDATE_RE = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g
const PASSWORD_ASSIGN_RE = /\b(?:password|passcode|pin)\s*(?::|=|\bis\b)\s*\S+/i
const PASSWORD_VALUE_RE = /\b(?:password|passcode|pin)\s+([^\s.,;!?]+)/gi
const PASSWORD_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "at",
  "box",
  "by",
  "change",
  "field",
  "for",
  "from",
  "if",
  "in",
  "input",
  "manager",
  "of",
  "on",
  "only",
  "or",
  "policy",
  "prompt",
  "protected",
  "requirements",
  "reset",
  "screen",
  "that",
  "the",
  "to",
  "when",
  "which",
  "with",
  "without",
])

function isValidLuhn(digits: string): boolean {
  let sum = 0
  let doubleNext = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = digits.charCodeAt(i) - 48
    if (digit < 0 || digit > 9) return false
    if (doubleNext) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    doubleNext = !doubleNext
  }
  return sum % 10 === 0
}

function hasBase64Secret(text: string): boolean {
  BASE64_RUN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = BASE64_RUN_RE.exec(text)) !== null) {
    const token = match[0]
    const hasUpper = /[A-Z]/.test(token)
    const hasLower = /[a-z]/.test(token)
    const hasDigit = /\d/.test(token)
    const hasPlusOrPad = /[+=]/.test(token)
    const hasSlash = token.includes("/")
    if (hasSlash) {
      // Avoid flagging normal URL/file paths like /users/alice/projects/my-app/src
      if (hasPlusOrPad || (hasUpper && hasLower && hasDigit)) return true
      continue
    }
    const classes = Number(hasUpper) + Number(hasLower) + Number(hasDigit)
    if (classes >= 2 || hasPlusOrPad) return true
  }
  return false
}

function hasLuhnCard(text: string): boolean {
  CARD_CANDIDATE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = CARD_CANDIDATE_RE.exec(text)) !== null) {
    const digits = match[0].replace(/[ -]/g, "")
    if (digits.length >= 13 && digits.length <= 19 && isValidLuhn(digits)) {
      return true
    }
  }
  return false
}

function hasPasswordValue(text: string): boolean {
  if (PASSWORD_ASSIGN_RE.test(text)) return true
  PASSWORD_VALUE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = PASSWORD_VALUE_RE.exec(text)) !== null) {
    const value = match[1].toLowerCase()
    if (!PASSWORD_STOP_WORDS.has(value)) return true
  }
  return false
}

// Conservative check for API keys, tokens, hex/base64 secrets, Luhn-valid card
// numbers, and password/passcode/pin values. Never save anything that matches.
export function looksSecret(text: string): boolean {
  if (!text) return false
  if (SECRET_PREFIX_RE.test(text)) return true
  if (BEARER_TOKEN_RE.test(text)) return true
  if (HEX_RUN_RE.test(text)) return true
  if (hasBase64Secret(text)) return true
  if (hasLuhnCard(text)) return true
  if (hasPasswordValue(text)) return true
  return false
}

/* ──────────────────────── normalization & JSON ─────────────────────── */

export function normalizeMemory(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

export type ExistingMemorySummary = {
  id: string
  content: string
}

export type ExtractedMemoryItem = {
  content: string
  replaces?: string
  tier?: MemoryTier
}

const learnResponseSchema = z.object({
  items: z.array(
    z.object({
      content: z.string(),
      replaces: z.string().optional(),
      tier: z.enum(MEMORY_TIERS).optional(),
    })
  ),
})

export function buildLearnPrompt({
  userText,
  replyText,
  existing,
}: {
  userText: string
  replyText: string
  existing: readonly ExistingMemorySummary[]
}): string {
  const existingBlock =
    existing.length > 0
      ? existing.map((item) => `- [${item.id}] ${item.content}`).join("\n")
      : "(none)"

  return [
    MEMORY_EXTRACT_MARKER,
    `Extract at most ${MAX_LEARN_ITEMS_PER_TURN} durable facts worth remembering about the owner from this exchange: preferences, projects, background, decisions, or standing instructions.`,
    "Skip greetings, one-off tasks, temporary details, and anything that looks like a secret, password, token, key, or payment card.",
    'Skip anything already covered by existing memories. If a new fact updates or replaces an existing memory, set "replaces" to that memory\'s id.',
    'Reply with JSON only in the form {"items":[{"content":string,"replaces"?:string,"tier"?:"essential"|"searchable"}]}. Omit "tier" or use "essential" for core facts; use "searchable" for secondary details. Use {"items":[]} if nothing should be saved.',
    "",
    "Existing memories:",
    existingBlock,
    "",
    "Owner message:",
    userText.slice(0, MAX_LEARN_INPUT_CHARS),
    "",
    "Assistant reply:",
    replyText.slice(0, MAX_LEARN_INPUT_CHARS),
  ].join("\n")
}

export function parseLearnResponse(raw: string): ExtractedMemoryItem[] {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const jsonText = fenced ? fenced[1].trim() : trimmed
  const parsed: unknown = JSON.parse(jsonText)
  const validated = learnResponseSchema.parse(parsed)
  return validated.items.slice(0, MAX_LEARN_ITEMS_PER_TURN)
}

/* ──────────────────────── background learning ──────────────────────── */

export type LearnFromTurnInput = {
  threadId: string
  agentId: string
  sourceMessageId: string
  userText: string
  replyText: string
  modelSpec: string
  via: "web" | "telegram"
  turnStatus: "completed" | "stopped" | "failed"
  batchReplaced?: boolean
  // Optional overrides for testing
  database?: DB
  generate?: typeof generateText
  resolveModel?: (spec: string) => LanguageModel
  onMemorySaved?: (saved: MemorySavedData) => void
  emitEvent?: (event: XirynEvent) => void
}

export async function learnFromTurn(
  input: LearnFromTurnInput
): Promise<MemorySavedData[]> {
  if (input.turnStatus !== "completed" || input.batchReplaced) return []
  const userText = input.userText.trim()
  const replyText = input.replyText.trim()
  if (!userText || !replyText) return []
  if (looksSecret(userText)) return []

  const database = input.database ?? db
  const generate = input.generate ?? generateText
  const resolveModel = input.resolveModel ?? createModel
  const emitEvent = input.emitEvent ?? emit

  try {
    const existingRows = database
      .select({ id: memories.id, content: memories.content })
      .from(memories)
      .where(and(eq(memories.scope, "bot"), eq(memories.agentId, input.agentId)))
      .orderBy(asc(memories.createdAt))
      .all()

    const prompt = buildLearnPrompt({
      userText,
      replyText,
      existing: existingRows,
    })

    const result = await generate({
      model: resolveModel(input.modelSpec),
      prompt,
      maxOutputTokens: MAX_LEARN_OUTPUT_TOKENS,
    })

    const candidates = parseLearnResponse(result.text)
    if (candidates.length === 0) return []

    const byId = new Map<string, string>(
      existingRows.map((row) => [row.id, normalizeMemory(row.content)])
    )
    const normalizedSet = new Set<string>(byId.values())
    const saved: MemorySavedData[] = []

    for (const candidate of candidates) {
      const checked = memoryInputSchema.safeParse({ content: candidate.content })
      if (!checked.success) continue
      const content = checked.data.content
      if (looksSecret(content)) continue

      const normalized = normalizeMemory(content)
      if (!normalized) continue
      if (normalizedSet.has(normalized)) continue

      const replaceId =
        typeof candidate.replaces === "string" && byId.has(candidate.replaces)
          ? candidate.replaces
          : null

      let row = null
      if (replaceId) {
        row = updateMemoryContent(
          replaceId,
          content,
          {
            agentId: input.agentId,
            sourceMessageId: input.sourceMessageId,
            ...(candidate.tier !== undefined ? { tier: candidate.tier } : {}),
          },
          database
        )
        if (row) {
          const previousNorm = byId.get(replaceId)
          byId.set(replaceId, normalized)
          if (previousNorm && ![...byId.values()].includes(previousNorm)) {
            normalizedSet.delete(previousNorm)
          }
          normalizedSet.add(normalized)
        }
      } else {
        row = insertBotMemory(
          {
            agentId: input.agentId,
            content,
            origin: "bot",
            sourceMessageId: input.sourceMessageId,
            tier: candidate.tier ?? "essential",
          },
          database
        )
        byId.set(row.id, normalized)
        normalizedSet.add(normalized)
      }

      if (!row) continue

      const entry: MemorySavedData = { memoryId: row.id, content: row.content }
      saved.push(entry)
      input.onMemorySaved?.(entry)
      emitEvent({
        type: "memory-saved",
        threadId: input.threadId,
        agentId: input.agentId,
        memoryId: row.id,
        via: input.via,
      })
    }

    return saved
  } catch (error) {
    console.error(`[xiryn] memory learning failed in thread ${input.threadId}:`, error)
    return []
  }
}

import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm"

import { db, type DB } from "@/db"
import {
  agents,
  memories,
  type Memory,
  type MemoryScope,
  type MemoryTier,
} from "@/db/schema"
import {
  BOT_AGENTS_MD_MAX_CHARS,
  buildInitialBotAgentsMd,
  DISTILLED_END_MARKER,
  DISTILLED_START_MARKER,
  readBotAgentsMd,
  writeBotAgentsMd,
} from "@/lib/agent/bot-workspace"
import { normalizeMemory } from "@/lib/agent/learn"

export const ESSENTIAL_MEMORY_CAP = 25
export const DISTILL_INTERVAL_MS = 30 * 60_000

const INITIAL_SWEEP_DELAY_MS = 15_000
const DEFAULT_SEARCH_LIMIT = 10

/* ─────────────────────────── memory search ─────────────────────────── */

export type SearchMemoriesInput = {
  agentId?: string | null
  query: string
  includeShared?: boolean
  tiers?: Array<MemoryTier>
  limit?: number
}

export type MemorySearchHit = {
  id: string
  scope: MemoryScope
  tier: MemoryTier
  content: string
  score: number
  createdAt: number
}

function toTimestampMs(value: Date | number): number {
  return value instanceof Date ? value.getTime() : Number(value)
}

function tokenizeForSearch(text: string): string[] {
  const normalized = normalizeMemory(text)
  if (!normalized) return []
  const all = normalized.split(/\s+/).filter(Boolean)
  const longTokens = all.filter((token) => token.length >= 2)
  return longTokens.length > 0 ? longTokens : all
}

function scoreMemoryMatch(
  content: string,
  rawQuery: string,
  normalizedQuery: string,
  queryTokens: ReadonlySet<string>
): number {
  const rawContent = content.toLowerCase()
  const normalizedContent = normalizeMemory(content)
  const contentTokens = tokenizeForSearch(content)
  const contentTokenSet = new Set(contentTokens)

  let score = 0
  let matchedTokens = 0

  for (const token of queryTokens) {
    if (contentTokenSet.has(token)) {
      score += 2
      matchedTokens += 1
    } else if (
      token.length >= 4 &&
      contentTokens.some(
        (word) => word.includes(token) || (word.length >= 4 && token.startsWith(word))
      )
    ) {
      score += 1
      matchedTokens += 1
    }
  }

  if (queryTokens.size > 0 && matchedTokens > 0) {
    score += matchedTokens / queryTokens.size
  }

  if (normalizedQuery.length >= 2 && normalizedContent.includes(normalizedQuery)) {
    score += 3
  }
  if (rawQuery.length >= 2 && rawContent.includes(rawQuery)) {
    score += 2
  }

  return Math.round(score * 1000) / 1000
}

export function searchMemories(
  input: SearchMemoriesInput,
  database: DB = db
): MemorySearchHit[] {
  const rawQuery = input.query.trim().toLowerCase()
  const normalizedQuery = normalizeMemory(input.query)
  const queryTokens = new Set(tokenizeForSearch(input.query))
  if (!rawQuery && queryTokens.size === 0) return []

  const limit = input.limit ?? DEFAULT_SEARCH_LIMIT
  if (limit <= 0) return []

  const tiers: MemoryTier[] =
    input.tiers !== undefined ? input.tiers : ["searchable", "essential"]
  if (tiers.length === 0) return []

  const includeShared = input.includeShared !== false
  const scopeClauses: SQL[] = []
  if (input.agentId) {
    scopeClauses.push(
      and(eq(memories.scope, "bot"), eq(memories.agentId, input.agentId))!
    )
  }
  if (includeShared) {
    scopeClauses.push(eq(memories.scope, "shared"))
  }
  if (scopeClauses.length === 0) return []

  const scopeFilter = scopeClauses.length === 1 ? scopeClauses[0] : or(...scopeClauses)!
  const tierFilter = inArray(memories.tier, tiers)

  const rows = database
    .select({ note: memories, rowid: sql<number>`rowid` })
    .from(memories)
    .where(and(scopeFilter, tierFilter))
    .all()

  const scored: Array<{ hit: MemorySearchHit; rowid: number }> = []
  for (const { note, rowid } of rows) {
    const score = scoreMemoryMatch(note.content, rawQuery, normalizedQuery, queryTokens)
    if (score <= 0) continue
    scored.push({
      rowid,
      hit: {
        id: note.id,
        scope: note.scope,
        tier: note.tier,
        content: note.content,
        score,
        createdAt: toTimestampMs(note.createdAt),
      },
    })
  }

  scored.sort((a, b) => {
    if (b.hit.score !== a.hit.score) return b.hit.score - a.hit.score
    if (b.hit.createdAt !== a.hit.createdAt) return b.hit.createdAt - a.hit.createdAt
    return b.rowid - a.rowid
  })

  return scored.slice(0, limit).map((entry) => entry.hit)
}

/* ─────────────────────────── distillation ──────────────────────────── */

export type DistillBotOptions = {
  essentialCap?: number
  dataDir?: string
  syncAgentsMd?: boolean
  database?: DB
}

export type DistillBotResult = {
  agentId: string
  totalBefore: number
  removedDuplicates: number
  demotedToSearchable: number
  essentialCount: number
  searchableCount: number
  updatedAgentsMd: boolean
}

type MemoryWithRowId = {
  note: Memory
  rowid: number
}

function compareNewestFirst(a: MemoryWithRowId, b: MemoryWithRowId): number {
  const timeDiff = toTimestampMs(b.note.createdAt) - toTimestampMs(a.note.createdAt)
  if (timeDiff !== 0) return timeDiff
  return b.rowid - a.rowid
}

function formatDistilledBlock(bullets: string[], maxChars: number): string {
  const header = `${DISTILLED_START_MARKER}\n## Essential Memory`
  const footer = `\n${DISTILLED_END_MARKER}`
  const minLength = header.length + footer.length
  if (maxChars < minLength) {
    return `${DISTILLED_START_MARKER}\n${DISTILLED_END_MARKER}`
  }

  const lines =
    bullets.length > 0
      ? bullets.map((item) => `- ${item.replace(/\s+/g, " ").trim()}`)
      : ["_No essential memories yet._"]

  const kept: string[] = []
  let used = minLength
  for (const line of lines) {
    const addition = 1 + line.length
    if (used + addition > maxChars) break
    kept.push(line)
    used += addition
  }

  const body = kept.length > 0 ? `\n${kept.join("\n")}` : ""
  return `${header}${body}${footer}`
}

function mergeDistilledSection(baseContent: string, bullets: string[]): string {
  const normalizedBase = baseContent.replace(/\r\n/g, "\n")
  const startIdx = normalizedBase.indexOf(DISTILLED_START_MARKER)
  const endIdx =
    startIdx !== -1
      ? normalizedBase.indexOf(
          DISTILLED_END_MARKER,
          startIdx + DISTILLED_START_MARKER.length
        )
      : -1

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = normalizedBase.slice(0, startIdx)
    const after = normalizedBase.slice(endIdx + DISTILLED_END_MARKER.length)
    const blockBudget = Math.max(
      0,
      BOT_AGENTS_MD_MAX_CHARS - before.length - after.length
    )
    const block = formatDistilledBlock(bullets, blockBudget)
    return `${before}${block}${after}`.trim()
  }

  const trimmedBase = normalizedBase.trimEnd()
  const separator = trimmedBase.length > 0 ? "\n\n" : ""
  const blockBudget = Math.max(
    0,
    BOT_AGENTS_MD_MAX_CHARS - trimmedBase.length - separator.length
  )
  const block = formatDistilledBlock(bullets, blockBudget)
  return `${trimmedBase}${separator}${block}`.trim()
}

export function distillBotMemories(
  agentId: string,
  options?: DistillBotOptions
): DistillBotResult {
  const database = options?.database ?? db
  const essentialCap = Math.max(
    0,
    Math.floor(options?.essentialCap ?? ESSENTIAL_MEMORY_CAP)
  )
  const syncAgentsMd = options?.syncAgentsMd !== false
  const dataDir = options?.dataDir

  const rows: MemoryWithRowId[] = database
    .select({ note: memories, rowid: sql<number>`rowid` })
    .from(memories)
    .where(and(eq(memories.scope, "bot"), eq(memories.agentId, agentId)))
    .orderBy(desc(memories.createdAt), desc(sql`rowid`))
    .all()

  const totalBefore = rows.length

  // Group by normalized content while preserving newest-first order within each group.
  const groups = new Map<string, MemoryWithRowId[]>()
  for (const row of rows) {
    const key = normalizeMemory(row.note.content) || `id:${row.note.id}`
    const group = groups.get(key)
    if (group) {
      group.push(row)
    } else {
      groups.set(key, [row])
    }
  }

  const duplicateIds: string[] = []
  const promoteIds: string[] = []
  const surviving: Array<{ note: Memory; rowid: number; effectiveTier: MemoryTier }> = []

  for (const group of groups.values()) {
    // Prefer newest owner-authored entry; otherwise newest bot entry.
    const keeper = group.find((entry) => entry.note.origin === "owner") ?? group[0]
    const anyEssential = group.some((entry) => entry.note.tier === "essential")
    const effectiveTier: MemoryTier = anyEssential ? "essential" : keeper.note.tier

    if (effectiveTier === "essential" && keeper.note.tier !== "essential") {
      promoteIds.push(keeper.note.id)
    }

    surviving.push({
      note: keeper.note,
      rowid: keeper.rowid,
      effectiveTier,
    })

    for (const entry of group) {
      if (entry.note.id !== keeper.note.id) {
        duplicateIds.push(entry.note.id)
      }
    }
  }

  // Enforce essentialCap: owner-authored essential first (newest-first),
  // then bot-authored essential (newest-first). Overflow is demoted to searchable.
  const essentialCandidates = surviving
    .filter((entry) => entry.effectiveTier === "essential")
    .sort((a, b) => {
      const aOwner = a.note.origin === "owner" ? 1 : 0
      const bOwner = b.note.origin === "owner" ? 1 : 0
      if (bOwner !== aOwner) return bOwner - aOwner
      return compareNewestFirst(a, b)
    })

  const keptEssential = essentialCandidates.slice(0, essentialCap)
  const overflowEssential = essentialCandidates.slice(essentialCap)
  const demoteIds = overflowEssential.map((entry) => entry.note.id)

  // Filter promoteIds so we don't promote an entry that's immediately demoted.
  const demoteSet = new Set(demoteIds)
  const finalPromoteIds = promoteIds.filter((id) => !demoteSet.has(id))

  if (duplicateIds.length > 0 || finalPromoteIds.length > 0 || demoteIds.length > 0) {
    database.transaction((tx) => {
      if (duplicateIds.length > 0) {
        tx.delete(memories).where(inArray(memories.id, duplicateIds)).run()
      }
      if (finalPromoteIds.length > 0) {
        tx.update(memories)
          .set({ tier: "essential" })
          .where(inArray(memories.id, finalPromoteIds))
          .run()
      }
      if (demoteIds.length > 0) {
        tx.update(memories)
          .set({ tier: "searchable" })
          .where(inArray(memories.id, demoteIds))
          .run()
      }
    })
  }

  let updatedAgentsMd = false
  if (syncAgentsMd) {
    const existing = readBotAgentsMd(agentId, dataDir)
    let base = existing
    if (base === null) {
      const agentRow = database
        .select({ id: agents.id, name: agents.name, role: agents.role })
        .from(agents)
        .where(eq(agents.id, agentId))
        .get()
      base = buildInitialBotAgentsMd(
        agentRow ?? { id: agentId, name: agentId, role: null }
      )
    }
    const bullets = keptEssential.map((entry) => entry.note.content)
    const merged = mergeDistilledSection(base, bullets)
    if (existing === null || merged !== existing) {
      writeBotAgentsMd(agentId, merged, dataDir)
      updatedAgentsMd = true
    }
  }

  const essentialCount = keptEssential.length
  const searchableCount = surviving.length - essentialCount

  return {
    agentId,
    totalBefore,
    removedDuplicates: duplicateIds.length,
    demotedToSearchable: demoteIds.length,
    essentialCount,
    searchableCount,
    updatedAgentsMd,
  }
}

export type DistillAllOptions = {
  essentialCap?: number
  dataDir?: string
  syncAgentsMd?: boolean
  database?: DB
}

export function distillAllBots(options?: DistillAllOptions): DistillBotResult[] {
  const database = options?.database ?? db
  const agentRows = database.select({ id: agents.id }).from(agents).all()
  return agentRows.map((row) => distillBotMemories(row.id, options))
}

/* ──────────────────────── background distiller ─────────────────────── */

export type StartMemoryDistillerOptions = {
  intervalMs?: number
  initialDelayMs?: number
  essentialCap?: number
  dataDir?: string
  database?: DB
}

type DistillerState = {
  interval: ReturnType<typeof setInterval> | null
  initialTimer: ReturnType<typeof setTimeout> | null
  running: boolean
}

const globalForDistiller = globalThis as unknown as {
  __xirynMemoryDistiller?: DistillerState
}

function getDistillerState(): DistillerState {
  return (globalForDistiller.__xirynMemoryDistiller ??= {
    interval: null,
    initialTimer: null,
    running: false,
  })
}

export function startMemoryDistiller(options?: StartMemoryDistillerOptions): void {
  const state = getDistillerState()
  if (state.interval || state.initialTimer) return

  const intervalMs =
    options?.intervalMs && options.intervalMs > 0
      ? options.intervalMs
      : DISTILL_INTERVAL_MS
  const initialDelayMs =
    options?.initialDelayMs !== undefined && options.initialDelayMs >= 0
      ? options.initialDelayMs
      : INITIAL_SWEEP_DELAY_MS

  const distillOptions: DistillAllOptions = {
    essentialCap: options?.essentialCap,
    dataDir: options?.dataDir,
    database: options?.database,
  }

  const runSweep = () => {
    if (state.running) return
    state.running = true
    try {
      distillAllBots(distillOptions)
    } catch (error) {
      console.error("[xiryn] memory distiller sweep failed:", error)
    } finally {
      state.running = false
    }
  }

  state.initialTimer = setTimeout(() => {
    state.initialTimer = null
    runSweep()
  }, initialDelayMs)
  state.initialTimer.unref?.()

  state.interval = setInterval(runSweep, intervalMs)
  state.interval.unref?.()
}

export function stopMemoryDistiller(): void {
  const state = getDistillerState()
  if (state.initialTimer) {
    clearTimeout(state.initialTimer)
    state.initialTimer = null
  }
  if (state.interval) {
    clearInterval(state.interval)
    state.interval = null
  }
  state.running = false
}

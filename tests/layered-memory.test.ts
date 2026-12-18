import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { DB } from "@/db"
import * as schema from "@/db/schema"
import {
  BOT_AGENTS_MD_MAX_CHARS,
  botAgentsMdPath,
  botAgentsMdPromptSection,
  botWorkspaceDir,
  DISTILLED_END_MARKER,
  DISTILLED_START_MARKER,
  ensureBotAgentsMd,
  readBotAgentsMd,
  writeBotAgentsMd,
} from "@/lib/agent/bot-workspace"
import {
  DISTILL_INTERVAL_MS,
  distillAllBots,
  distillBotMemories,
  ESSENTIAL_MEMORY_CAP,
  searchMemories,
  startMemoryDistiller,
  stopMemoryDistiller,
} from "@/lib/agent/memory-distill"

function openTestDb(): { sqlite: Database.Database; db: DB } {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" }) as DB
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

function seedAgent(
  db: DB,
  overrides: { id?: string; name?: string; role?: string } = {}
) {
  return db
    .insert(schema.agents)
    .values({
      ...(overrides.id ? { id: overrides.id } : {}),
      name: overrides.name ?? "Nova",
      role: overrides.role ?? "Research assistant",
    })
    .returning()
    .get()
}

function seedMemory(
  db: DB,
  values: {
    id?: string
    agentId: string | null
    scope?: "bot" | "shared"
    content: string
    origin?: "bot" | "owner"
    tier?: "essential" | "searchable"
    createdAt?: Date
  }
) {
  return db
    .insert(schema.memories)
    .values({
      ...(values.id ? { id: values.id } : {}),
      agentId: values.agentId,
      scope: values.scope ?? (values.agentId ? "bot" : "shared"),
      content: values.content,
      origin: values.origin ?? "bot",
      tier: values.tier ?? "essential",
      createdAt: values.createdAt ?? new Date(),
    })
    .returning()
    .get()
}

describe("bot-workspace", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "botdeck-workspace-test-"))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it.each([
    "",
    ".",
    "..",
    "../escape",
    "a/b",
    "a\\b",
    ".hidden",
    "bot with space",
    "bot.dot",
    "bot\0null",
  ])("rejects unsafe agentId %j against path traversal", (badId) => {
    expect(() => botWorkspaceDir(badId, tmpDir)).toThrow(/Invalid agentId/)
    expect(() => botAgentsMdPath(badId, tmpDir)).toThrow(/Invalid agentId/)
    expect(() => readBotAgentsMd(badId, tmpDir)).toThrow(/Invalid agentId/)
    expect(() => writeBotAgentsMd(badId, "hello", tmpDir)).toThrow(/Invalid agentId/)
    expect(() => ensureBotAgentsMd({ id: badId, name: "Bad" }, tmpDir)).toThrow(
      /Invalid agentId/
    )
    expect(() => botAgentsMdPromptSection(badId, tmpDir)).toThrow(/Invalid agentId/)
  })

  it("resolves workspace and AGENTS.md paths under <dataDir>/bots/<agentId>", () => {
    const dir = botWorkspaceDir("agent_Alpha-01", tmpDir)
    const filePath = botAgentsMdPath("agent_Alpha-01", tmpDir)
    expect(dir).toBe(path.join(tmpDir, "bots", "agent_Alpha-01"))
    expect(filePath).toBe(path.join(tmpDir, "bots", "agent_Alpha-01", "AGENTS.md"))
  })

  it("reads null when missing or whitespace-only and writes atomically with capping", () => {
    expect(readBotAgentsMd("bot-1", tmpDir)).toBeNull()
    expect(botAgentsMdPromptSection("bot-1", tmpDir)).toBeNull()

    const written = writeBotAgentsMd("bot-1", "  # Custom\r\nLine two  \r\n", tmpDir)
    expect(written).toBe("# Custom\nLine two")
    expect(readBotAgentsMd("bot-1", tmpDir)).toBe("# Custom\nLine two")
    expect(botAgentsMdPromptSection("bot-1", tmpDir)).toBe(
      "# Bot Workspace Notes (AGENTS.md)\n# Custom\nLine two"
    )

    // Ensure atomic write cleaned up any temp files
    const files = fs.readdirSync(botWorkspaceDir("bot-1", tmpDir))
    expect(files).toEqual(["AGENTS.md"])

    // Whitespace-only content reads back as null
    writeBotAgentsMd("bot-1", "   \n\t  ", tmpDir)
    expect(readBotAgentsMd("bot-1", tmpDir)).toBeNull()

    // Overly long content is capped cleanly at BOT_AGENTS_MD_MAX_CHARS
    const longContent = Array.from(
      { length: 400 },
      (_, i) => `Line ${i}: ${"x".repeat(30)}`
    ).join("\n")
    const capped = writeBotAgentsMd("bot-1", longContent, tmpDir)
    expect(capped.length).toBeLessThanOrEqual(BOT_AGENTS_MD_MAX_CHARS)
    expect(readBotAgentsMd("bot-1", tmpDir)).toBe(capped)
  })

  it("ensureBotAgentsMd creates an initial file once and preserves existing contents", () => {
    const created = ensureBotAgentsMd(
      { id: "bot-ensure", name: "Atlas", role: "DevOps engineer" },
      tmpDir
    )
    expect(created).toContain("# Atlas — Workspace Notes")
    expect(created).toContain("Role: DevOps engineer")
    expect(created).toContain("## Durable Notes")
    expect(created).toContain(DISTILLED_START_MARKER)
    expect(created).toContain(DISTILLED_END_MARKER)

    // Custom edit should never be overwritten by a subsequent ensureBotAgentsMd call
    writeBotAgentsMd(
      "bot-ensure",
      "# Hand-written override\nAlways check prod logs.",
      tmpDir
    )
    const after = ensureBotAgentsMd(
      { id: "bot-ensure", name: "Atlas", role: "DevOps engineer" },
      tmpDir
    )
    expect(after).toBe("# Hand-written override\nAlways check prod logs.")
  })
})

describe("searchMemories", () => {
  let conn: { sqlite: Database.Database; db: DB }

  beforeEach(() => {
    conn = openTestDb()
  })

  afterEach(() => {
    conn.sqlite.close()
  })

  it("finds searchable tier memories, ranks accurately with token overlap, substring boost and recency", () => {
    const bot = seedAgent(conn.db, { id: "bot-search", name: "Searcher" })
    const t1 = new Date("2026-12-01T10:00:00.000Z")
    const t2 = new Date("2026-12-02T10:00:00.000Z")
    const t3 = new Date("2026-12-03T10:00:00.000Z")

    // Exact phrase + both tokens -> highest score
    seedMemory(conn.db, {
      id: "m-exact",
      agentId: bot.id,
      tier: "searchable",
      content: "Always run postgres migration before releasing backend",
      createdAt: t1,
    })
    // Both tokens but separated (no full phrase substring match)
    seedMemory(conn.db, {
      id: "m-both-split",
      agentId: bot.id,
      tier: "searchable",
      content: "Database migration checklist for local postgres cluster",
      createdAt: t2,
    })
    // Single token, older
    seedMemory(conn.db, {
      id: "m-one-old",
      agentId: bot.id,
      tier: "searchable",
      content: "Local postgres runs on port 5432",
      createdAt: t1,
    })
    // Single token, newer (should beat m-one-old via recency tiebreaker)
    seedMemory(conn.db, {
      id: "m-one-new",
      agentId: bot.id,
      tier: "searchable",
      content: "Backup postgres snapshots every Sunday",
      createdAt: t3,
    })
    // Unrelated note -> excluded
    seedMemory(conn.db, {
      id: "m-unrelated",
      agentId: bot.id,
      tier: "searchable",
      content: "Owner prefers oat milk in espresso",
      createdAt: t3,
    })
    // Essential tier note matching query
    seedMemory(conn.db, {
      id: "m-essential",
      agentId: bot.id,
      tier: "essential",
      content: "Postgres migration lock timeout is 5 seconds",
      createdAt: t3,
    })

    const searchableOnly = searchMemories(
      {
        agentId: bot.id,
        query: "postgres migration",
        tiers: ["searchable"],
      },
      conn.db
    )

    expect(searchableOnly.map((hit) => hit.id)).toEqual([
      "m-exact",
      "m-both-split",
      "m-one-new",
      "m-one-old",
    ])
    expect(searchableOnly[0].score).toBeGreaterThan(searchableOnly[1].score)
    expect(searchableOnly[1].score).toBeGreaterThan(searchableOnly[2].score)
    expect(searchableOnly[2].score).toBe(searchableOnly[3].score)
    expect(searchableOnly[2].createdAt).toBe(t3.getTime())
    expect(searchableOnly[3].createdAt).toBe(t1.getTime())
    expect(searchableOnly.every((hit) => hit.tier === "searchable")).toBe(true)

    // Default tiers include both searchable and essential
    const bothTiers = searchMemories(
      {
        agentId: bot.id,
        query: "postgres migration",
        limit: 2,
      },
      conn.db
    )
    expect(bothTiers).toHaveLength(2)
    expect(bothTiers.map((hit) => hit.id)).toEqual(["m-essential", "m-exact"])
  })

  it("strictly enforces agentId isolation and includeShared toggle", () => {
    const botA = seedAgent(conn.db, { id: "bot-a", name: "Alpha" })
    const botB = seedAgent(conn.db, { id: "bot-b", name: "Beta" })

    seedMemory(conn.db, {
      id: "m-a",
      agentId: botA.id,
      scope: "bot",
      tier: "searchable",
      content: "Project Phoenix uses Rust for telemetry",
    })
    seedMemory(conn.db, {
      id: "m-b",
      agentId: botB.id,
      scope: "bot",
      tier: "searchable",
      content: "Project Phoenix confidential roadmap for Beta",
    })
    seedMemory(conn.db, {
      id: "m-shared",
      agentId: null,
      scope: "shared",
      tier: "searchable",
      content: "Shared Phoenix workspace uses pnpm",
    })

    const aWithShared = searchMemories(
      { agentId: botA.id, query: "Phoenix", includeShared: true },
      conn.db
    )
    expect(aWithShared.map((h) => h.id).sort()).toEqual(["m-a", "m-shared"])

    const aWithoutShared = searchMemories(
      { agentId: botA.id, query: "Phoenix", includeShared: false },
      conn.db
    )
    expect(aWithoutShared.map((h) => h.id)).toEqual(["m-a"])

    // Null agentId must never leak any bot's private memories
    const sharedOnly = searchMemories(
      { agentId: null, query: "Phoenix", includeShared: true },
      conn.db
    )
    expect(sharedOnly.map((h) => h.id)).toEqual(["m-shared"])
    expect(sharedOnly[0].scope).toBe("shared")
  })
})

describe("distillBotMemories & background distiller", () => {
  let conn: { sqlite: Database.Database; db: DB }
  let tmpDir: string

  beforeEach(() => {
    conn = openTestDb()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "botdeck-distill-test-"))
  })

  afterEach(() => {
    stopMemoryDistiller()
    vi.useRealTimers()
    conn.sqlite.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it("exports expected default constants", () => {
    expect(ESSENTIAL_MEMORY_CAP).toBe(25)
    expect(DISTILL_INTERVAL_MS).toBe(30 * 60_000)
  })

  it("deduplicates normalized memories preferring owner origin over newer bot duplicates, then newest", () => {
    const bot = seedAgent(conn.db, { id: "bot-dedup", name: "Curator" })
    const t1 = new Date("2026-12-01T10:00:00.000Z")
    const t2 = new Date("2026-12-02T10:00:00.000Z")
    const t3 = new Date("2026-12-03T10:00:00.000Z")

    // Owner memory (older) vs Bot duplicate (newer) -> keep owner
    seedMemory(conn.db, {
      id: "owner-pref",
      agentId: bot.id,
      origin: "owner",
      content: "Prefers concise bullet answers.",
      createdAt: t1,
    })
    seedMemory(conn.db, {
      id: "bot-pref-dup",
      agentId: bot.id,
      origin: "bot",
      content: "  prefers   concise bullet answers! ",
      createdAt: t3,
    })

    // Bot duplicate (older) vs Bot duplicate (newer) -> keep newer
    seedMemory(conn.db, {
      id: "bot-old",
      agentId: bot.id,
      origin: "bot",
      content: "Uses TypeScript strict mode",
      createdAt: t1,
    })
    seedMemory(conn.db, {
      id: "bot-new",
      agentId: bot.id,
      origin: "bot",
      content: "Uses TypeScript, strict mode!",
      createdAt: t2,
    })

    const result = distillBotMemories(bot.id, {
      dataDir: tmpDir,
      database: conn.db,
    })

    expect(result).toEqual({
      agentId: bot.id,
      totalBefore: 4,
      removedDuplicates: 2,
      demotedToSearchable: 0,
      essentialCount: 2,
      searchableCount: 0,
      updatedAgentsMd: true,
    })

    const remaining = conn.db
      .select()
      .from(schema.memories)
      .where(eq(schema.memories.agentId, bot.id))
      .all()
    expect(remaining.map((r) => r.id).sort()).toEqual(["bot-new", "owner-pref"])
    expect(remaining.find((r) => r.id === "owner-pref")?.origin).toBe("owner")
  })

  it("demotes overflow past essentialCap to searchable without deleting and prioritizes owner memories", () => {
    const bot = seedAgent(conn.db, { id: "bot-cap", name: "Archivist" })
    const baseTime = Date.parse("2026-12-01T00:00:00.000Z")

    // 2 older owner-authored essential memories
    seedMemory(conn.db, {
      id: "own-1",
      agentId: bot.id,
      origin: "owner",
      tier: "essential",
      content: "Owner standing rule one",
      createdAt: new Date(baseTime + 1_000),
    })
    seedMemory(conn.db, {
      id: "own-2",
      agentId: bot.id,
      origin: "owner",
      tier: "essential",
      content: "Owner standing rule two",
      createdAt: new Date(baseTime + 2_000),
    })

    // 4 newer bot-authored essential memories
    for (let i = 1; i <= 4; i++) {
      seedMemory(conn.db, {
        id: `bot-${i}`,
        agentId: bot.id,
        origin: "bot",
        tier: "essential",
        content: `Bot memory number ${i} about deployment pipeline`,
        createdAt: new Date(baseTime + (10 + i) * 1_000),
      })
    }

    // 1 pre-existing searchable memory
    seedMemory(conn.db, {
      id: "already-searchable",
      agentId: bot.id,
      origin: "bot",
      tier: "searchable",
      content: "Historical archive about legacy Jenkins setup",
      createdAt: new Date(baseTime),
    })

    // Cap at 3 -> both owner memories + newest bot memory (bot-4) stay essential;
    // bot-1, bot-2, bot-3 are demoted to searchable (never deleted!)
    const result = distillBotMemories(bot.id, {
      essentialCap: 3,
      dataDir: tmpDir,
      database: conn.db,
    })

    expect(result).toEqual({
      agentId: bot.id,
      totalBefore: 7,
      removedDuplicates: 0,
      demotedToSearchable: 3,
      essentialCount: 3,
      searchableCount: 4,
      updatedAgentsMd: true,
    })

    const rows = conn.db
      .select()
      .from(schema.memories)
      .where(eq(schema.memories.agentId, bot.id))
      .all()
    // Zero rows deleted
    expect(rows).toHaveLength(7)

    const essentialIds = rows
      .filter((r) => r.tier === "essential")
      .map((r) => r.id)
      .sort()
    const searchableIds = rows
      .filter((r) => r.tier === "searchable")
      .map((r) => r.id)
      .sort()

    expect(essentialIds).toEqual(["bot-4", "own-1", "own-2"])
    expect(searchableIds).toEqual(["already-searchable", "bot-1", "bot-2", "bot-3"])

    // Demoted memories remain searchable via searchMemories
    const recalled = searchMemories(
      {
        agentId: bot.id,
        query: "deployment pipeline",
        tiers: ["searchable"],
        includeShared: false,
      },
      conn.db
    )
    expect(recalled.map((hit) => hit.id)).toEqual(["bot-3", "bot-2", "bot-1"])
  })

  it("syncs AGENTS.md distilled markers while preserving custom user text outside markers", () => {
    const bot = seedAgent(conn.db, { id: "bot-sync", name: "Writer" })

    const customBefore = [
      "# Writer Custom Notes",
      "Always write in British English.",
      "",
      DISTILLED_START_MARKER,
      "## Essential Memory",
      "- stale bullet that should be replaced",
      DISTILLED_END_MARKER,
      "",
      "## Footer Rules",
      "Never touch this custom footer.",
    ].join("\n")

    writeBotAgentsMd(bot.id, customBefore, tmpDir)

    seedMemory(conn.db, {
      id: "m-1",
      agentId: bot.id,
      origin: "owner",
      content: "Primary repo is /workspace/ghost",
    })
    seedMemory(conn.db, {
      id: "m-2",
      agentId: bot.id,
      origin: "bot",
      content: "Uses Vitest for unit tests",
    })

    const first = distillBotMemories(bot.id, { dataDir: tmpDir, database: conn.db })
    expect(first.updatedAgentsMd).toBe(true)

    const synced = readBotAgentsMd(bot.id, tmpDir)!
    expect(synced).toContain("# Writer Custom Notes\nAlways write in British English.")
    expect(synced).toContain("## Footer Rules\nNever touch this custom footer.")
    expect(synced).not.toContain("stale bullet that should be replaced")
    expect(synced).toContain("- Primary repo is /workspace/ghost")
    expect(synced).toContain("- Uses Vitest for unit tests")
    expect(synced.indexOf(DISTILLED_START_MARKER)).toBeLessThan(
      synced.indexOf(DISTILLED_END_MARKER)
    )

    // Running again with no changes is a no-op for AGENTS.md
    const second = distillBotMemories(bot.id, { dataDir: tmpDir, database: conn.db })
    expect(second.updatedAgentsMd).toBe(false)
  })

  it("appends distilled section when AGENTS.md exists without markers, and respects syncAgentsMd: false", () => {
    const bot = seedAgent(conn.db, { id: "bot-no-markers", name: "Nomark" })
    writeBotAgentsMd(bot.id, "# Pure Hand-Written\nKeep everything here.", tmpDir)

    seedMemory(conn.db, {
      id: "m-a",
      agentId: bot.id,
      content: "Timezone is Europe/Stockholm",
    })

    const skipSync = distillBotMemories(bot.id, {
      dataDir: tmpDir,
      syncAgentsMd: false,
      database: conn.db,
    })
    expect(skipSync.updatedAgentsMd).toBe(false)
    expect(readBotAgentsMd(bot.id, tmpDir)).toBe(
      "# Pure Hand-Written\nKeep everything here."
    )

    const withSync = distillBotMemories(bot.id, {
      dataDir: tmpDir,
      database: conn.db,
    })
    expect(withSync.updatedAgentsMd).toBe(true)
    const content = readBotAgentsMd(bot.id, tmpDir)!
    expect(content).toContain("# Pure Hand-Written\nKeep everything here.")
    expect(content).toContain(DISTILLED_START_MARKER)
    expect(content).toContain("- Timezone is Europe/Stockholm")
    expect(content).toContain(DISTILLED_END_MARKER)
  })

  it("distillAllBots runs across all agents and startMemoryDistiller is a singleton runner", () => {
    vi.useFakeTimers()

    const bot1 = seedAgent(conn.db, { id: "bot-all-1", name: "One" })
    const bot2 = seedAgent(conn.db, { id: "bot-all-2", name: "Two" })

    seedMemory(conn.db, {
      id: "b1-m1",
      agentId: bot1.id,
      content: "Bot one memory",
    })
    seedMemory(conn.db, {
      id: "b1-m2",
      agentId: bot1.id,
      content: "bot one memory!",
    })
    seedMemory(conn.db, {
      id: "b2-m1",
      agentId: bot2.id,
      content: "Bot two memory",
    })

    const results = distillAllBots({ dataDir: tmpDir, database: conn.db })
    expect(results).toHaveLength(2)
    expect(results.find((r) => r.agentId === bot1.id)?.removedDuplicates).toBe(1)
    expect(results.find((r) => r.agentId === bot2.id)?.essentialCount).toBe(1)

    // Add a fresh duplicate for bot2 and verify startMemoryDistiller sweeps it
    seedMemory(conn.db, {
      id: "b2-m2",
      agentId: bot2.id,
      content: "BOT TWO MEMORY.",
    })

    startMemoryDistiller({
      intervalMs: 60_000,
      initialDelayMs: 5_000,
      dataDir: tmpDir,
      database: conn.db,
    })
    // Calling a second time is a no-op singleton guard
    startMemoryDistiller({
      intervalMs: 1_000,
      initialDelayMs: 100,
      dataDir: tmpDir,
      database: conn.db,
    })

    // Before initialDelayMs, duplicate still exists
    expect(
      conn.db
        .select()
        .from(schema.memories)
        .where(eq(schema.memories.agentId, bot2.id))
        .all()
    ).toHaveLength(2)

    // Advance past initial deferred sweep
    vi.advanceTimersByTime(5_000)
    expect(
      conn.db
        .select()
        .from(schema.memories)
        .where(eq(schema.memories.agentId, bot2.id))
        .all()
    ).toHaveLength(1)

    // Add another duplicate and verify periodic interval sweep catches it
    seedMemory(conn.db, {
      id: "b2-m3",
      agentId: bot2.id,
      content: "Bot two memory!!",
    })
    vi.advanceTimersByTime(60_000)
    expect(
      conn.db
        .select()
        .from(schema.memories)
        .where(eq(schema.memories.agentId, bot2.id))
        .all()
    ).toHaveLength(1)
  })
})

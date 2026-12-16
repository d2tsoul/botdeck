import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { beforeEach, describe, expect, it } from "vitest"

import type { DB } from "@/db"
import * as schema from "@/db/schema"
import { resolveHomeHref } from "@/lib/home"

let db: DB

beforeEach(() => {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
})

function agent(name: string, createdAt: number) {
  return db
    .insert(schema.agents)
    .values({ name, role: "Test", createdAt: new Date(createdAt) })
    .returning()
    .get().id
}

function thread(agentId: string | null, activeAt: number, archived = false) {
  return db
    .insert(schema.threads)
    .values({
      agentId,
      activeAt: new Date(activeAt),
      archivedAt: archived ? new Date(activeAt) : null,
    })
    .returning()
    .get().id
}

describe("resolveHomeHref", () => {
  it("returns null when no agents exist", () => {
    expect(resolveHomeHref(db)).toBeNull()
    expect(resolveHomeHref(db, "issues")).toBeNull()
  })

  it("picks the most recently active thread across agents", () => {
    const a = agent("A", 1)
    const b = agent("B", 2)
    thread(a, 100)
    const latest = thread(b, 300)
    thread(a, 200)
    expect(resolveHomeHref(db)).toBe(`/a/${b}/${latest}`)
  })

  it("breaks activeAt ties by insertion order", () => {
    const a = agent("A", 1)
    thread(a, 100)
    const later = thread(a, 100)
    expect(resolveHomeHref(db)).toBe(`/a/${a}/${later}`)
  })

  it("skips archived threads", () => {
    const a = agent("A", 1)
    const live = thread(a, 100)
    thread(a, 500, true)
    expect(resolveHomeHref(db)).toBe(`/a/${a}/${live}`)
  })

  it("skips worker-session threads", () => {
    const a = agent("A", 1)
    const live = thread(a, 100)
    const worker = thread(a, 500)
    db.insert(schema.workerSessions)
      .values({ agentId: a, threadId: worker, title: "W" })
      .run()
    expect(resolveHomeHref(db)).toBe(`/a/${a}/${live}`)
  })

  it("skips threads without an agent", () => {
    const a = agent("A", 1)
    const live = thread(a, 100)
    thread(null, 500)
    expect(resolveHomeHref(db)).toBe(`/a/${a}/${live}`)
  })

  it("falls back to the first agent when all threads are archived", () => {
    const second = agent("Second", 20)
    const first = agent("First", 10)
    thread(second, 100, true)
    expect(resolveHomeHref(db)).toBe(`/a/${first}`)
  })

  it("falls back to the first agent when no threads exist", () => {
    const first = agent("First", 10)
    agent("Second", 20)
    expect(resolveHomeHref(db)).toBe(`/a/${first}`)
  })

  it("preserves ?view=issues on both targets", () => {
    const a = agent("A", 1)
    expect(resolveHomeHref(db, "issues")).toBe(`/a/${a}?view=issues`)
    const t = thread(a, 100)
    expect(resolveHomeHref(db, "issues")).toBe(`/a/${a}/${t}?view=issues`)
    expect(resolveHomeHref(db, "chat")).toBe(`/a/${a}/${t}`)
  })
})

describe("home page wiring", () => {
  const read = (file: string) =>
    fs.readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8")

  it("redirects / server-side and only renders the empty state with no bots", () => {
    const page = read("app/(workspace)/page.tsx")
    expect(page).toContain("resolveHomeHref(db, rawView)")
    expect(page).toMatch(/if \(href\) redirect\(href\)/)
    expect(page).toContain('getSetting("onboarding.setup")')
    expect(page).toContain("<FirstRunSetup")
    expect(page).toContain("<EmptyWorkspace />")
    expect(page).not.toContain("BotDeckHome")
  })

  it("removes the legacy BotDeckHome landing page", () => {
    expect(
      fs.existsSync(
        path.resolve(import.meta.dirname, "../components/workspace/botdeck-home.tsx")
      )
    ).toBe(false)
  })

  it("renders the Ghost A · Quiet empty state with a + New bot pill", () => {
    const empty = read("components/workspace/empty-workspace.tsx")
    expect(empty).toContain("A · Quiet")
    expect(empty).toContain("bg-[#0E0E10]")
    expect(empty).toContain("bg-[#1A1A1D]")
    expect(empty).toContain("rounded-[20px]")
    expect(empty).toContain("Helvetica_Neue")
    expect(empty).toContain("Create your first bot")
    expect(empty).toContain("New bot")
    expect(empty).toContain("openAgentDialog()")
  })
})

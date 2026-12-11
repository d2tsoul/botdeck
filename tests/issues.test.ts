import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { beforeEach, describe, expect, it } from "vitest"

import type { DB } from "@/db"
import * as schema from "@/db/schema"
import {
  countIssuesByStatus,
  createIssue,
  createIssueSchema,
  deleteIssue,
  getIssueById,
  listIssues,
  updateIssue,
} from "@/lib/issues"

let db: DB
let agentId: string

beforeEach(() => {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  agentId = db
    .insert(schema.agents)
    .values({ name: "Scout", role: "Triage" })
    .returning()
    .get().id
})

describe("issues", () => {
  it("creates an issue with defaults", () => {
    const issue = createIssue({ title: "  Fix login  " }, db)
    expect(issue).toMatchObject({
      identifier: "GH-1",
      title: "Fix login",
      description: null,
      status: "backlog",
      priority: "medium",
      labels: [],
      agentId: null,
    })
    expect(issue.createdAt).toBeInstanceOf(Date)
    expect(getIssueById(issue.id, db)).toEqual(issue)
  })

  it("numbers identifiers sequentially from the highest existing number", () => {
    const first = createIssue({ title: "One" }, db)
    const second = createIssue({ title: "Two" }, db)
    expect([first.identifier, second.identifier]).toEqual(["GH-1", "GH-2"])

    deleteIssue(first.id, db)
    expect(createIssue({ title: "Three" }, db).identifier).toBe("GH-3")
  })

  it("keeps legacy BOT- issues readable and numbers GH- issues after them", () => {
    const legacy = db
      .insert(schema.issues)
      .values({ identifier: "BOT-7", title: "Old one" })
      .returning()
      .get()
    expect(getIssueById(legacy.id, db)?.identifier).toBe("BOT-7")
    expect(listIssues({ search: "bot-7" }, db).map((i) => i.title)).toEqual(["Old one"])
    expect(createIssue({ title: "New one" }, db).identifier).toBe("GH-8")
    expect(createIssue({ title: "Next one" }, db).identifier).toBe("GH-9")
  })

  it("rejects invalid input", () => {
    expect(() => createIssue({ title: "   " }, db)).toThrow()
    expect(createIssueSchema.safeParse({ title: "x", status: "open" }).success).toBe(
      false
    )
    expect(createIssueSchema.safeParse({ title: "x", priority: "p0" }).success).toBe(
      false
    )
  })

  it("filters by status, agent, priority and search", () => {
    const a = createIssue(
      { title: "Crawl docs", status: "in_progress", priority: "high", agentId },
      db
    )
    const b = createIssue(
      { title: "Write summary", description: "Weekly 100% report", priority: "low" },
      db
    )
    const c = createIssue({ title: "Ship release", status: "done", agentId }, db)

    const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort()

    expect(ids(listIssues({}, db))).toEqual(ids([a, b, c]))
    expect(ids(listIssues({ status: "in_progress" }, db))).toEqual([a.id])
    expect(ids(listIssues({ agentId }, db))).toEqual(ids([a, c]))
    expect(ids(listIssues({ agentId: null }, db))).toEqual([b.id])
    expect(ids(listIssues({ priority: "low" }, db))).toEqual([b.id])
    expect(ids(listIssues({ search: "CRAWL" }, db))).toEqual([a.id])
    expect(ids(listIssues({ search: "100%" }, db))).toEqual([b.id])
    expect(ids(listIssues({ search: "gh-3" }, db))).toEqual([c.id])
    expect(listIssues({ search: "50%" }, db)).toEqual([])
    expect(ids(listIssues({ agentId, status: "done" }, db))).toEqual([c.id])
  })

  it("lists newest first", () => {
    createIssue({ title: "One" }, db)
    createIssue({ title: "Two" }, db)
    expect(listIssues({}, db).map((i) => i.identifier)).toEqual(["GH-2", "GH-1"])
  })

  it("updates an issue and bumps updatedAt", () => {
    const issue = createIssue({ title: "Draft" }, db)
    const updated = updateIssue(
      issue.id,
      { status: "in_review", labels: ["bug", "ui"], agentId },
      db
    )
    expect(updated).toMatchObject({
      title: "Draft",
      status: "in_review",
      labels: ["bug", "ui"],
      agentId,
    })
    expect(updated!.updatedAt.getTime()).toBeGreaterThanOrEqual(issue.updatedAt.getTime())
    expect(updateIssue("missing", { title: "x" }, db)).toBeUndefined()
  })

  it("unassigns issues when their agent is deleted", () => {
    const issue = createIssue({ title: "Orphan", agentId }, db)
    db.delete(schema.agents).run()
    expect(getIssueById(issue.id, db)?.agentId).toBeNull()
  })

  it("deletes an issue", () => {
    const issue = createIssue({ title: "Temp" }, db)
    expect(deleteIssue(issue.id, db)).toBe(true)
    expect(getIssueById(issue.id, db)).toBeUndefined()
    expect(deleteIssue(issue.id, db)).toBe(false)
  })

  it("counts issues by status, including empty ones", () => {
    createIssue({ title: "A" }, db)
    createIssue({ title: "B" }, db)
    createIssue({ title: "C", status: "done" }, db)
    expect(countIssuesByStatus(db)).toEqual({
      triage: 0,
      backlog: 2,
      in_progress: 0,
      in_review: 0,
      done: 1,
    })
  })
})

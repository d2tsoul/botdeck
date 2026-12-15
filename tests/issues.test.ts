import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { eq } from "drizzle-orm"
import { beforeEach, describe, expect, it } from "vitest"

import type { DB } from "@/db"
import * as schema from "@/db/schema"
import {
  addIssueComment,
  countIssuesByStatus,
  createIssue,
  createIssueSchema,
  deleteIssue,
  getIssueById,
  IssueLinkError,
  listIssueComments,
  listIssues,
  updateIssue,
  wouldCreateCycle,
} from "@/lib/issues"
import { createMilestone, listMilestones } from "@/lib/milestones"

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
      milestoneId: null,
      blockedBy: [],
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
      milestoneId: null,
      blockedBy: [],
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

  it("migrates an empty database with milestones, relations and a null milestone_id", () => {
    const sqlite = new Database(":memory:")
    const fresh = drizzle({ client: sqlite, schema, casing: "snake_case" })
    migrate(fresh, {
      migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations"),
    })
    const tables = sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .all()
      .map((row) => (row as { name: string }).name)
    expect(tables).toEqual(expect.arrayContaining(["milestones", "issue_relations"]))
    const columns = sqlite.prepare("pragma table_info(issues)").all() as {
      name: string
    }[]
    expect(columns.map((c) => c.name)).toContain("milestone_id")
    expect(listMilestones(fresh)).toEqual([])
    expect(createIssue({ title: "Old" }, fresh).milestoneId).toBeNull()
    sqlite.close()
  })

  it("round-trips milestoneId and blockedBy, dropping duplicate blockers", () => {
    const milestone = createMilestone({ name: "M1" }, db)
    const a = createIssue({ title: "A" }, db)
    const b = createIssue({ title: "B" }, db)
    const c = createIssue(
      { title: "C", milestoneId: milestone.id, blockedBy: [a.id, a.id, b.id] },
      db
    )
    expect(c).toMatchObject({ milestoneId: milestone.id, blockedBy: [a.id, b.id] })
    expect(getIssueById(c.id, db)?.blockedBy.sort()).toEqual([a.id, b.id].sort())
    // blockedBy replaces the whole set; leaving it out keeps it
    expect(updateIssue(c.id, { blockedBy: [b.id] }, db)?.blockedBy).toEqual([b.id])
    expect(updateIssue(c.id, { title: "C2" }, db)?.blockedBy).toEqual([b.id])
    expect(updateIssue(c.id, { milestoneId: null }, db)?.milestoneId).toBeNull()
    expect(listIssues({}, db).find((i) => i.id === c.id)?.blockedBy).toEqual([b.id])
  })

  it("filters by milestone, including issues in none", () => {
    const milestone = createMilestone({ name: "M1" }, db)
    const a = createIssue({ title: "A", milestoneId: milestone.id }, db)
    const b = createIssue({ title: "B" }, db)
    expect(listIssues({ milestoneId: milestone.id }, db).map((i) => i.id)).toEqual([a.id])
    expect(listIssues({ milestoneId: null }, db).map((i) => i.id)).toEqual([b.id])
  })

  it("refuses self-blocks, unknown ids and cycles without writing anything", () => {
    const a = createIssue({ title: "A" }, db)
    const b = createIssue({ title: "B", blockedBy: [a.id] }, db)
    const c = createIssue({ title: "C", blockedBy: [b.id] }, db)
    const relationCount = () => db.select().from(schema.issueRelations).all().length
    const refuse = (fn: () => unknown, message: string) => {
      expect(fn).toThrow(IssueLinkError)
      expect(fn).toThrow(message)
    }

    refuse(
      () => updateIssue(a.id, { blockedBy: [a.id] }, db),
      "An issue can't block itself."
    )
    refuse(
      () => updateIssue(a.id, { blockedBy: ["nope"] }, db),
      "Blocking issue does not exist."
    )
    refuse(
      () => updateIssue(a.id, { milestoneId: "nope" }, db),
      "Milestone does not exist."
    )
    refuse(
      () => createIssue({ title: "D", blockedBy: ["nope"] }, db),
      "Blocking issue does not exist."
    )
    // Direct (A↔B) and transitive (A→C→B→A) cycles
    refuse(
      () => updateIssue(a.id, { title: "Renamed", blockedBy: [b.id] }, db),
      "That link would create a cycle."
    )
    refuse(
      () => updateIssue(a.id, { blockedBy: [c.id] }, db),
      "That link would create a cycle."
    )

    expect(relationCount()).toBe(2)
    expect(getIssueById(a.id, db)).toMatchObject({ title: "A", blockedBy: [] })
    expect(listIssues({}, db)).toHaveLength(3)
  })

  it("detects direct and transitive cycles with a DFS", () => {
    const a = createIssue({ title: "A" }, db)
    const b = createIssue({ title: "B", blockedBy: [a.id] }, db)
    const c = createIssue({ title: "C", blockedBy: [b.id] }, db)
    const d = createIssue({ title: "D" }, db)
    expect(wouldCreateCycle(a.id, [a.id], db)).toBe(true)
    expect(wouldCreateCycle(a.id, [b.id], db)).toBe(true)
    expect(wouldCreateCycle(a.id, [c.id], db)).toBe(true)
    expect(wouldCreateCycle(a.id, [d.id], db)).toBe(false)
    expect(wouldCreateCycle(c.id, [a.id, d.id], db)).toBe(false)
  })

  it("cascades relation rows when an issue is deleted", () => {
    const a = createIssue({ title: "A" }, db)
    const b = createIssue({ title: "B", blockedBy: [a.id] }, db)
    const c = createIssue({ title: "C" }, db)
    updateIssue(a.id, { blockedBy: [c.id] }, db)
    expect(deleteIssue(a.id, db)).toBe(true)
    expect(getIssueById(b.id, db)?.blockedBy).toEqual([])
    expect(db.select().from(schema.issueRelations).all()).toEqual([])
  })

  it("clears milestoneId when its milestone is deleted", () => {
    const milestone = createMilestone({ name: "M1" }, db)
    const issue = createIssue({ title: "A", milestoneId: milestone.id }, db)
    db.delete(schema.milestones).run()
    expect(getIssueById(issue.id, db)?.milestoneId).toBeNull()
  })
})

describe("issue comments", () => {
  it("adds trimmed comments and lists them oldest first", () => {
    const issue = createIssue({ title: "A" }, db)
    const first = addIssueComment(issue.id, { body: "  first  " }, "user", db)
    const second = addIssueComment(issue.id, { body: "second" }, "orchestrator", db)
    expect(first).toMatchObject({ body: "first", authorType: "user", agentId: null })
    expect(second).toMatchObject({ body: "second", authorType: "orchestrator" })
    // Same millisecond: rowid keeps insertion order
    db.update(schema.issueComments)
      .set({ createdAt: new Date(1000) })
      .run()
    expect(listIssueComments(issue.id, db).map((c) => c.body)).toEqual([
      "first",
      "second",
    ])
  })

  it("orders by createdAt before rowid", () => {
    const issue = createIssue({ title: "A" }, db)
    const a = addIssueComment(issue.id, { body: "a" }, "user", db)!
    addIssueComment(issue.id, { body: "b" }, "user", db)
    db.update(schema.issueComments)
      .set({ createdAt: new Date(Date.now() + 60_000) })
      .where(eq(schema.issueComments.id, a.id))
      .run()
    expect(listIssueComments(issue.id, db).map((c) => c.body)).toEqual(["b", "a"])
  })

  it("stores agentId only for agent comments", () => {
    const issue = createIssue({ title: "A" }, db)
    expect(addIssueComment(issue.id, { body: "x", agentId }, "agent", db)?.agentId).toBe(
      agentId
    )
    expect(
      addIssueComment(issue.id, { body: "y", agentId }, "user", db)?.agentId
    ).toBeNull()
  })

  it("returns undefined for an unknown issue", () => {
    expect(addIssueComment("missing", { body: "hi" }, "user", db)).toBeUndefined()
    expect(listIssueComments("missing", db)).toEqual([])
  })

  it("rejects empty, whitespace-only and overlong bodies", () => {
    const issue = createIssue({ title: "A" }, db)
    expect(() => addIssueComment(issue.id, { body: "   " }, "user", db)).toThrow()
    expect(() =>
      addIssueComment(issue.id, { body: "x".repeat(10_001) }, "user", db)
    ).toThrow()
    expect(
      addIssueComment(issue.id, { body: "x".repeat(10_000) }, "user", db)
    ).toBeDefined()
  })

  it("deletes comments with their issue", () => {
    const issue = createIssue({ title: "A" }, db)
    addIssueComment(issue.id, { body: "hi" }, "user", db)
    deleteIssue(issue.id, db)
    expect(db.select().from(schema.issueComments).all()).toEqual([])
  })
})

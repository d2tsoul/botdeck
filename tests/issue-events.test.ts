import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as commentRoute } from "@/app/api/issues/[id]/comments/route"
import { DELETE as deleteRoute, PATCH as patchRoute } from "@/app/api/issues/[id]/route"
import { GET as eventsRoute } from "@/app/api/issues/events/route"
import { POST as createRoute } from "@/app/api/issues/route"
import { POST as createMilestoneRoute } from "@/app/api/milestones/route"
import * as schema from "@/db/schema"
import { createIssueTools } from "@/lib/agent/tools"
import { listIssueEvents, pruneIssueEvents, recordIssueEvent } from "@/lib/issue-events"
import { createIssue, createIssuesFromReplyText, updateIssue } from "@/lib/issues"

function openTestDb(file = ":memory:") {
  const sqlite = new Database(file)
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  DATA_DIR: "",
  DB_PATH: ":memory:",
}))

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn!.sqlite.close()
  current.conn = null
})

const json = (url: string, method: string, body?: unknown, headers = {}) =>
  new Request(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const params = (id: string) => ({ params: Promise.resolve({ id }) })

async function createViaApi(body: unknown) {
  const res = await createRoute(json("/api/issues", "POST", body))
  expect(res.status).toBe(201)
  return (await res.json()).issue as { id: string; identifier: string }
}

async function patchViaApi(id: string, body: unknown) {
  return patchRoute(json(`/api/issues/${id}`, "PATCH", body), params(id))
}

async function poll(query = "") {
  const res = await eventsRoute(new Request(`http://localhost/api/issues/events${query}`))
  return { status: res.status, body: await res.json() }
}

const allEvents = () => listIssueEvents(0, 1000)

describe("issue events through the API routes", () => {
  it("records every event type with its data", async () => {
    const mres = await createMilestoneRoute(
      json("/api/milestones", "POST", { name: "Alpha" })
    )
    const { milestone } = await mres.json()
    const blocker = await createViaApi({ title: "Blocker" })
    const issue = await createViaApi({
      title: "Ship it",
      priority: "high",
      milestoneId: milestone.id,
    })
    expect((await patchViaApi(issue.id, { blockedBy: [blocker.id] })).status).toBe(200)
    expect((await patchViaApi(issue.id, { blockedBy: [] })).status).toBe(200)
    const cres = await commentRoute(
      json(`/api/issues/${issue.id}/comments`, "POST", { body: "On it" }),
      params(issue.id)
    )
    const { comment } = await cres.json()
    expect(
      (await deleteRoute(json(`/api/issues/${blocker.id}`, "DELETE"), params(blocker.id)))
        .status
    ).toBe(200)

    const { status, body } = await poll()
    expect(status).toBe(200)
    expect(body.events.map((e: { type: string }) => e.type)).toEqual([
      "milestone.created",
      "issue.created",
      "issue.created",
      "link.added",
      "link.removed",
      "comment.created",
      "issue.deleted",
    ])
    const [m, , created, added, removed, commented, deleted] = body.events
    expect(m).toMatchObject({
      milestoneId: milestone.id,
      issueId: null,
      data: { name: "Alpha" },
    })
    expect(created).toMatchObject({
      issueId: issue.id,
      milestoneId: milestone.id,
      data: {
        identifier: issue.identifier,
        title: "Ship it",
        status: "backlog",
        priority: "high",
        agentId: null,
        milestoneId: milestone.id,
      },
    })
    expect(added).toMatchObject({ issueId: issue.id, data: { blockedById: blocker.id } })
    expect(removed).toMatchObject({
      issueId: issue.id,
      data: { blockedById: blocker.id },
    })
    expect(commented).toMatchObject({
      issueId: issue.id,
      data: { commentId: comment.id, authorType: "user", agentId: null },
    })
    expect(deleted).toMatchObject({
      issueId: blocker.id,
      data: { identifier: blocker.identifier },
    })
    expect(body.events.every((e: { createdAt: unknown }) => e.createdAt)).toBe(true)
    expect(body.lastSeq).toBe(body.events.at(-1).seq)
  })

  it("keeps a deleted issue's events queryable", async () => {
    const issue = await createViaApi({ title: "Gone soon" })
    await patchViaApi(issue.id, { status: "in_progress" })
    await deleteRoute(json(`/api/issues/${issue.id}`, "DELETE"), params(issue.id))
    expect(
      allEvents()
        .filter((e) => e.issueId === issue.id)
        .map((e) => e.type)
    ).toEqual(["issue.created", "issue.updated", "issue.deleted"])
  })

  it("records one event per added or removed blocker", async () => {
    const a = await createViaApi({ title: "A" })
    const b = await createViaApi({ title: "B" })
    const c = await createViaApi({ title: "C" })
    const issue = await createViaApi({ title: "D", blockedBy: [a.id, b.id] })
    const before = allEvents().length
    await patchViaApi(issue.id, { blockedBy: [b.id, c.id] })
    const after = allEvents().slice(before)
    expect(after.map((e) => [e.type, e.data.blockedById])).toEqual([
      ["link.added", c.id],
      ["link.removed", a.id],
    ])
  })

  it("a status-only change writes exactly one issue.updated event", async () => {
    const issue = await createViaApi({ title: "Status" })
    const first = await poll()
    expect((await patchViaApi(issue.id, { status: "in_progress" })).status).toBe(200)
    const next = await poll(`?after=${first.body.lastSeq}`)
    expect(next.body.events).toHaveLength(1)
    expect(next.body.events[0]).toMatchObject({
      type: "issue.updated",
      issueId: issue.id,
      data: { changes: { status: { from: "backlog", to: "in_progress" } } },
    })
    expect(Object.keys(next.body.events[0].data.changes)).toEqual(["status"])
  })

  it("a no-op PATCH writes no event", async () => {
    const blocker = await createViaApi({ title: "Blocker" })
    const issue = await createViaApi({
      title: "Same",
      labels: ["x"],
      blockedBy: [blocker.id],
    })
    const before = allEvents().length
    const res = await patchViaApi(issue.id, {
      title: "Same",
      status: "backlog",
      labels: ["x"],
      description: null,
      blockedBy: [blocker.id],
    })
    expect(res.status).toBe(200)
    expect(allEvents()).toHaveLength(before)
  })

  it("a refused cycle link writes no event", async () => {
    const a = await createViaApi({ title: "A" })
    const b = await createViaApi({ title: "B", blockedBy: [a.id] })
    const before = allEvents().length
    const res = await patchViaApi(a.id, { status: "done", blockedBy: [b.id] })
    expect(res.status).toBe(400)
    expect(allEvents()).toHaveLength(before)
  })

  it("a refused create or comment writes no event", async () => {
    const res = await createRoute(
      json("/api/issues", "POST", { title: "X", agentId: "no-such-agent" })
    )
    expect(res.status).toBe(400)
    const issue = await createViaApi({ title: "Y" })
    const before = allEvents().length
    const cres = await commentRoute(
      json(
        `/api/issues/${issue.id}/comments`,
        "POST",
        { body: "Hi", agentId: "no-such-agent" },
        { authorization: "Bearer t" }
      ),
      params(issue.id)
    )
    expect(cres.status).toBe(400)
    expect(updateIssue("missing", { status: "done" })).toBeUndefined()
    expect(allEvents()).toHaveLength(before)
  })
})

describe("GET /api/issues/events cursor", () => {
  it("returns events after the cursor, honours limit, and echoes after when empty", async () => {
    for (const title of ["1", "2", "3"]) await createViaApi({ title })
    const all = await poll()
    const seqs = all.body.events.map((e: { seq: number }) => e.seq)
    expect(seqs).toHaveLength(3)
    expect([...seqs].sort((x, y) => x - y)).toEqual(seqs)

    const page = await poll(`?after=${seqs[0]}&limit=1`)
    expect(page.body.events.map((e: { seq: number }) => e.seq)).toEqual([seqs[1]])
    expect(page.body.lastSeq).toBe(seqs[1])

    const empty = await poll(`?after=${seqs[2]}`)
    expect(empty.body).toEqual({ events: [], lastSeq: seqs[2] })
    expect((await poll("?after=999")).body).toEqual({ events: [], lastSeq: 999 })
  })

  it("defaults limit to 500 and allows up to 1000", async () => {
    const { db } = current.conn!
    db.transaction((tx) => {
      for (let i = 0; i < 600; i++)
        recordIssueEvent(tx, { type: "milestone.created", data: { name: `${i}` } })
    })
    expect((await poll()).body.events).toHaveLength(500)
    expect((await poll("?limit=1000")).body.events).toHaveLength(600)
  })

  it.each([
    "?after=-1",
    "?after=1.5",
    "?after=abc",
    "?after=",
    "?limit=-1",
    "?limit=0",
    "?limit=1001",
    "?limit=2.5",
  ])("answers 400 for %s", async (query) => {
    const res = await poll(query)
    expect(res.status).toBe(400)
    expect(res.body.error).toEqual(expect.any(String))
  })
})

describe("issue events from other writers", () => {
  it("issue_update from createIssueTools writes to the injected db", async () => {
    const other = openTestDb()
    try {
      const agent = other.db
        .insert(schema.agents)
        .values({ name: "Scout", role: "Triage" })
        .returning()
        .get()
      const tools = createIssueTools({ current: () => agent, threadId: "t" }, other.db)
      const options = { toolCallId: "call", messages: [], context: {} } as never
      const made = (await tools.issue_create.execute!(
        { title: "Tool task", priority: "medium", status: "backlog" },
        options
      )) as { id: string }
      await tools.issue_update.execute!({ id: made.id, status: "done" }, options)
      expect(listIssueEvents(0, 500, other.db).map((e) => e.type)).toEqual([
        "issue.created",
        "issue.updated",
      ])
      expect(listIssueEvents(0, 500, other.db)[1].data).toEqual({
        changes: { status: { from: "backlog", to: "done" } },
      })
      expect(allEvents()).toEqual([])
    } finally {
      other.sqlite.close()
    }
  })

  it("createIssuesFromReplyText records issue.created", () => {
    const text = '```ghost-task\n{"title":"From reply","priority":"low"}\n```'
    const { created } = createIssuesFromReplyText(text, null, current.conn!.db)
    expect(allEvents()).toMatchObject([
      {
        type: "issue.created",
        issueId: created[0].id,
        data: { title: "From reply", priority: "low", identifier: "GH-1" },
      },
    ])
  })
})

describe("pruneIssueEvents", () => {
  it("deletes only events older than 30 days and never reuses a seq", () => {
    const { db, sqlite } = current.conn!
    const day = 24 * 60 * 60_000
    const now = Date.UTC(2026, 11, 15)
    for (const name of ["old", "edge", "new"])
      db.transaction((tx) =>
        recordIssueEvent(tx, { type: "milestone.created", data: { name } })
      )
    const [old, edge, fresh] = allEvents()
    const setAge = sqlite.prepare("update issue_events set created_at = ? where seq = ?")
    setAge.run(now - 31 * day, old.seq)
    setAge.run(now - 30 * day, edge.seq)
    setAge.run(now - day, fresh.seq)
    // The newest event is the one pruned, to prove its seq isn't reused
    setAge.run(now - 40 * day, fresh.seq)

    expect(pruneIssueEvents(now)).toBe(2)
    expect(allEvents().map((e) => e.seq)).toEqual([edge.seq])

    createIssue({ title: "After prune" })
    const latest = allEvents().at(-1)!
    expect(latest.seq).toBeGreaterThan(fresh.seq)
  })
})

describe("persistence", () => {
  it("events survive reopening the database file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xiryn-issue-events-"))
    try {
      const file = path.join(dir, "test.db")
      const first = openTestDb(file)
      createIssue({ title: "Persisted" }, first.db)
      first.sqlite.close()
      const second = openTestDb(file)
      try {
        expect(listIssueEvents(0, 500, second.db)).toMatchObject([
          { seq: 1, type: "issue.created", data: { title: "Persisted" } },
        ])
      } finally {
        second.sqlite.close()
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

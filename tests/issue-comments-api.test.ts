import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET as listRoute, POST as postRoute } from "@/app/api/issues/[id]/comments/route"
import { DELETE as deleteIssueRoute } from "@/app/api/issues/[id]/route"
import * as schema from "@/db/schema"
import { subscribe, type XirynEvent } from "@/lib/events"
import { createIssue } from "@/lib/issues"

function openTestDb() {
  const sqlite = new Database(":memory:")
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
}))

let issueId: string
let identifier: string
let agentId: string

beforeEach(() => {
  current.conn = openTestDb()
  const issue = createIssue({ title: "Ship comments" }, current.conn.db)
  issueId = issue.id
  identifier = issue.identifier
  agentId = current.conn.db
    .insert(schema.agents)
    .values({ name: "Scout", role: "Engineer" })
    .returning()
    .get().id
})

afterEach(() => {
  current.conn!.sqlite.close()
  current.conn = null
})

const params = (id: string) => ({ params: Promise.resolve({ id }) })

const post = (body: unknown, { id = issueId, token = false } = {}) =>
  postRoute(
    new Request(`http://localhost/api/issues/${id}/comments`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: "Bearer test-token" } : {}),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    params(id)
  )

const list = (id = issueId) =>
  listRoute(new Request(`http://localhost/api/issues/${id}/comments`), params(id))

describe("GET /api/issues/[id]/comments", () => {
  it("lists comments oldest first", async () => {
    await post({ body: "first" })
    await post({ body: "second" }, { token: true })
    await post({ body: "third" })
    const res = await list()
    expect(res.status).toBe(200)
    const { comments } = await res.json()
    expect(comments.map((c: { body: string }) => c.body)).toEqual([
      "first",
      "second",
      "third",
    ])
  })

  it("404s for an unknown issue", async () => {
    const res = await list("missing")
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Issue not found." })
  })
})

describe("POST /api/issues/[id]/comments", () => {
  it("records a browser comment as the user and ignores agentId", async () => {
    const res = await post({ body: "  Looks good  ", agentId })
    expect(res.status).toBe(201)
    const { comment } = await res.json()
    expect(comment).toMatchObject({
      issueId,
      body: "Looks good",
      authorType: "user",
      agentId: null,
    })
  })

  it("records a token request as the orchestrator", async () => {
    const res = await post({ body: "Routed to claude" }, { token: true })
    expect(res.status).toBe(201)
    expect((await res.json()).comment).toMatchObject({
      authorType: "orchestrator",
      agentId: null,
    })
  })

  it("records a token request with agentId as that agent", async () => {
    const res = await post({ body: "PR opened", agentId }, { token: true })
    expect(res.status).toBe(201)
    expect((await res.json()).comment).toMatchObject({ authorType: "agent", agentId })
  })

  it.each([
    ["invalid JSON", "{not json", false],
    ["an empty body", { body: "" }, false],
    ["a whitespace-only body", { body: "   \n " }, false],
    ["a body over 10000 characters", { body: "x".repeat(10_001) }, false],
    ["an unknown agentId", { body: "hi", agentId: "nope" }, true],
  ])("400s for %s", async (_, body, token) => {
    const res = await post(body, { token })
    expect(res.status).toBe(400)
    const { error } = await res.json()
    expect(error).toEqual(expect.any(String))
    expect(error.length).toBeGreaterThan(0)
    expect(current.conn!.db.select().from(schema.issueComments).all()).toEqual([])
  })

  it("404s for an unknown issue", async () => {
    const res = await post({ body: "hi" }, { id: "missing" })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Issue not found." })
  })

  it("emits issues-changed on success and nothing on failure", async () => {
    const events: XirynEvent[] = []
    const unsubscribe = subscribe((event) => events.push(event))
    try {
      await post({ body: "" })
      await post({ body: "hi" }, { id: "missing" })
      await post({ body: "hi", agentId: "nope" }, { token: true })
      expect(events).toEqual([])
      await post({ body: "hi" })
      expect(events).toEqual([
        { type: "issues-changed", issueId, identifier, action: "updated", via: "web" },
      ])
    } finally {
      unsubscribe()
    }
  })

  it("deletes comments when the issue is deleted", async () => {
    await post({ body: "one" })
    await post({ body: "two" }, { token: true })
    const res = await deleteIssueRoute(
      new Request(`http://localhost/api/issues/${issueId}`, { method: "DELETE" }),
      params(issueId)
    )
    expect(res.status).toBe(200)
    expect(current.conn!.db.select().from(schema.issueComments).all()).toEqual([])
  })
})

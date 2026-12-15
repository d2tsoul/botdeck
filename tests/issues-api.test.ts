import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET as listRoute, POST as createRoute } from "@/app/api/issues/route"
import {
  DELETE as deleteRoute,
  GET as getRoute,
  PATCH as patchRoute,
} from "@/app/api/issues/[id]/route"
import * as schema from "@/db/schema"
import { subscribe, type XirynEvent } from "@/lib/events"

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

let conn: ReturnType<typeof openTestDb>
let agentId: string

beforeEach(() => {
  conn = openTestDb()
  current.conn = conn
  agentId = conn.db
    .insert(schema.agents)
    .values({ name: "Scout", role: "Triage" })
    .returning()
    .get().id
})

afterEach(() => {
  conn.sqlite.close()
  current.conn = null
})

function jsonRequest(url: string, method: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

function idCtx(id: string) {
  return { params: Promise.resolve({ id }) }
}

describe("POST /api/issues", () => {
  it("creates an issue with defaults and returns 201", async () => {
    const res = await createRoute(
      jsonRequest("http://localhost/api/issues", "POST", { title: "  Fix login  " })
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.issue).toMatchObject({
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
  })

  it("creates an issue with explicit fields", async () => {
    const res = await createRoute(
      jsonRequest("http://localhost/api/issues", "POST", {
        title: "Ship API",
        description: "Expose CRUD endpoints",
        status: "in_progress",
        priority: "high",
        labels: ["api", "backend"],
        agentId,
      })
    )
    expect(res.status).toBe(201)
    const { issue } = await res.json()
    expect(issue).toMatchObject({
      identifier: "GH-1",
      title: "Ship API",
      description: "Expose CRUD endpoints",
      status: "in_progress",
      priority: "high",
      labels: ["api", "backend"],
      agentId,
      milestoneId: null,
      blockedBy: [],
    })
  })

  it("returns 400 on validation errors, malformed JSON, and unknown agentId", async () => {
    const blankTitle = await createRoute(
      jsonRequest("http://localhost/api/issues", "POST", { title: "   " })
    )
    expect(blankTitle.status).toBe(400)
    expect(await blankTitle.json()).toEqual({ error: expect.any(String) })

    const badStatus = await createRoute(
      jsonRequest("http://localhost/api/issues", "POST", {
        title: "Test",
        status: "open",
      })
    )
    expect(badStatus.status).toBe(400)
    expect(await badStatus.json()).toEqual({ error: expect.any(String) })

    const badJson = await createRoute(
      new Request("http://localhost/api/issues", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not-json",
      })
    )
    expect(badJson.status).toBe(400)
    expect(await badJson.json()).toEqual({ error: "Invalid JSON body." })

    const missingAgent = await createRoute(
      jsonRequest("http://localhost/api/issues", "POST", {
        title: "Orphan",
        agentId: "nonexistent-agent",
      })
    )
    expect(missingAgent.status).toBe(400)
    expect(await missingAgent.json()).toEqual({ error: "Assigned agent does not exist." })
  })
})

describe("GET /api/issues", () => {
  it("lists issues with status counts and supports status, agentId, priority, and q filters", async () => {
    const create = async (payload: Record<string, unknown>) => {
      const res = await createRoute(
        jsonRequest("http://localhost/api/issues", "POST", payload)
      )
      return (await res.json()).issue as { id: string; identifier: string }
    }

    const a = await create({
      title: "Crawl docs",
      status: "in_progress",
      priority: "high",
      agentId,
    })
    const b = await create({
      title: "Write summary",
      description: "Weekly 100% report",
      priority: "low",
    })
    const c = await create({
      title: "Ship release",
      status: "done",
      agentId,
    })

    const allRes = await listRoute(new Request("http://localhost/api/issues"))
    expect(allRes.status).toBe(200)
    const allBody = await allRes.json()
    expect(allBody.issues.map((i: { id: string }) => i.id)).toEqual([c.id, b.id, a.id])
    expect(allBody.counts).toEqual({
      triage: 0,
      backlog: 1,
      in_progress: 1,
      in_review: 0,
      done: 1,
    })

    const byStatus = await (
      await listRoute(new Request("http://localhost/api/issues?status=in_progress"))
    ).json()
    expect(byStatus.issues.map((i: { id: string }) => i.id)).toEqual([a.id])

    const byAgent = await (
      await listRoute(new Request(`http://localhost/api/issues?agentId=${agentId}`))
    ).json()
    expect(byAgent.issues.map((i: { id: string }) => i.id)).toEqual([c.id, a.id])

    const unassigned = await (
      await listRoute(new Request("http://localhost/api/issues?agentId=unassigned"))
    ).json()
    expect(unassigned.issues.map((i: { id: string }) => i.id)).toEqual([b.id])

    const byPriority = await (
      await listRoute(new Request("http://localhost/api/issues?priority=low"))
    ).json()
    expect(byPriority.issues.map((i: { id: string }) => i.id)).toEqual([b.id])

    const bySearch = await (
      await listRoute(new Request("http://localhost/api/issues?q=100%25"))
    ).json()
    expect(bySearch.issues.map((i: { id: string }) => i.id)).toEqual([b.id])

    const combined = await (
      await listRoute(
        new Request(`http://localhost/api/issues?agentId=${agentId}&status=done`)
      )
    ).json()
    expect(combined.issues.map((i: { id: string }) => i.id)).toEqual([c.id])
  })

  it("returns 400 for invalid filter values", async () => {
    const badStatus = await listRoute(
      new Request("http://localhost/api/issues?status=invalid")
    )
    expect(badStatus.status).toBe(400)
    expect(await badStatus.json()).toEqual({ error: expect.any(String) })

    const badPriority = await listRoute(
      new Request("http://localhost/api/issues?priority=p0")
    )
    expect(badPriority.status).toBe(400)
    expect(await badPriority.json()).toEqual({ error: expect.any(String) })
  })
})

describe("/api/issues/[id]", () => {
  it("gets, patches, and deletes an existing issue", async () => {
    const createdRes = await createRoute(
      jsonRequest("http://localhost/api/issues", "POST", { title: "Draft" })
    )
    const { issue: created } = await createdRes.json()

    const getRes = await getRoute(
      new Request(`http://localhost/api/issues/${created.id}`),
      idCtx(created.id)
    )
    expect(getRes.status).toBe(200)
    expect((await getRes.json()).issue).toMatchObject({
      id: created.id,
      title: "Draft",
      milestoneId: null,
      blockedBy: [],
    })

    const patchRes = await patchRoute(
      jsonRequest(`http://localhost/api/issues/${created.id}`, "PATCH", {
        title: "Refined",
        status: "in_review",
        priority: "urgent",
        labels: ["bug", "ui"],
        agentId,
      }),
      idCtx(created.id)
    )
    expect(patchRes.status).toBe(200)
    expect((await patchRes.json()).issue).toMatchObject({
      id: created.id,
      title: "Refined",
      status: "in_review",
      priority: "urgent",
      labels: ["bug", "ui"],
      agentId,
      milestoneId: null,
      blockedBy: [],
    })

    const deleteRes = await deleteRoute(
      new Request(`http://localhost/api/issues/${created.id}`, { method: "DELETE" }),
      idCtx(created.id)
    )
    expect(deleteRes.status).toBe(200)
    expect(await deleteRes.json()).toEqual({ deleted: true })

    const afterDelete = await getRoute(
      new Request(`http://localhost/api/issues/${created.id}`),
      idCtx(created.id)
    )
    expect(afterDelete.status).toBe(404)
  })

  it("returns 400 on invalid PATCH body or unknown agentId", async () => {
    const createdRes = await createRoute(
      jsonRequest("http://localhost/api/issues", "POST", { title: "Draft" })
    )
    const { issue: created } = await createdRes.json()

    const invalidPatch = await patchRoute(
      jsonRequest(`http://localhost/api/issues/${created.id}`, "PATCH", {
        priority: "p0",
      }),
      idCtx(created.id)
    )
    expect(invalidPatch.status).toBe(400)
    expect(await invalidPatch.json()).toEqual({ error: expect.any(String) })

    const badJson = await patchRoute(
      new Request(`http://localhost/api/issues/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: "nope",
      }),
      idCtx(created.id)
    )
    expect(badJson.status).toBe(400)
    expect(await badJson.json()).toEqual({ error: "Invalid JSON body." })

    const missingAgent = await patchRoute(
      jsonRequest(`http://localhost/api/issues/${created.id}`, "PATCH", {
        agentId: "missing-agent",
      }),
      idCtx(created.id)
    )
    expect(missingAgent.status).toBe(400)
    expect(await missingAgent.json()).toEqual({ error: "Assigned agent does not exist." })
  })

  it("returns 404 on GET, PATCH, and DELETE for unknown ids", async () => {
    const getRes = await getRoute(
      new Request("http://localhost/api/issues/missing"),
      idCtx("missing")
    )
    expect(getRes.status).toBe(404)
    expect(await getRes.json()).toEqual({ error: "Issue not found." })

    const patchRes = await patchRoute(
      jsonRequest("http://localhost/api/issues/missing", "PATCH", { title: "Updated" }),
      idCtx("missing")
    )
    expect(patchRes.status).toBe(404)
    expect(await patchRes.json()).toEqual({ error: "Issue not found." })

    const deleteRes = await deleteRoute(
      new Request("http://localhost/api/issues/missing", { method: "DELETE" }),
      idCtx("missing")
    )
    expect(deleteRes.status).toBe(404)
    expect(await deleteRes.json()).toEqual({ error: "Issue not found." })
  })
})

describe("milestones and blockers through the issues API", () => {
  const post = async (body: unknown) =>
    createRoute(jsonRequest("http://localhost/api/issues", "POST", body))
  const patch = async (id: string, body: unknown) =>
    patchRoute(jsonRequest(`http://localhost/api/issues/${id}`, "PATCH", body), idCtx(id))
  const make = async (body: Record<string, unknown>) =>
    (await (await post(body)).json()).issue
  const list = async (query = "") =>
    (await (await listRoute(new Request(`http://localhost/api/issues${query}`))).json())
      .issues as { id: string; milestoneId: string | null; blockedBy: string[] }[]

  it("round-trips milestoneId and blockedBy through POST, PATCH and GET", async () => {
    const milestoneId = conn.db
      .insert(schema.milestones)
      .values({ name: "M1" })
      .returning()
      .get().id
    const a = await make({ title: "A" })
    const b = await make({ title: "B", milestoneId, blockedBy: [a.id, a.id] })
    expect(b).toMatchObject({ milestoneId, blockedBy: [a.id] })

    const c = await make({ title: "C" })
    const patched = await patch(b.id, { milestoneId: null, blockedBy: [c.id] })
    expect(patched.status).toBe(200)
    expect((await patched.json()).issue).toMatchObject({
      milestoneId: null,
      blockedBy: [c.id],
    })

    const got = await getRoute(
      new Request(`http://localhost/api/issues/${b.id}`),
      idCtx(b.id)
    )
    expect((await got.json()).issue).toMatchObject({
      milestoneId: null,
      blockedBy: [c.id],
    })
    expect((await list()).find((i) => i.id === b.id)?.blockedBy).toEqual([c.id])
  })

  it("filters by milestoneId, including none", async () => {
    const milestoneId = conn.db
      .insert(schema.milestones)
      .values({ name: "M1" })
      .returning()
      .get().id
    const a = await make({ title: "A", milestoneId })
    const b = await make({ title: "B" })
    expect((await list(`?milestoneId=${milestoneId}`)).map((i) => i.id)).toEqual([a.id])
    expect((await list("?milestoneId=none")).map((i) => i.id)).toEqual([b.id])
  })

  it("returns 400 for unknown ids, self-blocks, too many blockers and cycles, writing nothing", async () => {
    const a = await make({ title: "A" })
    const b = await make({ title: "B", blockedBy: [a.id] })
    const c = await make({ title: "C", blockedBy: [b.id] })
    const expect400 = async (res: Response, error: string | RegExp) => {
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(error)
    }

    await expect400(
      await post({ title: "X", milestoneId: "nope" }),
      "Milestone does not exist."
    )
    await expect400(
      await post({ title: "X", blockedBy: ["nope"] }),
      "Blocking issue does not exist."
    )
    await expect400(
      await patch(a.id, { blockedBy: [a.id] }),
      "An issue can't block itself."
    )
    await expect400(
      await patch(a.id, { blockedBy: Array.from({ length: 51 }, (_, i) => `id${i}`) }),
      /blockedBy/
    )
    await expect400(
      await patch(a.id, { title: "Renamed", blockedBy: [b.id] }),
      "That link would create a cycle."
    )
    await expect400(
      await patch(a.id, { blockedBy: [c.id] }),
      "That link would create a cycle."
    )

    const all = await list()
    expect(all).toHaveLength(3)
    expect(all.find((i) => i.id === a.id)).toMatchObject({ blockedBy: [] })
    expect(conn.db.select().from(schema.issueRelations).all()).toHaveLength(2)
    const got = await getRoute(
      new Request(`http://localhost/api/issues/${a.id}`),
      idCtx(a.id)
    )
    expect((await got.json()).issue.title).toBe("A")
  })

  it("unblocks issues when their blocker is deleted", async () => {
    const a = await make({ title: "A" })
    const b = await make({ title: "B", blockedBy: [a.id] })
    await deleteRoute(new Request(`http://localhost/api/issues/${a.id}`), idCtx(a.id))
    expect((await list()).find((i) => i.id === b.id)?.blockedBy).toEqual([])
  })

  it("emits issues-changed on create and PATCH", async () => {
    const events: XirynEvent[] = []
    const unsubscribe = subscribe((event) => events.push(event))
    try {
      const a = await make({ title: "A" })
      await patch(a.id, { blockedBy: [] })
      expect(events).toEqual([
        expect.objectContaining({
          type: "issues-changed",
          issueId: a.id,
          action: "created",
        }),
        expect.objectContaining({
          type: "issues-changed",
          issueId: a.id,
          action: "updated",
        }),
      ])
    } finally {
      unsubscribe()
    }
  })
})

import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as eventsRoute } from "@/app/api/workers/[id]/events/route"
import { GET as listRoute, POST as createRoute } from "@/app/api/workers/route"
import * as schema from "@/db/schema"
import { startTurn, TurnError } from "@/lib/agent/runtime"
import { subscribe, type XirynEvent } from "@/lib/events"
import { createIssue, getIssueById } from "@/lib/issues"
import {
  createWorker,
  getWorker,
  ORCHESTRATOR_LOST_MS,
  reconcileStaleWorkers,
  type Worker,
} from "@/lib/workers"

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
  DB_PATH: ":memory:",
  DATA_DIR: path.join(os.tmpdir(), "xiryn-orchestrator-test"),
}))

vi.mock("@/lib/harnesses/detect", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/harnesses/detect")>()
  return { ...actual, detectActiveSessions: vi.fn(async () => []) }
})

const SESSION = "0f8fad5b-d9cb-469f-a165-70867728950e"

let conn: ReturnType<typeof openTestDb>
let agentId: string

beforeEach(() => {
  conn = openTestDb()
  current.conn = conn
  agentId = conn.db
    .insert(schema.agents)
    .values({ name: "Verdia", role: "Engineer" })
    .returning()
    .get().id
})

afterEach(() => {
  vi.useRealTimers()
  conn.sqlite.close()
  current.conn = null
})

function jsonRequest(url: string, body: unknown, method = "POST") {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

const idCtx = (id: string) => ({ params: Promise.resolve({ id }) })

async function register(body: Record<string, unknown>) {
  const response = await createRoute(
    jsonRequest("http://localhost/api/workers", { source: "orchestrator", ...body })
  )
  return { response, json: await response.json() }
}

async function postEvents(id: string, body: unknown) {
  const response = await eventsRoute(
    jsonRequest(`http://localhost/api/workers/${id}/events`, body),
    idCtx(id)
  )
  return { response, json: await response.json() }
}

function threadMessages(threadId: string) {
  return conn.db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.threadId, threadId))
    .all()
}

function orchestratorWorker(): Worker {
  return createWorker({ source: "orchestrator", title: "Build it", agentId })
}

function setUpdatedAt(id: string, at: Date) {
  conn.db
    .update(schema.workerSessions)
    .set({ updatedAt: at })
    .where(eq(schema.workerSessions.id, id))
    .run()
}

const claudeLines = [
  JSON.stringify({ type: "system", subtype: "init", session_id: SESSION }),
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "text", text: "Hello " }] },
    session_id: SESSION,
  }),
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "text", text: "world" }] },
    session_id: SESSION,
  }),
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "Hello world",
    session_id: SESSION,
  }),
]

/* ──────────────────────────── registering ───────────────────────── */

describe("POST /api/workers with source orchestrator", () => {
  it("registers a working orchestrator worker on a new in-progress issue", async () => {
    const { response, json } = await register({
      title: "Build it",
      agentId,
      role: "engineer",
      harness: "claude",
      cwd: "/tmp/app",
    })
    expect(response.status).toBe(201)
    expect(json.worker).toMatchObject({
      source: "orchestrator",
      status: "working",
      lost: false,
      cwd: "/tmp/app",
    })
    expect(getIssueById(json.worker.issueId)?.status).toBe("in_progress")
  })

  it("resolves issueKey by identifier and falls back to the issue's agent", async () => {
    const issue = createIssue({ title: "Existing", agentId })
    const { response, json } = await register({
      title: "Build it",
      issueKey: issue.identifier,
    })
    expect(response.status).toBe(201)
    expect(json.worker.issueId).toBe(issue.id)
    expect(json.worker.agentId).toBe(agentId)
    expect(getIssueById(issue.id)?.status).toBe("in_progress")
  })

  it("rejects an unknown issueKey", async () => {
    const { response } = await register({
      title: "Build it",
      agentId,
      issueKey: "GHO-9999",
    })
    expect(response.status).toBe(400)
    expect(conn.db.select().from(schema.workerSessions).all()).toHaveLength(0)
  })

  it("needs agentId when the issue has no agent", async () => {
    const issue = createIssue({ title: "Unassigned" })
    for (const body of [
      { title: "Build it" },
      { title: "Build it", issueKey: issue.identifier },
    ]) {
      const { response, json } = await register(body)
      expect(response.status).toBe(400)
      expect(json.error).toBe("agentId is required when the issue has no agent.")
    }
  })

  it("keeps agentId required for Ghost workers", async () => {
    const issue = createIssue({ title: "Existing", agentId })
    const response = await createRoute(
      jsonRequest("http://localhost/api/workers", { title: "x", issueId: issue.id })
    )
    expect(response.status).toBe(400)
  })

  it.each([{ start: true }, { prompt: "go" }])(
    "refuses %o and creates no row",
    async (extra) => {
      const { response } = await register({ title: "Build it", agentId, ...extra })
      expect(response.status).toBe(400)
      expect(conn.db.select().from(schema.workerSessions).all()).toHaveLength(0)
    }
  )

  it("defaults Ghost spawns to source ghost", async () => {
    const response = await createRoute(
      jsonRequest("http://localhost/api/workers", { title: "Mine", agentId })
    )
    expect(response.status).toBe(201)
    expect((await response.json()).worker.source).toBe("ghost")
  })
})

/* ───────────────────────────── events ───────────────────────────── */

describe("POST /api/workers/[id]/events", () => {
  it("turns Claude system, assistant and result lines into one text message", async () => {
    const worker = orchestratorWorker()
    const { response, json } = await postEvents(worker.id, { lines: claudeLines })
    expect(response.status).toBe(200)
    expect(json.saved).toBe(1)
    expect(json.worker.externalSessionId).toBe(SESSION)

    const saved = threadMessages(worker.threadId)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      role: "assistant",
      parts: [{ type: "text", text: "Hello world" }],
    })
    const thread = conn.db
      .select()
      .from(schema.threads)
      .where(eq(schema.threads.id, worker.threadId))
      .get()
    expect(thread?.externalSessionId).toBe(SESSION)
  })

  it("skips malformed lines and saves no message for a batch without text", async () => {
    const worker = orchestratorWorker()
    const { response, json } = await postEvents(worker.id, {
      lines: ["not json", "{broken", JSON.stringify({ type: "user" })],
    })
    expect(response.status).toBe(200)
    expect(json.saved).toBe(0)
    expect(threadMessages(worker.threadId)).toHaveLength(0)
  })

  it("bumps updatedAt on every accepted call", async () => {
    const worker = orchestratorWorker()
    const old = new Date(Date.now() - 60_000)
    setUpdatedAt(worker.id, old)
    const { response } = await postEvents(worker.id, {})
    expect(response.status).toBe(200)
    expect(getWorker(worker.id)!.updatedAt.getTime()).toBeGreaterThan(old.getTime())
  })

  it("finishes the worker with its summary and moves the issue to review", async () => {
    const worker = orchestratorWorker()
    const { response, json } = await postEvents(worker.id, {
      lines: [claudeLines[1]],
      status: "finished",
      summary: "Done.",
    })
    expect(response.status).toBe(200)
    expect(json.saved).toBe(1)
    expect(json.worker).toMatchObject({ status: "finished", summary: "Done." })
    expect(getIssueById(worker.issueId!)?.status).toBe("in_review")
  })

  it("marks a worker failed", async () => {
    const worker = orchestratorWorker()
    const { json } = await postEvents(worker.id, { status: "failed", summary: "Crashed" })
    expect(json.worker).toMatchObject({ status: "failed", summary: "Crashed" })
    expect(getIssueById(worker.issueId!)?.status).toBe("in_progress")
  })

  it("returns 404 for an unknown worker", async () => {
    const { response } = await postEvents("nope", { lines: [] })
    expect(response.status).toBe(404)
  })

  it("returns 409 for a Ghost worker", async () => {
    const worker = createWorker({ title: "Mine", agentId })
    const { response, json } = await postEvents(worker.id, { lines: claudeLines })
    expect(response.status).toBe(409)
    expect(json.error).toBe("Only orchestrator workers take events.")
    expect(threadMessages(worker.threadId)).toHaveLength(0)
  })

  it("returns 409 once the worker is no longer working", async () => {
    const worker = orchestratorWorker()
    await postEvents(worker.id, { status: "finished" })
    const { response } = await postEvents(worker.id, { lines: claudeLines })
    expect(response.status).toBe(409)
  })

  it.each([
    ["bad JSON", "{"],
    ["a bad status", { status: "working" }],
    ["too many lines", { lines: Array.from({ length: 501 }, () => "x") }],
    ["a line over 1MB", { lines: ["x".repeat(1_000_001)] }],
    ["non-string lines", { lines: [1] }],
  ])("returns 400 for %s", async (_, body) => {
    const worker = orchestratorWorker()
    const { response } = await postEvents(worker.id, body)
    expect(response.status).toBe(400)
  })
})

/* ──────────────────────────── lost workers ──────────────────────── */

describe("lost orchestrator workers", () => {
  it("goes lost after 10 minutes of silence and recovers on the next event", async () => {
    const worker = orchestratorWorker()
    const ghost = createWorker({ title: "Mine", agentId })
    setUpdatedAt(worker.id, new Date(Date.now() - ORCHESTRATOR_LOST_MS - 1000))
    setUpdatedAt(ghost.id, new Date(Date.now() - ORCHESTRATOR_LOST_MS - 1000))
    expect(getWorker(worker.id)!.lost).toBe(true)
    expect(getWorker(ghost.id)!.lost).toBe(false)

    let listed = await (
      await listRoute(new Request("http://localhost/api/workers"))
    ).json()
    expect(listed.working.map((w: Worker) => w.id)).not.toContain(worker.id)
    expect(listed.finished.map((w: Worker) => w.id)).toContain(worker.id)
    expect(getWorker(worker.id)!.status).toBe("working")

    const { json } = await postEvents(worker.id, { lines: [] })
    expect(json.worker.lost).toBe(false)
    listed = await (await listRoute(new Request("http://localhost/api/workers"))).json()
    expect(listed.working.map((w: Worker) => w.id)).toContain(worker.id)
  })

  it("is not lost just under the threshold", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z"))
    const worker = orchestratorWorker()
    vi.setSystemTime(new Date(Date.now() + ORCHESTRATOR_LOST_MS))
    expect(getWorker(worker.id)!.lost).toBe(false)
    vi.setSystemTime(new Date(Date.now() + 1))
    expect(getWorker(worker.id)!.lost).toBe(true)
  })
})

/* ─────────────────────────── Ghost leaves them be ───────────────── */

describe("Ghost never runs orchestrator workers", () => {
  it("reconcileStaleWorkers skips orchestrator rows", () => {
    const worker = orchestratorWorker()
    const ghost = createWorker({ title: "Mine", agentId })
    const failed = reconcileStaleWorkers({
      activeThreadIds: new Set(),
      cutoffMs: Date.now() + 60_000,
    })
    expect(failed).toBe(1)
    expect(getWorker(worker.id)!.status).toBe("working")
    expect(getWorker(ghost.id)!.status).toBe("failed")
  })

  it("startTurn on an orchestrator worker's thread throws TurnError 409", async () => {
    const worker = orchestratorWorker()
    const turn = startTurn({
      threadId: worker.threadId,
      message: { id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] },
    })
    await expect(turn).rejects.toBeInstanceOf(TurnError)
    await expect(turn).rejects.toMatchObject({
      status: 409,
      message: "This worker runs outside Ghost.",
    })
  })
})

/* ──────────────────────── source filter + live events ───────────── */

describe("GET /api/workers?source", () => {
  async function list(query: string) {
    const response = await listRoute(new Request(`http://localhost/api/workers${query}`))
    return { response, json: await response.json() }
  }

  it("filters by source and keeps the unfiltered list unchanged", async () => {
    const orchestrator = orchestratorWorker()
    const ghost = createWorker({ title: "Mine", agentId })

    const onlyOrchestrator = await list("?source=orchestrator")
    expect(onlyOrchestrator.response.status).toBe(200)
    expect(onlyOrchestrator.json.workers.map((w: Worker) => w.id)).toEqual([
      orchestrator.id,
    ])

    const onlyGhost = await list("?source=ghost")
    expect(onlyGhost.json.workers.map((w: Worker) => w.id)).toEqual([ghost.id])

    const all = await list("")
    expect(all.json.workers.map((w: Worker) => w.id).sort()).toEqual(
      [orchestrator.id, ghost.id].sort()
    )
  })

  it.each(["bogus", "ORCHESTRATOR", ""])("returns 400 for source=%j", async (source) => {
    const { response, json } = await list(`?source=${source}`)
    expect(response.status).toBe(400)
    expect(typeof json.error).toBe("string")
  })
})

describe("worker-updated events", () => {
  let events: XirynEvent[]
  let unsubscribe: () => void

  beforeEach(() => {
    events = []
    unsubscribe = subscribe((event) => events.push(event))
  })
  afterEach(() => unsubscribe())

  const workerUpdates = () => events.filter((event) => event.type === "worker-updated")

  it("emits one worker-updated per accepted events POST", async () => {
    const worker = orchestratorWorker()
    await postEvents(worker.id, { lines: [claudeLines[1]] })
    expect(workerUpdates()).toEqual([
      {
        type: "worker-updated",
        workerId: worker.id,
        threadId: worker.threadId,
        status: "working",
      },
    ])

    await postEvents(worker.id, { status: "finished", summary: "Done." })
    expect(workerUpdates()).toHaveLength(2)
    expect(workerUpdates()[1]).toMatchObject({ workerId: worker.id, status: "finished" })
  })

  it("emits nothing on 404, 409 or 400", async () => {
    const worker = orchestratorWorker()
    const ghost = createWorker({ title: "Mine", agentId })

    expect((await postEvents("nope", { lines: [] })).response.status).toBe(404)
    expect((await postEvents(ghost.id, { lines: claudeLines })).response.status).toBe(409)
    expect((await postEvents(worker.id, { status: "working" })).response.status).toBe(400)
    expect((await postEvents(worker.id, "{")).response.status).toBe(400)
    expect(workerUpdates()).toHaveLength(0)

    await postEvents(worker.id, { status: "failed" })
    events = []
    expect((await postEvents(worker.id, { lines: claudeLines })).response.status).toBe(
      409
    )
    expect(workerUpdates()).toHaveLength(0)
  })
})

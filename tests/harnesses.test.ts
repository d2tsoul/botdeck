import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET as harnessesRoute } from "@/app/api/harnesses/route"
import { GET as listRoute, POST as createRoute } from "@/app/api/workers/route"
import {
  DELETE as deleteRoute,
  GET as getRoute,
  PATCH as patchRoute,
} from "@/app/api/workers/[id]/route"
import * as schema from "@/db/schema"
import {
  listRecentSessions,
  normalizeHarnessId,
  parseClaudeProjectDirName,
  parseProcessLine,
  pickDefaultHarness,
} from "@/lib/harnesses/detect"
import { createIssue, getIssueById } from "@/lib/issues"
import { getPetActivityState } from "@/lib/pets"
import {
  createWorker,
  deleteWorker,
  ensureCanonicalAgentThread,
  finishWorker,
  getWorkerByThreadId,
  listWorkers,
  updateWorker,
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
}))

const SESSION = "0f8fad5b-d9cb-469f-a165-70867728950e"

vi.mock("@/lib/harnesses/detect", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/harnesses/detect")>()
  return {
    ...actual,
    detectInstalledHarnesses: vi.fn(async () => [
      {
        id: "claude",
        label: "Claude Code",
        installed: false,
        binaryPath: null,
        version: null,
      },
      {
        id: "agy",
        label: "Antigravity",
        installed: true,
        binaryPath: "/opt/homebrew/bin/agy",
        version: "1.2.0",
      },
    ]),
    detectActiveSessions: vi.fn(async () => [
      {
        id: "0f8fad5b-d9cb-469f-a165-70867728950e",
        harness: "claude",
        status: "active",
        pid: 42,
        cwd: "/tmp/app",
        projectName: "app",
        title: "Claude Code · app",
        updatedAt: "2026-12-11T00:00:00.000Z",
      },
    ]),
  }
})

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

const idCtx = (id: string) => ({ params: Promise.resolve({ id }) })

/* ───────────────────────────── parsers ──────────────────────────── */

describe("parseProcessLine", () => {
  it("parses a claude process with --resume and --model", () => {
    expect(
      parseProcessLine(
        `  1234 /Users/me/.local/bin/claude claude --resume ${SESSION} --model opus`
      )
    ).toEqual({ pid: 1234, harness: "claude", sessionId: SESSION, model: "opus" })
  })

  it("parses --session-id=<uuid> and an agy binary", () => {
    expect(parseProcessLine(`77 agy agy --session-id=${SESSION}`)).toEqual({
      pid: 77,
      harness: "agy",
      sessionId: SESSION,
      model: null,
    })
  })

  it("recognises a node runtime launching claude", () => {
    expect(
      parseProcessLine("9 node node /usr/local/lib/claude --model sonnet")
    ).toMatchObject({
      pid: 9,
      harness: "claude",
      sessionId: null,
      model: "sonnet",
    })
  })

  it("ignores non-UUID session values", () => {
    expect(parseProcessLine("5 claude claude --resume notauuid")?.sessionId).toBeNull()
  })

  it("excludes grep, cmux hooks, disclaimer wrappers and other programs", () => {
    expect(parseProcessLine("10 grep grep claude")).toBeNull()
    expect(parseProcessLine("11 claude claude-hook cmux-hook session-start")).toBeNull()
    expect(
      parseProcessLine(
        "12 claude /Applications/cmux.app/Contents/Resources/bin/claude hooks notify"
      )
    ).toBeNull()
    expect(parseProcessLine("13 disclaimer disclaimer claude --resume x")).toBeNull()
    expect(parseProcessLine("14 zsh -zsh")).toBeNull()
    expect(parseProcessLine("  PID COMM ARGS")).toBeNull()
    expect(parseProcessLine("")).toBeNull()
  })
})

describe("parseClaudeProjectDirName", () => {
  it("maps a project dir back to its path and name", () => {
    expect(parseClaudeProjectDirName("-Users-me-botdeck")).toEqual({
      cwd: "/Users/me/botdeck",
      projectName: "botdeck",
    })
  })

  it("rejects names that aren't project paths", () => {
    expect(parseClaudeProjectDirName("botdeck")).toBeNull()
    expect(parseClaudeProjectDirName("-")).toBeNull()
  })
})

describe("normalizeHarnessId", () => {
  it("normalizes aliases and rejects unknown ids", () => {
    expect(normalizeHarnessId("Claude Code")).toBe("claude")
    expect(normalizeHarnessId("CLAUDE")).toBe("claude")
    expect(normalizeHarnessId("antigravity")).toBe("agy")
    expect(normalizeHarnessId(" agy ")).toBe("agy")
    expect(normalizeHarnessId("codex")).toBeNull()
    expect(normalizeHarnessId(undefined)).toBeNull()
  })
})

describe("pickDefaultHarness", () => {
  it("prefers the first installed harness and falls back to claude", () => {
    const h = (id: "claude" | "agy", installed: boolean) => ({
      id,
      label: id,
      installed,
      binaryPath: null,
      version: null,
    })
    expect(pickDefaultHarness([h("claude", true), h("agy", true)])).toBe("claude")
    expect(pickDefaultHarness([h("claude", false), h("agy", true)])).toBe("agy")
    expect(pickDefaultHarness([h("claude", false), h("agy", false)])).toBe("claude")
  })
})

describe("listRecentSessions", () => {
  it("lists recent claude and agy sessions from disk without reading contents", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "harness-home-"))
    try {
      const project = path.join(home, ".claude", "projects", "-Users-me-app")
      fs.mkdirSync(project, { recursive: true })
      fs.writeFileSync(path.join(project, `${SESSION}.jsonl`), '{"secret":"x"}\n')
      fs.writeFileSync(path.join(project, "notes.txt"), "")
      const old = path.join(project, "11111111-1111-1111-1111-111111111111.jsonl")
      fs.writeFileSync(old, "")
      const longAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      fs.utimesSync(old, longAgo, longAgo)
      fs.mkdirSync(path.join(home, ".gemini", "antigravity-cli", "brain", "abc123def"), {
        recursive: true,
      })

      const sessions = listRecentSessions(home)
      expect(sessions).toHaveLength(2)
      expect(sessions[0]).toMatchObject({
        id: SESSION,
        harness: "claude",
        status: "recent",
        pid: null,
        cwd: "/Users/me/app",
        projectName: "app",
      })
      expect(sessions[1]).toMatchObject({
        id: "abc123def",
        harness: "agy",
        status: "recent",
      })
      expect(JSON.stringify(sessions)).not.toContain("secret")
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })

  it("returns nothing when the harness dirs are missing", () => {
    expect(listRecentSessions(path.join(os.tmpdir(), "no-such-home-xyz"))).toEqual([])
  })
})

/* ──────────────────────────── service ───────────────────────────── */

describe("ensureCanonicalAgentThread", () => {
  it("creates the main thread once and returns it afterwards", () => {
    const first = ensureCanonicalAgentThread(agentId)
    expect(first.agentId).toBe(agentId)
    expect(ensureCanonicalAgentThread(agentId).id).toBe(first.id)
  })

  it("never returns a thread owned by a worker", () => {
    const worker = createWorker({ agentId, title: "Fix bug" })
    const main = ensureCanonicalAgentThread(agentId)
    expect(main.id).not.toBe(worker.threadId)
    expect(ensureCanonicalAgentThread(agentId).id).toBe(main.id)
  })
})

describe("createWorker", () => {
  it("auto-creates a bound in-progress issue and a dedicated thread", () => {
    const worker = createWorker({
      agentId,
      title: "Ship login",
      externalSessionId: SESSION,
      cwd: "/tmp/app",
    })
    expect(worker).toMatchObject({
      agentId,
      title: "Ship login",
      role: "engineer",
      harness: "claude",
      status: "working",
      externalSessionId: SESSION,
      issueIdentifier: "BOT-1",
      issueTitle: "Ship login",
      issueStatus: "in_progress",
      finishedAt: null,
    })
    const issue = getIssueById(worker.issueId!)
    expect(issue).toMatchObject({ status: "in_progress", agentId })
    const thread = conn.db
      .select()
      .from(schema.threads)
      .where(eq(schema.threads.id, worker.threadId))
      .get()
    expect(thread).toMatchObject({
      agentId,
      title: "Ship login",
      externalSessionId: SESSION,
    })
    expect(getWorkerByThreadId(worker.threadId)?.id).toBe(worker.id)
  })

  it("binds an existing issue and moves it to in_progress", () => {
    const issue = createIssue({ title: "Existing", status: "backlog" })
    const worker = createWorker({
      agentId,
      title: "Work it",
      issueId: issue.id,
      harness: "agy",
    })
    expect(worker).toMatchObject({
      issueId: issue.id,
      harness: "agy",
      issueStatus: "in_progress",
    })
    expect(listWorkers({ issueId: issue.id })).toHaveLength(1)
  })

  it("rejects an unknown agent or issue", () => {
    expect(() => createWorker({ agentId: "nope", title: "x" })).toThrow(
      "Agent does not exist."
    )
    expect(() => createWorker({ agentId, title: "x", issueId: "nope" })).toThrow(
      "Issue does not exist."
    )
  })
})

describe("finishWorker", () => {
  it("moves working → finished and the bound issue to in_review", () => {
    const worker = createWorker({ agentId, title: "Do it" })
    const done = finishWorker(worker.id, { summary: "All done" })
    expect(done).toMatchObject({
      status: "finished",
      summary: "All done",
      issueStatus: "in_review",
    })
    expect(done?.finishedAt).toBeInstanceOf(Date)
  })

  it("marks failed without moving the issue to review", () => {
    const worker = createWorker({ agentId, title: "Do it" })
    expect(finishWorker(worker.id, { status: "failed" })).toMatchObject({
      status: "failed",
      issueStatus: "in_progress",
    })
  })

  it("returns undefined for an unknown worker", () => {
    expect(finishWorker("nope")).toBeUndefined()
  })
})

describe("updateWorker / deleteWorker", () => {
  it("updates the session id on the worker and its thread, and can reopen", () => {
    const worker = createWorker({ agentId, title: "Do it" })
    finishWorker(worker.id)
    const reopened = updateWorker(worker.id, {
      externalSessionId: SESSION,
      status: "working",
    })
    expect(reopened).toMatchObject({
      status: "working",
      externalSessionId: SESSION,
      finishedAt: null,
    })
    const thread = conn.db
      .select()
      .from(schema.threads)
      .where(eq(schema.threads.id, worker.threadId))
      .get()
    expect(thread?.externalSessionId).toBe(SESSION)
  })

  it("deletes the worker and its thread but keeps the issue", () => {
    const worker = createWorker({ agentId, title: "Do it" })
    expect(deleteWorker(worker.id)).toBe(true)
    expect(deleteWorker(worker.id)).toBe(false)
    expect(getWorkerByThreadId(worker.threadId)).toBeUndefined()
    expect(getIssueById(worker.issueId!)).toBeDefined()
  })
})

describe("getPetActivityState", () => {
  it("is running while a worker is working", () => {
    const worker = createWorker({ agentId, title: "Do it" })
    // The bound issue alone would also say running; move it so only the worker counts
    conn.db.update(schema.issues).set({ status: "done" }).run()
    expect(getPetActivityState()).toBe("running")
    finishWorker(worker.id)
    conn.db.update(schema.issues).set({ status: "done" }).run()
    expect(getPetActivityState()).toBe("idle")
  })
})

/* ───────────────────────────── routes ───────────────────────────── */

describe("GET /api/harnesses", () => {
  it("returns harnesses, sessions and the default harness", async () => {
    const res = await harnessesRoute()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.harnesses).toHaveLength(2)
    expect(body.sessions[0]).toMatchObject({ id: SESSION, status: "active" })
    expect(body.defaultHarness).toBe("agy")
  })
})

describe("/api/workers", () => {
  it("POST creates a worker and returns 201", async () => {
    const res = await createRoute(
      jsonRequest("http://localhost/api/workers", "POST", {
        agentId,
        title: "  New work ",
      })
    )
    expect(res.status).toBe(201)
    const { worker } = await res.json()
    expect(worker).toMatchObject({
      title: "New work",
      status: "working",
      issueStatus: "in_progress",
    })
  })

  it("POST rejects invalid input and unknown agents", async () => {
    const bad = await createRoute(
      jsonRequest("http://localhost/api/workers", "POST", {
        agentId,
        title: "",
        harness: "x",
      })
    )
    expect(bad.status).toBe(400)
    const missing = await createRoute(
      jsonRequest("http://localhost/api/workers", "POST", { agentId: "nope", title: "x" })
    )
    expect(missing.status).toBe(400)
    expect((await missing.json()).error).toBe("Agent does not exist.")
    const notJson = await createRoute(
      new Request("http://localhost/api/workers", { method: "POST", body: "{" })
    )
    expect(notJson.status).toBe(400)
  })

  it("GET filters by agent and issue and splits working / finished", async () => {
    const a = createWorker({ agentId, title: "A" })
    const b = createWorker({ agentId, title: "B" })
    finishWorker(b.id)
    const other = conn.db
      .insert(schema.agents)
      .values({ name: "Other", role: "x" })
      .returning()
      .get().id
    createWorker({ agentId: other, title: "C" })

    const res = await listRoute(
      new Request(`http://localhost/api/workers?agentId=${agentId}`)
    )
    const body = await res.json()
    expect(body.workers).toHaveLength(2)
    expect(body.working.map((w: { id: string }) => w.id)).toEqual([a.id])
    expect(body.finished.map((w: { id: string }) => w.id)).toEqual([b.id])
    expect(body.detectedSessions).toHaveLength(1)

    const byIssue = await (
      await listRoute(new Request(`http://localhost/api/workers?issueId=${a.issueId}`))
    ).json()
    expect(byIssue.workers.map((w: { id: string }) => w.id)).toEqual([a.id])

    const bad = await listRoute(new Request("http://localhost/api/workers?status=nope"))
    expect(bad.status).toBe(400)
  })
})

describe("/api/workers/[id]", () => {
  it("GET returns a worker or 404", async () => {
    const worker = createWorker({ agentId, title: "A" })
    const res = await getRoute(new Request("http://localhost"), idCtx(worker.id))
    expect((await res.json()).worker.id).toBe(worker.id)
    expect((await getRoute(new Request("http://localhost"), idCtx("nope"))).status).toBe(
      404
    )
  })

  it("PATCH finishes a worker and moves its issue to review", async () => {
    const worker = createWorker({ agentId, title: "A" })
    const res = await patchRoute(
      jsonRequest("http://localhost", "PATCH", {
        status: "finished",
        summary: "Done",
        externalSessionId: SESSION,
      }),
      idCtx(worker.id)
    )
    expect(res.status).toBe(200)
    expect((await res.json()).worker).toMatchObject({
      status: "finished",
      summary: "Done",
      externalSessionId: SESSION,
      issueStatus: "in_review",
    })
  })

  it("PATCH rejects bad input and unknown workers", async () => {
    const worker = createWorker({ agentId, title: "A" })
    const bad = await patchRoute(
      jsonRequest("http://localhost", "PATCH", { status: "done" }),
      idCtx(worker.id)
    )
    expect(bad.status).toBe(400)
    const missing = await patchRoute(
      jsonRequest("http://localhost", "PATCH", { summary: "x" }),
      idCtx("nope")
    )
    expect(missing.status).toBe(404)
  })

  it("DELETE removes a worker, then 404s", async () => {
    const worker = createWorker({ agentId, title: "A" })
    const res = await deleteRoute(new Request("http://localhost"), idCtx(worker.id))
    expect(await res.json()).toEqual({ deleted: true })
    expect(
      (await deleteRoute(new Request("http://localhost"), idCtx(worker.id))).status
    ).toBe(404)
  })
})

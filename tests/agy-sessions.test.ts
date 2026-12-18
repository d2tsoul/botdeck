import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET as streamRoute } from "@/app/api/sessions/[conversationId]/stream/route"
import { GET as workersRoute } from "@/app/api/workers/route"
import * as schema from "@/db/schema"
import {
  isValidConversationId,
  isValidTaskId,
  listActiveAgySessions,
  parseWorkflowLog,
  readAgySessionEvents,
  redactSecrets,
  resolveBrainPath,
} from "@/lib/harnesses/agy-sessions"

const PARENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const CHILD_1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const CHILD_2 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
const SUB_1 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"

const testState = vi.hoisted(() => ({
  conn: null as null | { sqlite: Database.Database; db: ReturnType<typeof drizzle> },
  activeThreads: [] as string[],
  brainDir: "",
  detected: [] as Array<{
    id: string
    harness: "claude" | "agy"
    status: "active" | "recent"
    pid: number | null
    cwd: string | null
    projectName: string | null
    title: string
    updatedAt: string
  }>,
}))

vi.mock("@/db", () => ({
  get db() {
    return testState.conn!.db
  },
  get sqlite() {
    return testState.conn!.sqlite
  },
}))

vi.mock("@/lib/agent/runtime", () => ({
  activeThreadIds: () => testState.activeThreads,
  startTurn: vi.fn(),
  stopRun: vi.fn(),
}))

vi.mock("@/lib/harnesses/detect", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/harnesses/detect")>()
  return {
    ...actual,
    detectActiveSessions: vi.fn(async () => testState.detected),
  }
})

function writeJsonl(filePath: string, entries: object[]) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(
    filePath,
    `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`
  )
}

function writeJson(filePath: string, value: object) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(value))
}

function writeText(filePath: string, content: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
}

function transcriptPath(brainDir: string, id: string) {
  return path.join(brainDir, id, ".system_generated", "logs", "transcript.jsonl")
}

function taskLogPath(brainDir: string, parentId: string, taskId: string) {
  return path.join(brainDir, parentId, ".system_generated", "tasks", `${taskId}.log`)
}

function subagentPath(brainDir: string, parentId: string, childId: string) {
  return path.join(
    brainDir,
    parentId,
    ".system_generated",
    "subagents",
    `${childId}.json`
  )
}

function messagePath(brainDir: string, parentId: string, msgId: string) {
  return path.join(brainDir, parentId, ".system_generated", "messages", `${msgId}.json`)
}

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

describe("validators and path containment", () => {
  let brainDir: string

  beforeEach(() => {
    brainDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-brain-"))
  })

  afterEach(() => {
    fs.rmSync(brainDir, { recursive: true, force: true })
  })

  it("validates UUIDs and task ids strictly", () => {
    expect(isValidConversationId(PARENT_ID)).toBe(true)
    expect(isValidConversationId("../etc/passwd")).toBe(false)
    expect(isValidConversationId("not-a-uuid")).toBe(false)
    expect(isValidTaskId("task-39")).toBe(true)
    expect(isValidTaskId("task-../1")).toBe(false)
    expect(isValidTaskId("task-abc")).toBe(false)
  })

  it("rejects traversal and symlinks escaping brainDir", () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "agy-outside-"))
    try {
      const secretFile = path.join(outside, "secret.txt")
      fs.writeFileSync(secretFile, "top secret")
      fs.mkdirSync(path.join(brainDir, PARENT_ID), { recursive: true })
      fs.symlinkSync(secretFile, path.join(brainDir, PARENT_ID, "escape.txt"))

      expect(resolveBrainPath(brainDir, PARENT_ID, "escape.txt")).toBeNull()
      expect(resolveBrainPath(brainDir, "../etc", "passwd")).toBeNull()
      expect(resolveBrainPath(brainDir, PARENT_ID, "..")).toBeNull()
      expect(resolveBrainPath(brainDir, PARENT_ID, "sub/dir")).toBeNull()
      expect(readAgySessionEvents("../etc/passwd", { brainDir })).toBeNull()
      expect(readAgySessionEvents(PARENT_ID, { taskId: "../1", brainDir })).toBeNull()
    } finally {
      fs.rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe("parseWorkflowLog", () => {
  it("tracks phases, running/done/failed agents, and roles with parentheses", () => {
    const log = [
      "- [phase] 1. Research",
      `- [agent:research] API Explorer (Auth) (Neon High): running (${CHILD_1})`,
      `- [agent:research] API Explorer (Auth) (Neon High): done (${CHILD_1}): ok`,
      "- [phase] 2. Build",
      `- [agent:self] Implementer (Neon High): running (${CHILD_2})`,
    ].join("\n")

    const info = parseWorkflowLog("task-10", log, "Ship feature")
    expect(info.hasWorkflowMarkers).toBe(true)
    expect(info.title).toBe("Ship feature")
    expect(info.phase).toBe("2. Build")
    expect(info.agents).toEqual([
      {
        type: "research",
        role: "API Explorer (Auth)",
        model: "Neon High",
        status: "done",
        conversationId: CHILD_1,
        phase: "1. Research",
      },
      {
        type: "self",
        role: "Implementer",
        model: "Neon High",
        status: "running",
        conversationId: CHILD_2,
        phase: "2. Build",
      },
    ])
  })
})

describe("listActiveAgySessions", () => {
  let brainDir: string

  beforeEach(() => {
    brainDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-live-"))
  })

  afterEach(() => {
    fs.rmSync(brainDir, { recursive: true, force: true })
  })

  it("discovers running workflow child agents and removes them when marked done", () => {
    writeJsonl(transcriptPath(brainDir, PARENT_ID), [
      {
        step_index: 10,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-18T18:00:00Z",
        tool_calls: [{ name: "run_workflow", args: { Description: "Build feature" } }],
      },
      {
        step_index: 11,
        type: "GENERIC",
        status: "RUNNING",
        created_at: "2026-12-18T18:00:01Z",
        content: `Tool is running as a background task with task id: ${PARENT_ID}/task-11\nTask Description: Build feature`,
      },
    ])
    writeText(
      taskLogPath(brainDir, PARENT_ID, "task-11"),
      [
        "- [phase] 1. Inspect",
        `- [agent:self] Researcher (Neon High): done (${CHILD_1}): ok`,
        "- [phase] 2. Implement",
        `- [agent:self] Implementer (Neon High): running (${CHILD_2})`,
      ].join("\n")
    )
    writeJsonl(transcriptPath(brainDir, CHILD_2), [
      {
        step_index: 0,
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-12-18T18:01:00Z",
        content: "Implement it",
      },
    ])

    const active = listActiveAgySessions({
      parentSessionIds: [PARENT_ID],
      activeParentSessionIds: new Set([PARENT_ID]),
      brainDir,
    })
    expect(active).toHaveLength(1)
    expect(active[0]).toMatchObject({
      kind: "subagent",
      parentSessionId: PARENT_ID,
      conversationId: CHILD_2,
      taskId: "task-11",
      role: "Implementer",
      model: "Neon High",
      phase: "2. Implement",
      status: "working",
    })

    // Mark child done -> workflow itself remains active while task-11 has no completion message
    writeText(
      taskLogPath(brainDir, PARENT_ID, "task-11"),
      [
        "- [phase] 1. Inspect",
        `- [agent:self] Researcher (Neon High): done (${CHILD_1}): ok`,
        "- [phase] 2. Implement",
        `- [agent:self] Implementer (Neon High): done (${CHILD_2}): shipped`,
      ].join("\n")
    )
    const betweenPhases = listActiveAgySessions({
      parentSessionIds: [PARENT_ID],
      activeParentSessionIds: new Set([PARENT_ID]),
      brainDir,
    })
    expect(betweenPhases).toHaveLength(1)
    expect(betweenPhases[0]).toMatchObject({
      kind: "workflow",
      conversationId: PARENT_ID,
      taskId: "task-11",
      title: "Build feature",
      phase: "2. Implement",
    })

    // Task completion message in messages/*.json removes workflow immediately
    writeJson(messagePath(brainDir, PARENT_ID, "done-11"), {
      id: "done-11",
      sender: `${PARENT_ID}/task-11`,
      timestamp: "2026-12-18T18:05:00Z",
      content: "Task finished",
    })
    expect(
      listActiveAgySessions({
        parentSessionIds: [PARENT_ID],
        activeParentSessionIds: new Set([PARENT_ID]),
        brainDir,
      })
    ).toEqual([])
  })

  it("excludes stale SUBAGENT_STATE_ALIVE entries after reply or server restart", () => {
    writeJsonl(transcriptPath(brainDir, PARENT_ID), [
      {
        step_index: 5,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-18T18:00:00Z",
        tool_calls: [{ name: "invoke_subagent", args: { Role: "Auditor" } }],
      },
    ])
    writeJson(subagentPath(brainDir, PARENT_ID, SUB_1), {
      conversationId: SUB_1,
      subagentDescriptor: { typeName: "research", role: "Auditor" },
      state: "SUBAGENT_STATE_ALIVE",
      spawnStepIndex: 5,
    })
    writeJson(messagePath(brainDir, PARENT_ID, "read"), { oldMsg: true })
    writeJsonl(transcriptPath(brainDir, SUB_1), [
      {
        step_index: 0,
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-12-18T18:00:05Z",
        content: "Audit files",
      },
    ])

    // Still active before reply/restart
    expect(
      listActiveAgySessions({
        parentSessionIds: [PARENT_ID],
        activeParentSessionIds: new Set([PARENT_ID]),
        brainDir,
      })
    ).toHaveLength(1)

    // Parent restart notice kills it despite stale SUBAGENT_STATE_ALIVE
    writeJson(messagePath(brainDir, PARENT_ID, "restart-1"), {
      id: "restart-1",
      sender: "system",
      timestamp: "2026-12-18T18:01:00Z",
      content:
        "[Notice] All your subagents and background tasks have been stopped due to server restart.",
    })
    expect(
      listActiveAgySessions({
        parentSessionIds: [PARENT_ID],
        activeParentSessionIds: new Set([PARENT_ID]),
        brainDir,
      })
    ).toEqual([])

    // Revived child with a newer step survives restart, then vanishes once reply arrives
    writeJsonl(transcriptPath(brainDir, SUB_1), [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-18T18:02:00Z",
        model: "gemini-4-neon-high",
        content: "Back online",
      },
    ])
    const revived = listActiveAgySessions({
      parentSessionIds: [PARENT_ID],
      activeParentSessionIds: new Set([PARENT_ID]),
      brainDir,
    })
    expect(revived).toHaveLength(1)
    expect(revived[0].model).toBe("gemini-4-neon-high")

    writeJson(messagePath(brainDir, PARENT_ID, "reply-1"), {
      id: "reply-1",
      sender: SUB_1,
      timestamp: "2026-12-18T18:03:00Z",
      content: "Done auditing",
    })
    expect(
      listActiveAgySessions({
        parentSessionIds: [PARENT_ID],
        activeParentSessionIds: new Set([PARENT_ID]),
        brainDir,
      })
    ).toEqual([])
  })

  it("drops workflow children whose transcript ended with Task is complete, ignores plain shell tasks, and drops inactive parents", () => {
    writeJsonl(transcriptPath(brainDir, PARENT_ID), [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-18T18:00:00Z",
        tool_calls: [{ name: "run_command", args: { CommandLine: "npm test" } }],
      },
      {
        step_index: 2,
        type: "GENERIC",
        status: "RUNNING",
        created_at: "2026-12-18T18:00:01Z",
        content: `Tool is running as a background task with task id: ${PARENT_ID}/task-2\nTask Description: Run tests`,
      },
    ])
    writeText(taskLogPath(brainDir, PARENT_ID, "task-2"), "PASS tests/foo.test.ts\n")
    expect(
      listActiveAgySessions({
        parentSessionIds: [PARENT_ID],
        activeParentSessionIds: new Set([PARENT_ID]),
        brainDir,
      })
    ).toEqual([])

    writeJsonl(transcriptPath(brainDir, PARENT_ID), [
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-18T18:00:00Z",
        tool_calls: [{ name: "invoke_subagent", args: {} }],
      },
    ])
    writeJson(subagentPath(brainDir, PARENT_ID, SUB_1), {
      conversationId: SUB_1,
      subagentDescriptor: { typeName: "self", role: "Worker" },
      state: "SUBAGENT_STATE_ALIVE",
      spawnStepIndex: 3,
    })
    writeJsonl(transcriptPath(brainDir, SUB_1), [
      {
        step_index: 0,
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-12-18T18:00:10Z",
        content:
          "Task is complete. Summarize what you did and do not call any more tools.",
      },
    ])
    expect(
      listActiveAgySessions({
        parentSessionIds: [PARENT_ID],
        activeParentSessionIds: new Set([PARENT_ID]),
        brainDir,
      })
    ).toEqual([])

    // Even an unfinished subagent disappears immediately if its parent run is no longer live
    writeJsonl(transcriptPath(brainDir, SUB_1), [
      {
        step_index: 0,
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-12-18T18:00:10Z",
        content: "Still running",
      },
    ])
    expect(
      listActiveAgySessions({
        parentSessionIds: [PARENT_ID],
        activeParentSessionIds: new Set(),
        brainDir,
      })
    ).toEqual([])
  })
})

describe("readAgySessionEvents", () => {
  let brainDir: string

  beforeEach(() => {
    brainDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-read-"))
  })

  afterEach(() => {
    fs.rmSync(brainDir, { recursive: true, force: true })
  })

  it("tails incrementally by byte offset and redacts secrets", () => {
    const file = transcriptPath(brainDir, CHILD_1)
    writeJsonl(file, [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-12-18T18:00:00Z",
        content:
          "Check Authorization: Bearer abcdefghijkl123456 and sk-ant-abcdefghijklmnop",
      },
    ])

    const snap1 = readAgySessionEvents(CHILD_1, { brainDir })
    expect(snap1).not.toBeNull()
    expect(snap1!.steps).toHaveLength(1)
    expect(snap1!.steps[0].content).not.toContain("abcdefghijkl123456")
    expect(snap1!.steps[0].content).not.toContain("sk-ant-abcdefghijklmnop")
    expect(redactSecrets("api_key=supersecretvalue")).toContain("[redacted]")

    fs.appendFileSync(
      file,
      `${JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-18T18:00:05Z",
        thinking: "Checking code",
        tool_calls: [{ name: "read_file", args: { Path: '"/tmp/a.ts"' } }],
      })}\n`
    )

    const snap2 = readAgySessionEvents(CHILD_1, { offset: snap1!.byteOffset, brainDir })
    expect(snap2!.steps).toHaveLength(1)
    expect(snap2!.steps[0]).toMatchObject({
      stepIndex: 1,
      thinking: "Checking code",
      toolCalls: [{ name: "read_file", summary: "/tmp/a.ts" }],
    })
  })
})

describe("session stream & workers API integration", () => {
  let conn: ReturnType<typeof openTestDb>
  let fakeHome: string
  let origHome: string | undefined

  beforeEach(() => {
    conn = openTestDb()
    testState.conn = conn
    testState.activeThreads = []
    testState.detected = []
    fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-api-home-"))
    testState.brainDir = path.join(fakeHome, ".gemini", "antigravity-cli", "brain")
    origHome = process.env.HOME
    process.env.HOME = fakeHome
  })

  afterEach(() => {
    if (origHome === undefined) delete process.env.HOME
    else process.env.HOME = origHome
    conn.sqlite.close()
    testState.conn = null
    fs.rmSync(fakeHome, { recursive: true, force: true })
  })

  it("validates params and serves snapshot + SSE done for /api/sessions/[id]/stream", async () => {
    const badId = await streamRoute(
      new Request("http://localhost/api/sessions/bad/stream"),
      {
        params: Promise.resolve({ conversationId: "bad" }),
      }
    )
    expect(badId.status).toBe(400)

    const badTask = await streamRoute(
      new Request(`http://localhost/api/sessions/${CHILD_1}/stream?taskId=../x`),
      { params: Promise.resolve({ conversationId: CHILD_1 }) }
    )
    expect(badTask.status).toBe(400)

    const missing = await streamRoute(
      new Request(`http://localhost/api/sessions/${CHILD_1}/stream`),
      { params: Promise.resolve({ conversationId: CHILD_1 }) }
    )
    expect(missing.status).toBe(404)

    writeJsonl(transcriptPath(testState.brainDir, CHILD_1), [
      {
        step_index: 0,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-18T18:00:00Z",
        content: "All done",
      },
    ])

    const jsonRes = await streamRoute(
      new Request(`http://localhost/api/sessions/${CHILD_1}/stream?format=json`),
      { params: Promise.resolve({ conversationId: CHILD_1 }) }
    )
    expect(jsonRes.status).toBe(200)
    const snap = await jsonRes.json()
    expect(snap.status).toBe("finished")
    expect(snap.steps[0].content).toBe("All done")

    const sseRes = await streamRoute(
      new Request(`http://localhost/api/sessions/${CHILD_1}/stream`),
      { params: Promise.resolve({ conversationId: CHILD_1 }) }
    )
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream")
    const body = await sseRes.text()
    expect(body).toContain("event: snapshot")
    expect(body).toContain("event: done")
  })

  it("scopes liveSessions in GET /api/workers to the requested agent and skips orchestrator queries", async () => {
    const a1 = conn.db
      .insert(schema.agents)
      .values({ name: "Nova", role: "Builder" })
      .returning()
      .get().id
    const a2 = conn.db
      .insert(schema.agents)
      .values({ name: "Scout", role: "Reviewer" })
      .returning()
      .get().id
    const t1 = conn.db
      .insert(schema.threads)
      .values({
        agentId: a1,
        externalSessionId: PARENT_ID,
        externalSessionHarness: "agy",
      })
      .returning()
      .get().id

    writeJsonl(transcriptPath(testState.brainDir, PARENT_ID), [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-18T18:00:00Z",
        tool_calls: [{ name: "run_workflow", args: {} }],
      },
      {
        step_index: 2,
        type: "GENERIC",
        status: "RUNNING",
        created_at: "2026-12-18T18:00:01Z",
        content: `Tool is running as a background task with task id: ${PARENT_ID}/task-2\nTask Description: Run wave`,
      },
    ])
    writeText(
      taskLogPath(testState.brainDir, PARENT_ID, "task-2"),
      `- [phase] Build\n- [agent:self] Engineer (Neon High): running (${CHILD_1})\n`
    )
    testState.activeThreads = [t1]

    const resA1 = await (
      await workersRoute(new Request(`http://localhost/api/workers?agentId=${a1}`))
    ).json()
    expect(resA1.liveSessions).toHaveLength(1)
    expect(resA1.liveSessions[0]).toMatchObject({
      conversationId: CHILD_1,
      role: "Engineer",
      taskId: "task-2",
    })

    const resA2 = await (
      await workersRoute(new Request(`http://localhost/api/workers?agentId=${a2}`))
    ).json()
    expect(resA2.liveSessions).toEqual([])

    const resOrch = await (
      await workersRoute(new Request("http://localhost/api/workers?source=orchestrator"))
    ).json()
    expect(resOrch.liveSessions).toEqual([])
  })
})

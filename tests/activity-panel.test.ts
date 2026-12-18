import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { listAgentRoutines } from "@/actions/routines"
import {
  ACTIVITY_SECTIONS,
  findWorkerForIssue,
  formatLiveElapsed,
  formatRelativeTime,
  formatHarnessBadge,
  indexWorkersByIssue,
  isLiveSessionActive,
  isWorkerOwnedByAgent,
  liveSessionHref,
  liveSessionsCacheKey,
  partitionWorkers,
  upsertWorkerView,
  workerDisplayState,
  workerSessionHref,
  type WorkerView,
} from "@/components/workbench/activity-panel"
import {
  humanizeAgyToolName,
  liveSessionStreamUrl,
  mergeAgySteps,
  type AgySessionStep,
} from "@/components/workbench/live-session-view"
import * as schema from "@/db/schema"
import { agents, routines } from "@/db/schema"

const current = vi.hoisted(() => ({
  conn: null as null | { sqlite: Database.Database; db: ReturnType<typeof drizzle> },
}))

vi.mock("@/db", () => ({
  DATA_DIR: "/tmp",
  DB_PATH: ":memory:",
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
}))

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}))

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.join(process.cwd(), "db", "migrations") })
  return { sqlite, db }
}

function makeWorker(overrides: Partial<WorkerView> & { id: string }): WorkerView {
  return {
    agentId: "agent-1",
    threadId: `thread-${overrides.id}`,
    issueId: null,
    title: `Worker ${overrides.id}`,
    role: "worker",
    harness: "claude",
    status: "working",
    source: "ghost",
    lost: false,
    cwd: null,
    externalSessionId: null,
    summary: null,
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    issueIdentifier: null,
    issueTitle: null,
    issueStatus: null,
    ...overrides,
  }
}

describe("partitionWorkers", () => {
  it("returns empty working and finished lists for empty input", () => {
    expect(partitionWorkers([])).toEqual({ working: [], finished: [] })
  })

  it("separates working from finished and failed while preserving newest-first order", () => {
    const workers = [
      makeWorker({ id: "w4", status: "working" }),
      makeWorker({ id: "w3", status: "finished" }),
      makeWorker({ id: "w2", status: "failed" }),
      makeWorker({ id: "w1", status: "working" }),
    ]

    const result = partitionWorkers(workers)
    expect(result.working.map((w) => w.id)).toEqual(["w4", "w1"])
    expect(result.finished.map((w) => w.id)).toEqual(["w3", "w2"])
  })

  it("puts lost orchestrator workers in the finished group", () => {
    const workers = [
      makeWorker({ id: "w3", source: "orchestrator", lost: true }),
      makeWorker({ id: "w2", source: "orchestrator" }),
      makeWorker({ id: "w1", status: "finished" }),
    ]

    const result = partitionWorkers(workers)
    expect(result.working.map((w) => w.id)).toEqual(["w2"])
    expect(result.finished.map((w) => w.id)).toEqual(["w3", "w1"])
  })

  it("does not mutate the input array", () => {
    const workers = [
      makeWorker({ id: "w2", status: "finished" }),
      makeWorker({ id: "w1", status: "working" }),
    ]
    const snapshot = [...workers]
    partitionWorkers(workers)
    expect(workers).toEqual(snapshot)
  })
})

describe("formatHarnessBadge", () => {
  it("formats native harness ids into human-readable badges", () => {
    expect(formatHarnessBadge("claude")).toBe("Claude Code")
    expect(formatHarnessBadge("agy")).toBe("Antigravity")
  })

  it("handles harness: specs with optional model suffixes and mixed casing", () => {
    expect(formatHarnessBadge("harness:claude")).toBe("Claude Code")
    expect(formatHarnessBadge("harness:claude/claude-sonnet-4-5")).toBe("Claude Code")
    expect(formatHarnessBadge("harness:agy")).toBe("Antigravity")
    expect(formatHarnessBadge("harness:agy/gemini-3-pro")).toBe("Antigravity")
    expect(formatHarnessBadge("  CLAUDE  ")).toBe("Claude Code")
    expect(formatHarnessBadge(" Antigravity ")).toBe("Antigravity")
  })

  it("falls back cleanly for blank or non-harness model strings", () => {
    expect(formatHarnessBadge(null)).toBe("Claude Code")
    expect(formatHarnessBadge(undefined)).toBe("Claude Code")
    expect(formatHarnessBadge("   ")).toBe("Claude Code")
    expect(formatHarnessBadge("openai/gpt-4o")).toBe("openai/gpt-4o")
  })
})

describe("worker-to-issue matching helpers", () => {
  it("indexes workers by bound issueId and ignores unbound workers", () => {
    const w1 = makeWorker({ id: "w1", issueId: "iss-1", status: "working" })
    const w2 = makeWorker({ id: "w2", issueId: null, status: "working" })
    const w3 = makeWorker({ id: "w3", issueId: "iss-2", status: "finished" })

    const indexed = indexWorkersByIssue([w1, w2, w3])
    expect(indexed.size).toBe(2)
    expect(indexed.get("iss-1")?.id).toBe("w1")
    expect(indexed.get("iss-2")?.id).toBe("w3")
  })

  it("prefers a working worker over an earlier finished or failed worker for the same issue", () => {
    const newestFinished = makeWorker({
      id: "w-finished",
      issueId: "iss-1",
      status: "finished",
    })
    const activeWorking = makeWorker({
      id: "w-working",
      issueId: "iss-1",
      status: "working",
    })

    expect(findWorkerForIssue([newestFinished, activeWorking], "iss-1")?.id).toBe(
      "w-working"
    )
    expect(findWorkerForIssue([activeWorking, newestFinished], "iss-1")?.id).toBe(
      "w-working"
    )
  })

  it("keeps the newest worker when multiple workers share the same status for an issue", () => {
    const newer = makeWorker({ id: "w-new", issueId: "iss-1", status: "finished" })
    const older = makeWorker({ id: "w-old", issueId: "iss-1", status: "finished" })

    expect(findWorkerForIssue([newer, older], "iss-1")?.id).toBe("w-new")
  })

  it("returns null when no worker is bound to the requested issue", () => {
    const w1 = makeWorker({ id: "w1", issueId: "iss-1", status: "working" })
    expect(findWorkerForIssue([w1], "iss-999")).toBeNull()
    expect(findWorkerForIssue([], "iss-1")).toBeNull()
  })
})

describe("worker routing and ownership helpers", () => {
  it("builds the canonical /a/<agentId>?worker=<workerId> deep link", () => {
    expect(workerSessionHref({ id: "wrk_123", agentId: "agt_456" })).toBe(
      "/a/agt_456?worker=wrk_123"
    )
    expect(workerSessionHref({ id: "w/1&2", agentId: "a/1" })).toBe(
      "/a/a%2F1?worker=w%2F1%262"
    )
  })

  it("checks whether a worker belongs to the currently viewed agent", () => {
    const worker = makeWorker({ id: "w1", agentId: "agent-1" })
    expect(isWorkerOwnedByAgent(worker, "agent-1")).toBe(true)
    expect(isWorkerOwnedByAgent(worker, "agent-2")).toBe(false)
    expect(isWorkerOwnedByAgent(worker, null)).toBe(false)
    expect(isWorkerOwnedByAgent(worker, undefined)).toBe(false)
    expect(isWorkerOwnedByAgent(worker, "")).toBe(false)
  })
})

describe("listAgentRoutines", () => {
  let conn: ReturnType<typeof openTestDb>

  beforeEach(() => {
    conn = openTestDb()
    current.conn = conn
  })

  afterEach(() => {
    conn.sqlite.close()
    current.conn = null
  })

  it("returns only the requested agent's routines with scheduleLabel, enabled, and running", async () => {
    const base = Date.UTC(2026, 0, 1)
    conn.db
      .insert(agents)
      .values([
        { id: "agent-1", name: "Nova", role: "Engineer", glyph: "g1" },
        { id: "agent-2", name: "Scout", role: "Research", glyph: "g2" },
      ])
      .run()

    conn.db
      .insert(routines)
      .values([
        {
          id: "rt-1",
          name: "Morning triage",
          agentId: "agent-1",
          prompt: "Check open issues",
          schedule: { kind: "daily", time: "09:00" },
          enabled: true,
          createdAt: new Date(base),
        },
        {
          id: "rt-2",
          name: "Hourly pulse",
          agentId: "agent-1",
          prompt: "Check build status",
          schedule: { kind: "hourly", every: 2 },
          enabled: false,
          createdAt: new Date(base + 1000),
        },
        {
          id: "rt-other",
          name: "Other agent routine",
          agentId: "agent-2",
          prompt: "Digest",
          schedule: { kind: "weekdays", time: "08:30" },
          enabled: true,
          createdAt: new Date(base),
        },
      ])
      .run()

    const list = await listAgentRoutines("agent-1")
    expect(list).toEqual([
      {
        id: "rt-1",
        name: "Morning triage",
        scheduleLabel: "Every day at 09:00",
        enabled: true,
        running: false,
      },
      {
        id: "rt-2",
        name: "Hourly pulse",
        scheduleLabel: "Every 2 hours",
        enabled: false,
        running: false,
      },
    ])
  })

  it("returns an empty list when the agent has no routines and rejects blank agentId", async () => {
    expect(await listAgentRoutines("agent-none")).toEqual([])
    await expect(listAgentRoutines("   ")).rejects.toThrow()
  })
})

describe("Ghost Activity panel", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "components/workbench/activity-panel.tsx"),
    "utf8"
  )

  it("shows Working then Finished, with no Threads section and no Routines", () => {
    expect(ACTIVITY_SECTIONS).toEqual(["Working", "Finished"])
    expect(src).not.toContain('<section aria-label="Threads"')
    const order = ACTIVITY_SECTIONS.map((name) =>
      src.indexOf(`<section aria-label="${name}"`)
    )
    expect(order.every((i) => i > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(src).not.toMatch(/routine/i)
    expect(src).toContain("No active workers.")
    expect(src).toContain(
      "Completed workers land here so you can inspect or resume them."
    )
  })

  it("offers no New chat: each bot keeps one ongoing chat", () => {
    expect(src).not.toContain("New chat")
    expect(src).not.toMatch(/createAgentThread|archiveThread|unarchiveThread/)
  })

  it("formats relative times as Now / 5m / 2h / Yesterday / 3d", () => {
    const now = new Date(2026, 11, 11, 15, 0, 0)
    const at = (d: Date) => d.toISOString()
    expect(formatRelativeTime(at(new Date(2026, 11, 11, 14, 59, 40)), now)).toBe("Now")
    expect(formatRelativeTime(at(new Date(2026, 11, 11, 14, 55)), now)).toBe("5m")
    expect(formatRelativeTime(at(new Date(2026, 11, 11, 13, 0)), now)).toBe("2h")
    expect(formatRelativeTime(at(new Date(2026, 11, 10, 20, 0)), now)).toBe("Yesterday")
    expect(formatRelativeTime(at(new Date(2026, 11, 8, 12, 0)), now)).toBe("3d")
    expect(formatRelativeTime("not a date", now)).toBe("")
  })
})

describe("workerDisplayState", () => {
  it("returns working, finished and failed from status when not lost", () => {
    expect(workerDisplayState({ status: "working", lost: false })).toBe("working")
    expect(workerDisplayState({ status: "finished", lost: false })).toBe("finished")
    expect(workerDisplayState({ status: "failed" })).toBe("failed")
  })

  it("returns lost whatever the status, matching partitionWorkers", () => {
    for (const status of ["working", "finished", "failed"] as const) {
      const worker = { status, lost: true }
      expect(workerDisplayState(worker)).toBe("lost")
      expect(partitionWorkers([worker]).finished).toEqual([worker])
    }
  })
})

describe("upsertWorkerView", () => {
  const a = { id: "a", status: "working" as const }
  const b = { id: "b", status: "working" as const }
  const c = { id: "c", status: "failed" as const }

  it("replaces a worker by id and keeps the order", () => {
    const list = [a, b, c]
    const finishedB = { id: "b", status: "finished" as const }
    const next = upsertWorkerView<{ id: string; status: string }>(list, finishedB)
    expect(next).toEqual([a, finishedB, c])
    expect(next[1]).toBe(finishedB)
    expect(list).toEqual([a, b, c])
  })

  it("prepends a worker that is not in the list", () => {
    expect(upsertWorkerView<{ id: string }>([a, b], c)).toEqual([c, a, b])
    expect(upsertWorkerView([], a)).toEqual([a])
  })

  it("returns a new array", () => {
    const list = [a, b]
    const next = upsertWorkerView(list, a)
    expect(next).not.toBe(list)
    expect(next).toEqual(list)
  })
})

describe("live session UI helpers", () => {
  const parent = "11111111-1111-1111-1111-111111111111"
  const child = "22222222-2222-2222-2222-222222222222"

  it("builds deep links for workflows and subagents", () => {
    expect(liveSessionsCacheKey("agent-1")).toBe("live-sessions:agent-1")
    expect(
      liveSessionHref("agent-1", {
        conversationId: parent,
        taskId: "task-12",
        parentSessionId: parent,
      })
    ).toBe(`/a/agent-1?session=${parent}&task=task-12`)
    expect(
      liveSessionHref("agent-1", {
        conversationId: child,
        taskId: "task-12",
        parentSessionId: parent,
      })
    ).toBe(`/a/agent-1?session=${child}&task=task-12&parent=${parent}`)
    expect(
      liveSessionHref("agent-1", {
        conversationId: child,
        taskId: null,
        parentSessionId: parent,
      })
    ).toBe(`/a/agent-1?session=${child}&parent=${parent}`)
  })

  it("matches active live session highlighting by conversationId and taskId", () => {
    expect(
      isLiveSessionActive({ conversationId: child, taskId: "task-1" }, child, "task-1")
    ).toBe(true)
    expect(
      isLiveSessionActive({ conversationId: child, taskId: "task-1" }, child, "task-2")
    ).toBe(false)
    expect(
      isLiveSessionActive({ conversationId: child, taskId: null }, child, null)
    ).toBe(true)
    expect(
      isLiveSessionActive({ conversationId: child, taskId: null }, parent, null)
    ).toBe(false)
  })

  it("formats elapsed durations for live sessions", () => {
    const start = "2026-12-18T12:00:00.000Z"
    const t0 = Date.parse(start)
    expect(formatLiveElapsed(start, t0 + 14_000)).toBe("14s")
    expect(formatLiveElapsed(start, t0 + 125_000)).toBe("2m")
    expect(formatLiveElapsed(start, t0 + 3_900_000)).toBe("1h 05m")
    expect(formatLiveElapsed("bad", t0)).toBe("")
  })

  it("builds stream URLs, humanizes tool names, and merges steps by stepIndex", () => {
    expect(
      liveSessionStreamUrl(child, { taskId: "task-9", parentSessionId: parent })
    ).toBe(`/api/sessions/${child}/stream?taskId=task-9&parent=${parent}`)
    expect(liveSessionStreamUrl(child, { format: "json" })).toBe(
      `/api/sessions/${child}/stream?format=json`
    )
    expect(humanizeAgyToolName("run_workflow")).toBe("Run workflow")

    const makeStep = (stepIndex: number, content: string): AgySessionStep => ({
      stepIndex,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      timestamp: null,
      model: null,
      thinking: null,
      toolCalls: [],
      content,
      exitCode: null,
    })
    const merged = mergeAgySteps(
      [makeStep(2, "old-2"), makeStep(0, "s0")],
      [makeStep(2, "new-2"), makeStep(1, "s1")]
    )
    expect(merged.map((s) => [s.stepIndex, s.content])).toEqual([
      [0, "s0"],
      [1, "s1"],
      [2, "new-2"],
    ])
  })

  it("wires live sessions into ActivityPanel and LiveSessionView into ThreadView", () => {
    const activity = fs.readFileSync(
      path.join(process.cwd(), "components/workbench/activity-panel.tsx"),
      "utf8"
    )
    const threadView = fs.readFileSync(
      path.join(process.cwd(), "components/thread/thread-view.tsx"),
      "utf8"
    )
    expect(activity).toContain("activity-live-session-row")
    expect(activity).toContain('event.type === "session-activity"')
    expect(threadView).toContain("<LiveSessionView")
    expect(threadView).toContain(
      "workerParam || sessionParam || taskParam || parentParam"
    )
  })
})

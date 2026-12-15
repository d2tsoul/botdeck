import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { listAgentRoutines } from "@/actions/routines"
import { archiveThread, unarchiveThread } from "@/actions/threads"
import {
  ACTIVITY_SECTIONS,
  SWIPE_COMMIT_PX,
  SWIPE_TRAY_PX,
  nextThreadId,
  partitionThreads,
  resolveSwipeAction,
  settleSwipeOffset,
  findWorkerForIssue,
  formatRelativeTime,
  threadHref,
  visibleRows,
  formatHarnessBadge,
  indexWorkersByIssue,
  isWorkerOwnedByAgent,
  partitionWorkers,
  workerSessionHref,
  type WorkerView,
} from "@/components/workbench/activity-panel"
import * as schema from "@/db/schema"
import { agents, routines, threads } from "@/db/schema"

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

  it("shows Working, Threads, Finished in that order and no Routines", () => {
    expect(ACTIVITY_SECTIONS).toEqual(["Working", "Threads", "Finished"])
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

  it("creates new chats through actions/threads and offers Show more", () => {
    expect(src).toMatch(
      /import \{[^}]*\bcreateAgentThread\b[^}]*\} from "@\/actions\/threads"/
    )
    expect(src).toContain('aria-label="New chat"')
    expect(src).toContain("Show more")
  })

  it("links thread rows to /a/[agentId]/[threadId]", () => {
    expect(threadHref("agt_1", "thr_2")).toBe("/a/agt_1/thr_2")
    expect(threadHref("a/1", "t 2")).toBe("/a/a%2F1/t%202")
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

  it("limits rows until expanded", () => {
    const rows = [1, 2, 3, 4, 5, 6, 7]
    expect(visibleRows(rows, false, 5)).toEqual({ rows: [1, 2, 3, 4, 5], hasMore: true })
    expect(visibleRows(rows, true, 5)).toEqual({ rows, hasMore: true })
    expect(visibleRows([1], false, 5)).toEqual({ rows: [1], hasMore: false })
  })
})

describe("thread swipe actions", () => {
  it("swiping right (+x, left side) deletes; swiping left (-x, right side) archives", () => {
    expect(SWIPE_COMMIT_PX).toBe(96)
    expect(resolveSwipeAction(96)).toBe("delete")
    expect(resolveSwipeAction(140)).toBe("delete")
    expect(resolveSwipeAction(-96)).toBe("archive")
    expect(resolveSwipeAction(-140)).toBe("archive")
    expect(resolveSwipeAction(95)).toBeNull()
    expect(resolveSwipeAction(-95)).toBeNull()
    expect(resolveSwipeAction(0)).toBeNull()
    expect(resolveSwipeAction(40, 30)).toBe("delete")
    expect(resolveSwipeAction(-40, 30)).toBe("archive")
  })

  it("rests a short swipe closed and a half-way swipe on its open tray", () => {
    expect(settleSwipeOffset(10)).toBe(0)
    expect(settleSwipeOffset(-10)).toBe(0)
    expect(settleSwipeOffset(SWIPE_TRAY_PX / 2)).toBe(SWIPE_TRAY_PX)
    expect(settleSwipeOffset(-SWIPE_TRAY_PX / 2)).toBe(-SWIPE_TRAY_PX)
  })

  it("splits active from archived threads, keeping order", () => {
    const rows = [
      { id: "a", archivedAt: null },
      { id: "b", archivedAt: "2026-12-10T00:00:00.000Z" },
      { id: "c" },
      { id: "d", archivedAt: "2026-12-09T00:00:00.000Z" },
    ]
    const { active, archived } = partitionThreads(rows)
    expect(active.map((t) => t.id)).toEqual(["a", "c"])
    expect(archived.map((t) => t.id)).toEqual(["b", "d"])
  })

  it("picks the next thread down, then up, after a delete", () => {
    const rows = [{ id: "a" }, { id: "b" }, { id: "c" }]
    expect(nextThreadId(rows, "a")).toBe("b")
    expect(nextThreadId(rows, "c")).toBe("b")
    expect(nextThreadId([{ id: "a" }], "a")).toBeNull()
    expect(nextThreadId(rows, "missing")).toBe("a")
  })

  it("wraps rows in a swipeable row with Delete (left) and Archive (right) trays", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "components/workbench/activity-panel.tsx"),
      "utf8"
    )
    expect(src).toContain("<SwipeableThreadRow")
    expect(src).toContain("onWheel")
    expect(src).toContain("Math.abs(event.deltaX) <= Math.abs(event.deltaY)")
    expect(src).toContain("SWIPE_DRAG_SLOP_PX")
    expect(src).toContain("bg-[#FF7A4D]")
    expect(src.indexOf("Left side tray")).toBeLessThan(src.indexOf("Right side tray"))
    expect(src).toContain('title: "Thread archived"')
    expect(src).toContain("Archived ({archivedThreads.length})")
    expect(src).toContain("Restore")
  })
})

describe("archiveThread / unarchiveThread", () => {
  let conn: ReturnType<typeof openTestDb>

  beforeEach(() => {
    conn = openTestDb()
    current.conn = conn
    conn.db
      .insert(agents)
      .values({ id: "agent-1", name: "Nova", role: "r", glyph: "g" })
      .run()
    conn.db.insert(threads).values({ id: "thr-1", agentId: "agent-1" }).run()
  })

  afterEach(() => {
    conn.sqlite.close()
    current.conn = null
  })

  const archivedAt = () =>
    conn.db.select({ archivedAt: threads.archivedAt }).from(threads).get()?.archivedAt

  it("stamps archived_at and clears it on restore", async () => {
    expect(archivedAt()).toBeNull()
    await archiveThread("thr-1")
    expect(archivedAt()).toBeInstanceOf(Date)
    await unarchiveThread("thr-1")
    expect(archivedAt()).toBeNull()
  })

  it("rejects a blank thread id", async () => {
    await expect(archiveThread("")).rejects.toThrow()
    await expect(unarchiveThread("")).rejects.toThrow()
  })
})

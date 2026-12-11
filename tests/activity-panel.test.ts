import { describe, expect, it } from "vitest"

import {
  findWorkerForIssue,
  formatHarnessBadge,
  indexWorkersByIssue,
  isWorkerOwnedByAgent,
  partitionWorkers,
  workerSessionHref,
  type WorkerView,
} from "@/components/workbench/activity-panel"

function makeWorker(overrides: Partial<WorkerView> & { id: string }): WorkerView {
  return {
    agentId: "agent-1",
    threadId: `thread-${overrides.id}`,
    issueId: null,
    title: `Worker ${overrides.id}`,
    role: "worker",
    harness: "claude",
    status: "working",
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

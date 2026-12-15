import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  formatElapsed,
  ORCHESTRATOR_RECENT_LIMIT,
  ORCHESTRATOR_WORKERS_CACHE_KEY,
  orchestratorRoleLabel,
  orchestratorSessionHref,
  parseOrchestratorRoute,
  sessionDuration,
  splitOrchestratorSessions,
} from "@/components/workbench/orchestrator-section"

// Strip comments so assertions only see code
const code = (file: string) =>
  fs
    .readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")

type Row = {
  id: string
  status: "working" | "finished" | "failed"
  lost: boolean
  startedAt: string
}

const at = (minutesAgo: number) =>
  new Date(Date.UTC(2026, 11, 15, 12, 0) - minutesAgo * 60_000).toISOString()

const row = (
  id: string,
  status: Row["status"],
  minutesAgo: number,
  lost = false
): Row => ({
  id,
  status,
  lost,
  startedAt: at(minutesAgo),
})

describe("orchestratorRoleLabel", () => {
  it("maps the orchestrator roles", () => {
    expect(orchestratorRoleLabel("issue_writer")).toBe("Writer")
    expect(orchestratorRoleLabel("writer")).toBe("Writer")
    expect(orchestratorRoleLabel("lead_engineer")).toBe("Engineer")
    expect(orchestratorRoleLabel("engineer")).toBe("Engineer")
    expect(orchestratorRoleLabel("reviewer")).toBe("Reviewer")
  })

  it("shows any other role as-is and an empty role as Worker", () => {
    expect(orchestratorRoleLabel("product_owner")).toBe("product_owner")
    expect(orchestratorRoleLabel("")).toBe("Worker")
    expect(orchestratorRoleLabel("   ")).toBe("Worker")
    expect(orchestratorRoleLabel(null)).toBe("Worker")
  })
})

describe("formatElapsed", () => {
  const start = "2026-12-15T12:00:00.000Z"
  const plus = (ms: number) => new Date(Date.parse(start) + ms)

  it("shows seconds under a minute", () => {
    expect(formatElapsed(start, plus(0))).toBe("0s")
    expect(formatElapsed(start, plus(45_000))).toBe("45s")
    expect(formatElapsed(start, plus(59_999))).toBe("59s")
  })

  it("shows minutes under an hour", () => {
    expect(formatElapsed(start, plus(60_000))).toBe("1m")
    expect(formatElapsed(start, plus(12 * 60_000 + 30_000))).toBe("12m")
    expect(formatElapsed(start, plus(3_599_999))).toBe("59m")
  })

  it("shows hours with padded minutes", () => {
    expect(formatElapsed(start, plus(3_600_000))).toBe("1h 00m")
    expect(formatElapsed(start, plus(65 * 60_000))).toBe("1h 05m")
    expect(formatElapsed(start, plus(26 * 3_600_000 + 7 * 60_000))).toBe("26h 07m")
  })

  it("accepts a timestamp end and never goes negative", () => {
    expect(formatElapsed(start, Date.parse(start) + 5_000)).toBe("5s")
    expect(formatElapsed(start, plus(-10_000))).toBe("0s")
  })

  it("returns an empty string for an invalid date", () => {
    expect(formatElapsed("not a date", plus(1000))).toBe("")
    expect(formatElapsed(start, "nope")).toBe("")
  })
})

describe("sessionDuration", () => {
  const base = { startedAt: "2026-12-15T12:00:00.000Z", finishedAt: null }
  const now = Date.parse("2026-12-15T12:12:00.000Z")

  it("uses elapsed time while running, finishedAt − startedAt after, Lost when lost", () => {
    expect(sessionDuration({ ...base, status: "working", lost: false }, now)).toBe("12m")
    expect(
      sessionDuration(
        {
          ...base,
          status: "finished",
          lost: false,
          finishedAt: "2026-12-15T12:00:45.000Z",
        },
        now
      )
    ).toBe("45s")
    expect(sessionDuration({ ...base, status: "working", lost: true }, now)).toBe("Lost")
  })
})

describe("splitOrchestratorSessions", () => {
  it("puts working rows in Running and lost ones in Recent", () => {
    const { running, recent } = splitOrchestratorSessions([
      row("a", "working", 1),
      row("b", "working", 2, true),
      row("c", "failed", 3),
    ])
    expect(running.map((w) => w.id)).toEqual(["a"])
    expect(recent.map((w) => w.id)).toEqual(["b", "c"])
  })

  it("orders both lists newest first", () => {
    const { running, recent } = splitOrchestratorSessions([
      row("old-run", "working", 30),
      row("new-run", "working", 1),
      row("old-done", "finished", 50),
      row("new-done", "finished", 5),
    ])
    expect(running.map((w) => w.id)).toEqual(["new-run", "old-run"])
    expect(recent.map((w) => w.id)).toEqual(["new-done", "old-done"])
  })

  it("keeps at most 5 recent sessions, the newest", () => {
    expect(ORCHESTRATOR_RECENT_LIMIT).toBe(5)
    const rows = Array.from({ length: 8 }, (_, i) => row(`d${i}`, "finished", i))
    const { recent } = splitOrchestratorSessions(rows)
    expect(recent.map((w) => w.id)).toEqual(["d0", "d1", "d2", "d3", "d4"])
  })

  it("returns an empty Recent list when nothing finished (heading hidden)", () => {
    expect(splitOrchestratorSessions([row("a", "working", 1)]).recent).toEqual([])
    expect(splitOrchestratorSessions([])).toEqual({ running: [], recent: [] })
  })
})

describe("orchestrator session routes", () => {
  it("encodes the worker id into /o/<id>", () => {
    expect(orchestratorSessionHref("w1")).toBe("/o/w1")
    expect(orchestratorSessionHref("a/b c?d")).toBe("/o/a%2Fb%20c%3Fd")
  })

  it("parses the active worker back out of the pathname", () => {
    expect(parseOrchestratorRoute(orchestratorSessionHref("a/b c"))).toBe("a/b c")
    expect(parseOrchestratorRoute("/a/bot")).toBeNull()
    expect(parseOrchestratorRoute("/o")).toBeNull()
    expect(parseOrchestratorRoute("/o/%E0%A4%A")).toBeNull()
    expect(parseOrchestratorRoute(null)).toBeNull()
  })
})

describe("orchestrator panel source", () => {
  const panel = code("components/workbench/persistent-right-panel.tsx")
  const section = code("components/workbench/orchestrator-section.tsx")
  const view = code("components/workbench/orchestrator-session-view.tsx")
  const page = code("app/(workspace)/o/[workerId]/page.tsx")

  it("keeps the panel memoized and renders the section in one aside", () => {
    expect(panel).toContain("React.memo(function PersistentRightPanel")
    expect(panel).toContain("<OrchestratorSection workers={orchestratorWorkers} />")
    expect(panel.match(/<aside/g)).toHaveLength(1)
    // No orchestrator workers and not a bot page: no <aside> at all
    expect(panel).toContain(
      "if (!rightPanelOpen || (!route && !orchestrator)) return null"
    )
  })

  it("fetches orchestrator workers through the client cache, polls and follows SSE", () => {
    expect(ORCHESTRATOR_WORKERS_CACHE_KEY).toBe("workers:orchestrator")
    expect(section).toContain("useCachedFetch(ORCHESTRATOR_WORKERS_CACHE_KEY")
    expect(section).toContain("/api/workers?source=orchestrator")
    expect(section).toContain("React.memo(function OrchestratorSection(")
    expect(section).toContain('aria-label="Orchestrator"')
    expect(section).toContain('document.visibilityState === "visible"')
    expect(section).toContain("POLL_INTERVAL_MS = 4000")
    expect(section).toContain('event.type === "worker-updated"')
    expect(section).toContain(
      "React.startTransition(() => router.push(orchestratorSessionHref(id)))"
    )
    expect(section).toContain('aria-current={active ? "true" : undefined}')
    expect(section).toContain("recent.length > 0 &&")
  })

  it("renders the session read-only with the shared Transcript", () => {
    expect(page).toContain("<OrchestratorSessionView")
    expect(view).toContain('from "@/components/thread/transcript"')
    expect(view).toContain("<Transcript")
    expect(view).not.toContain("ChatSession")
    expect(view).not.toContain("useChat")
    expect(view).not.toContain("Composer")
    expect(view).not.toMatch(/steer/i)
    expect(view).not.toContain("Mark finished")
    expect(view).toContain("Session not found")
    expect(view).toContain("event.workerId !== workerId")
    expect(view).toContain("threadMessages(threadId!)")
    expect(view).toContain("if (window.history.length > 1) router.back()")
    expect(view).toContain('else router.push("/")')
  })

  it("never refreshes or notifies for worker-updated", () => {
    const notifier = code("components/workspace/notifier.tsx")
    const skip = notifier.indexOf('if (event.type === "worker-updated") return')
    expect(skip).toBeGreaterThan(-1)
    expect(skip).toBeLessThan(notifier.indexOf("router.refresh()"))
    expect(skip).toBeLessThan(notifier.indexOf("describe(event)"))
  })
})

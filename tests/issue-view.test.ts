import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  isOptimisticIssue,
  optimisticIssue,
  parseLabels,
  type IssueDraft,
  type IssueRecord,
} from "@/components/issues/issue-dialog"
import {
  countOpenIssues,
  formatIssueTime,
  GHOST_ISSUE_GROUPS,
  ghostGroupForStatus,
  groupIssuesByMilestone,
  groupIssuesByStatus,
  isIssueBlocked,
  nextStatusForGroup,
  replaceIssue,
  resolveInitialIssueScope,
  resolveWorkerAgentId,
} from "@/components/issues/issue-view"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")

function makeIssue(overrides: Partial<IssueRecord> & { id: string }): IssueRecord {
  return {
    identifier: `GH-${overrides.id}`,
    title: `Issue ${overrides.id}`,
    description: null,
    status: "backlog",
    priority: "medium",
    labels: [],
    agentId: null,
    milestoneId: null,
    blockedBy: [],
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

const ISSUES: IssueRecord[] = [
  makeIssue({ id: "1", status: "triage", agentId: "a1", title: "Fix login" }),
  makeIssue({ id: "2", status: "in_progress", agentId: "a2", labels: ["Frontend"] }),
  makeIssue({
    id: "3",
    status: "in_review",
    agentId: "a1",
    description: "Crash on boot",
  }),
  makeIssue({ id: "4", status: "done" }),
  makeIssue({ id: "5", status: "backlog", agentId: "a2", title: "Rate-limit search" }),
]

const ids = (groups: ReturnType<typeof groupIssuesByStatus<IssueRecord>>) =>
  Object.fromEntries(groups.map((g) => [g.status, g.issues.map((i) => i.id)]))

describe("Ghost issue grouping", () => {
  it("defines the three Ghost groups in order: In progress, To do, Done", () => {
    expect(GHOST_ISSUE_GROUPS.map((g) => [g.key, g.label])).toEqual([
      ["in_progress", "In progress"],
      ["todo", "To do"],
      ["done", "Done"],
    ])
    const groups = groupIssuesByStatus([])
    expect(groups.map((g) => g.label)).toEqual(["In progress", "To do", "Done"])
    expect(groups.every((g) => g.issues.length === 0)).toBe(true)
  })

  it("maps DB statuses into In progress, To do, and Done", () => {
    expect(ghostGroupForStatus("in_progress")).toBe("in_progress")
    expect(ghostGroupForStatus("in_review")).toBe("in_progress")
    expect(ghostGroupForStatus("backlog")).toBe("todo")
    expect(ghostGroupForStatus("triage")).toBe("todo")
    expect(ghostGroupForStatus("done")).toBe("done")
  })

  it("cycles Ghost group statuses cleanly: To do -> In progress -> Done -> To do", () => {
    expect(nextStatusForGroup("todo")).toBe("in_progress")
    expect(nextStatusForGroup("in_progress")).toBe("done")
    expect(nextStatusForGroup("done")).toBe("backlog")
  })

  it("buckets issues into the three Ghost groups preserving input order", () => {
    expect(ids(groupIssuesByStatus(ISSUES))).toEqual({
      in_progress: ["2", "3"],
      todo: ["1", "5"],
      done: ["4"],
    })
  })

  it("counts open issues (In progress + To do, excluding Done)", () => {
    expect(countOpenIssues(ISSUES)).toBe(4)
    expect(countOpenIssues([makeIssue({ id: "9", status: "done" })])).toBe(0)
  })

  it("keeps only the given bot's issues when agentId is set", () => {
    expect(ids(groupIssuesByStatus(ISSUES, { agentId: "a1" }))).toEqual({
      in_progress: ["3"],
      todo: ["1"],
      done: [],
    })
  })

  it("searches identifier, title, description and labels case-insensitively", () => {
    const match = (search: string) =>
      groupIssuesByStatus(ISSUES, { search })
        .flatMap((g) => g.issues)
        .map((i) => i.id)
    expect(match("  LOGIN ")).toEqual(["1"])
    expect(match("crash")).toEqual(["3"])
    expect(match("frontend")).toEqual(["2"])
    expect(match("gh-4")).toEqual(["4"])
    expect(match("nothing-matches")).toEqual([])
    expect(match("   ")).toHaveLength(5)
  })

  it("does not mutate the input array", () => {
    const input = [...ISSUES]
    groupIssuesByStatus(input, { agentId: "a1", search: "x" })
    expect(input).toEqual(ISSUES)
  })
})

describe("formatIssueTime", () => {
  const now = Date.UTC(2026, 5, 10, 12, 0, 0)

  it("formats relative timestamps in Ghost short form", () => {
    expect(formatIssueTime(now - 20_000, now)).toBe("Now")
    expect(formatIssueTime(now - 2 * 60_000, now)).toBe("2m")
    expect(formatIssueTime(now - 3 * 3600_000, now)).toBe("3h")
    expect(formatIssueTime(now - 25 * 3600_000, now)).toBe("Yesterday")
    expect(formatIssueTime(now - 4 * 86_400_000, now)).toBe("4d")
    expect(formatIssueTime(0, now)).toBe("")
  })
})

describe("resolveWorkerAgentId", () => {
  const agents = [{ id: "a1" }, { id: "a2" }]

  it("prefers the issue assignee, then active bot, then first available bot", () => {
    expect(resolveWorkerAgentId({ agentId: "a2" }, "a1", agents)).toBe("a2")
    expect(resolveWorkerAgentId({ agentId: null }, "a1", agents)).toBe("a1")
    expect(resolveWorkerAgentId({ agentId: null }, null, agents)).toBe("a1")
    expect(resolveWorkerAgentId({ agentId: null }, null, [])).toBeNull()
  })
})

describe("parseLabels", () => {
  it("trims, drops empties and case-insensitive duplicates", () => {
    expect(parseLabels(" bug, ui ,, Bug ,")).toEqual(["bug", "ui"])
  })

  it("returns an empty list for blank input", () => {
    expect(parseLabels("   ")).toEqual([])
  })
})

describe("resolveInitialIssueScope", () => {
  it("honors defaultScope='all' for Home even when an agent is active", () => {
    expect(resolveInitialIssueScope("a1", "all")).toBe("all")
  })

  it("defaults to 'bot' for ThreadView when activeAgentId is set", () => {
    expect(resolveInitialIssueScope("a1")).toBe("bot")
    expect(resolveInitialIssueScope("a1", "bot")).toBe("bot")
  })

  it("falls back to 'all' when no agent is active", () => {
    expect(resolveInitialIssueScope(null)).toBe("all")
    expect(resolveInitialIssueScope(undefined)).toBe("all")
    expect(resolveInitialIssueScope(null, "bot")).toBe("all")
    expect(resolveInitialIssueScope("", "bot")).toBe("all")
  })
})

describe("Ghost Issues view & dialog markup", () => {
  const view = read("components/issues/issue-view.tsx")
  const dialog = read("components/issues/issue-dialog.tsx")

  it("includes List/Board gh-switch, New issue button, and open count header", () => {
    expect(view).toContain("gh-switch")
    expect(view).toContain("List")
    expect(view).toContain("Board")
    expect(view).toContain("New issue")
    expect(view).toContain("{openCount} open")
  })

  it("renders exact Ghost circular status marks and done strikethrough", () => {
    expect(view).toContain('data-status-mark="in_progress"')
    expect(view).toContain('data-status-mark="todo"')
    expect(view).toContain('data-status-mark="done"')
    expect(view).toContain("#3D3D3F")
    expect(view).toContain("#F2F2F3")
    expect(view).toContain("#303034")
    expect(view).toContain("#C8C8CC")
    expect(view).toContain("text-[#8F8F91] line-through")
  })

  it("wires Spawn worker on To do items to POST /api/workers with issueId", () => {
    expect(view).toContain("Spawn worker")
    expect(view).toContain('fetch("/api/workers"')
    expect(view).toContain("issueId: issue.id")
  })

  it("supports bot/all scope toggle, search filter, and inline status cycling", () => {
    expect(view).toContain("This bot")
    expect(view).toContain("All bots")
    expect(view).toContain("Filter issues")
    expect(view).toContain("agentId: filterAgentId,")
    expect(view).toContain("groupIssuesByStatus(issues, filter)")
    expect(view).toContain("groupIssuesByMilestone(issues, milestones, filter)")
    expect(view).toContain('aria-label="Milestone filter"')
    expect(view).toContain('aria-label="Group"')
    expect(view).toContain("nextStatusForGroup(groupKey)")
    expect(view).toContain('method: "PATCH"')
  })

  it("shows the milestone filter's label in full or ending in an ellipsis", () => {
    const filter = view.slice(
      view.indexOf('data-testid="milestone-filter"'),
      view.indexOf("</select>")
    )
    expect(filter).toContain('aria-label="Milestone filter"')
    // A transparent native select over a visible label that truncates
    expect(filter).toMatch(
      /data-testid="milestone-filter-label"\s+className="[^"]*\btruncate\b/
    )
    expect(filter).toContain("absolute inset-0")
    expect(filter).toContain("opacity-0")
    // Never squeezed below "All milestones", capped so long names get "…"
    expect(filter).toMatch(/className="[^"]*\bmin-w-28\b[^"]*"/)
    expect(filter).toMatch(/\bmax-w-44\b/)
    expect(view).not.toContain("max-w-36 min-w-0 shrink")
    // A deleted milestone falls back to what the select shows
    expect(view).toContain('"All milestones")')
  })

  it("renders 3 equal #141416 board columns with #1A1A1D cards and 44px list rows", () => {
    expect(view).toContain("<Card")
    expect(view).toContain("h-[44px]")
    expect(view).toContain("rounded-[10px]")
    expect(view).toContain("#141416")
    expect(view).toContain("rounded-[20px]")
    expect(view).toContain("#1A1A1D")
    expect(view).toContain("rounded-[12px]")
    expect(view).toContain("bg-[#272729]")
  })

  it("styles IssueDialog with Ghost dark #141416 surface and zero blue accents", () => {
    expect(dialog).toContain("bg-[#141416]")
    expect(dialog).toContain("gh-field")
    expect(dialog).not.toMatch(/sky-|blue-|indigo-|cyan-/)
    expect(view).not.toMatch(/sky-|blue-|indigo-|cyan-/)
  })
})

describe("milestones and blockers", () => {
  const MILESTONES = [
    { id: "m1", name: "Alpha" },
    { id: "m2", name: "Beta" },
  ]
  const issues = [
    makeIssue({ id: "1", milestoneId: "m2" }),
    makeIssue({ id: "2", milestoneId: "m1", agentId: "a1" }),
    makeIssue({ id: "3" }),
    makeIssue({ id: "4", milestoneId: "m1" }),
    makeIssue({ id: "5", milestoneId: "gone" }),
  ]
  const bucket = (sections: ReturnType<typeof groupIssuesByMilestone<IssueRecord>>) =>
    sections.map((s) => [s.key, s.label, s.issues.map((i) => i.id)])

  it("groups by milestone in milestone order with a trailing No milestone section", () => {
    expect(bucket(groupIssuesByMilestone(issues, MILESTONES))).toEqual([
      ["m1", "Alpha", ["2", "4"]],
      ["m2", "Beta", ["1"]],
      ["none", "No milestone", ["3", "5"]],
    ])
    expect(bucket(groupIssuesByMilestone([], []))).toEqual([["none", "No milestone", []]])
  })

  it("applies the milestone, bot and search filters when grouping", () => {
    expect(
      bucket(
        groupIssuesByMilestone(issues, MILESTONES, { milestoneId: "m1", agentId: "a1" })
      )
    ).toEqual([
      ["m1", "Alpha", ["2"]],
      ["m2", "Beta", []],
      ["none", "No milestone", []],
    ])
    expect(ids(groupIssuesByStatus(issues, { milestoneId: null }))).toEqual({
      in_progress: [],
      todo: ["3"],
      done: [],
    })
    expect(ids(groupIssuesByStatus(issues, { milestoneId: "m2" })).todo).toEqual(["1"])
  })

  it("marks an issue blocked only while a blocker is unfinished", () => {
    const byId = new Map([
      ["a", { status: "done" as const }],
      ["b", { status: "in_progress" as const }],
      ["c", { status: "backlog" as const }],
    ])
    expect(isIssueBlocked({ blockedBy: [] }, byId)).toBe(false)
    expect(isIssueBlocked({ blockedBy: ["a"] }, byId)).toBe(false)
    expect(isIssueBlocked({ blockedBy: ["a", "b"] }, byId)).toBe(true)
    expect(isIssueBlocked({ blockedBy: ["c"] }, byId)).toBe(true)
    expect(isIssueBlocked({ blockedBy: ["missing"] }, byId)).toBe(false)
  })

  it("renders the Blocked mark in both List rows and Board cards", () => {
    const source = read("components/issues/issue-view.tsx")
    expect(source).toContain('aria-label="Blocked"')
    expect(source.match(/\{blocked && <BlockedMark \/>\}/g)).toHaveLength(2)
  })
})

describe("optimistic issue rows", () => {
  const draft: IssueDraft = {
    title: "New thing",
    description: null,
    status: "backlog",
    priority: "medium",
    labels: [],
    agentId: null,
    milestoneId: null,
    blockedBy: [],
  }

  it("shows a temporary row first, then replaces it with the server's issue", () => {
    const existing = [makeIssue({ id: "1" }), makeIssue({ id: "2" })]
    const temp = optimisticIssue(draft)
    expect(isOptimisticIssue(temp)).toBe(true)

    const shown = replaceIssue(existing, temp.id, temp)
    expect(shown.map((issue) => issue.id)).toEqual([temp.id, "1", "2"])

    const saved = makeIssue({ id: "9", title: "New thing" })
    const confirmed = replaceIssue(shown, temp.id, saved)
    expect(confirmed.map((issue) => issue.id)).toEqual(["9", "1", "2"])
    expect(confirmed.some(isOptimisticIssue)).toBe(false)
  })

  it("keeps one copy when a refresh already brought the saved issue in", () => {
    const temp = optimisticIssue(draft)
    const saved = makeIssue({ id: "9" })
    const list = [saved, temp, makeIssue({ id: "1" })]
    expect(replaceIssue(list, temp.id, saved).map((issue) => issue.id)).toEqual([
      "9",
      "1",
    ])
    // The temporary row was already gone: the saved issue is not added twice
    expect(replaceIssue([saved], temp.id, saved).map((issue) => issue.id)).toEqual(["9"])
  })

  it("removes the temporary row when the create fails", () => {
    const temp = optimisticIssue(draft)
    const list = replaceIssue([makeIssue({ id: "1" })], temp.id, temp)
    expect(replaceIssue(list, temp.id, null).map((issue) => issue.id)).toEqual(["1"])
  })

  it("restores the previous record when an edit fails", () => {
    const previous = makeIssue({ id: "1", title: "Before" })
    const edited = optimisticIssue({ ...draft, title: "After" }, previous)
    expect(edited.id).toBe("1")
    expect(isOptimisticIssue(edited)).toBe(false)
    const shown = replaceIssue([previous], edited.id, edited)
    expect(shown[0].title).toBe("After")
    expect(replaceIssue(shown, edited.id, previous)[0].title).toBe("Before")
  })

  it("marks temporary rows with data-optimistic and saves through runOptimistic", () => {
    const view = fs.readFileSync(
      path.join(root, "components/issues/issue-view.tsx"),
      "utf8"
    )
    expect(view).toContain("data-optimistic={isOptimisticIssue(issue) || undefined}")
    const dialog = fs.readFileSync(
      path.join(root, "components/issues/issue-dialog.tsx"),
      "utf8"
    )
    expect(dialog).toContain("runOptimistic(")
    expect(view).toContain('data-testid="issue-new"')
  })

  it("keeps the header's open count, scope toggle and New issue on one line", () => {
    const view = fs.readFileSync(
      path.join(root, "components/issues/issue-view.tsx"),
      "utf8"
    )
    // The className on the element that renders each label
    const classBefore = (marker: string) => {
      const at = view.indexOf(marker)
      expect(at).toBeGreaterThan(-1)
      const head = view.slice(0, at)
      return head.slice(head.lastIndexOf("className="))
    }
    expect(classBefore("{openCount} open")).toContain("whitespace-nowrap")
    expect(classBefore('{scope === "bot" ? "This bot" : "All bots"}')).toContain(
      "whitespace-nowrap"
    )
    const newButton = view.slice(view.indexOf('data-testid="issue-new"'))
    expect(newButton.match(/className="([^"]+)"/)?.[1]).toContain("whitespace-nowrap")
    expect(view).toMatch(/className="flex min-h-10 shrink-0 flex-wrap/)
  })
})

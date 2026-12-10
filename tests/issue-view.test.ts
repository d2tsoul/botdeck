import { describe, expect, it } from "vitest"

import { parseLabels, type IssueRecord } from "@/components/issues/issue-dialog"
import {
  groupIssuesByStatus,
  resolveInitialIssueScope,
} from "@/components/issues/issue-view"

function makeIssue(overrides: Partial<IssueRecord> & { id: string }): IssueRecord {
  return {
    identifier: `BOT-${overrides.id}`,
    title: `Issue ${overrides.id}`,
    description: null,
    status: "backlog",
    priority: "medium",
    labels: [],
    agentId: null,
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
    status: "in_progress",
    agentId: "a1",
    description: "Crash on boot",
  }),
  makeIssue({ id: "4", status: "done" }),
]

const ids = (groups: ReturnType<typeof groupIssuesByStatus<IssueRecord>>) =>
  Object.fromEntries(groups.map((g) => [g.status, g.issues.map((i) => i.id)]))

describe("groupIssuesByStatus", () => {
  it("returns all five Linear-style statuses in board order with labels", () => {
    const groups = groupIssuesByStatus([])
    expect(groups.map((g) => g.status)).toEqual([
      "triage",
      "backlog",
      "in_progress",
      "in_review",
      "done",
    ])
    expect(groups.map((g) => g.label)).toEqual([
      "Triage",
      "Backlog",
      "In Progress",
      "In Review",
      "Done",
    ])
    expect(groups.every((g) => g.issues.length === 0)).toBe(true)
  })

  it("buckets issues by status preserving input order", () => {
    expect(ids(groupIssuesByStatus(ISSUES))).toEqual({
      triage: ["1"],
      backlog: [],
      in_progress: ["2", "3"],
      in_review: [],
      done: ["4"],
    })
  })

  it("keeps only the given bot's issues when agentId is set", () => {
    expect(ids(groupIssuesByStatus(ISSUES, { agentId: "a1" }))).toEqual({
      triage: ["1"],
      backlog: [],
      in_progress: ["3"],
      in_review: [],
      done: [],
    })
  })

  it("keeps every issue when agentId is null", () => {
    const groups = groupIssuesByStatus(ISSUES, { agentId: null })
    expect(groups.flatMap((g) => g.issues)).toHaveLength(4)
  })

  it("searches identifier, title, description and labels case-insensitively", () => {
    const match = (search: string) =>
      groupIssuesByStatus(ISSUES, { search })
        .flatMap((g) => g.issues)
        .map((i) => i.id)
    expect(match("  LOGIN ")).toEqual(["1"])
    expect(match("crash")).toEqual(["3"])
    expect(match("frontend")).toEqual(["2"])
    expect(match("bot-4")).toEqual(["4"])
    expect(match("nothing-matches")).toEqual([])
    expect(match("   ")).toHaveLength(4)
  })

  it("combines bot scope and search", () => {
    const groups = groupIssuesByStatus(ISSUES, { agentId: "a2", search: "login" })
    expect(groups.flatMap((g) => g.issues)).toEqual([])
  })

  it("does not mutate the input array", () => {
    const input = [...ISSUES]
    groupIssuesByStatus(input, { agentId: "a1", search: "x" })
    expect(input).toEqual(ISSUES)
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

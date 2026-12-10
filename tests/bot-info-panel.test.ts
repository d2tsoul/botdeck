import { describe, expect, it } from "vitest"

import {
  botInfoUrl,
  countOpenIssues,
  formatInstructions,
  formatIssueBreakdown,
  formatMemorySnippet,
  formatModel,
  NO_INSTRUCTIONS_FALLBACK,
} from "@/components/workbench/bot-info-panel"
import type { IssueCounts } from "@/lib/bot-info"

function counts(partial: Partial<IssueCounts> = {}): IssueCounts {
  return {
    triage: 0,
    backlog: 0,
    in_progress: 0,
    in_review: 0,
    done: 0,
    total: 0,
    ...partial,
  }
}

describe("formatIssueBreakdown", () => {
  it("lists every open status in workflow order with labels", () => {
    const rows = formatIssueBreakdown(
      counts({ triage: 1, backlog: 2, in_progress: 3, in_review: 4, done: 9, total: 19 })
    )
    expect(rows).toEqual([
      { status: "triage", label: "Triage", count: 1 },
      { status: "backlog", label: "Backlog", count: 2 },
      { status: "in_progress", label: "In progress", count: 3 },
      { status: "in_review", label: "In review", count: 4 },
    ])
  })

  it("returns zero rows rather than omitting statuses when there are no issues", () => {
    const rows = formatIssueBreakdown(counts())
    expect(rows).toHaveLength(4)
    expect(rows.every((row) => row.count === 0)).toBe(true)
  })
})

describe("countOpenIssues", () => {
  it("sums every status except done", () => {
    expect(
      countOpenIssues(
        counts({
          triage: 1,
          backlog: 2,
          in_progress: 3,
          in_review: 4,
          done: 50,
          total: 60,
        })
      )
    ).toBe(10)
  })

  it("ignores unknown statuses that only count toward total", () => {
    expect(countOpenIssues(counts({ backlog: 1, total: 5 }))).toBe(1)
  })

  it("is zero when there are no issues", () => {
    expect(countOpenIssues(counts())).toBe(0)
  })
})

describe("formatInstructions", () => {
  it("returns trimmed instructions", () => {
    expect(formatInstructions("  Be concise.\n")).toBe("Be concise.")
  })

  it.each([null, undefined, "", "   \n\t"])(
    "falls back when instructions are %j",
    (value) => {
      expect(formatInstructions(value)).toBe(NO_INSTRUCTIONS_FALLBACK)
    }
  )
})

describe("formatMemorySnippet", () => {
  it("collapses whitespace and keeps short content intact", () => {
    expect(formatMemorySnippet("  likes\n\ntea   and  cake ")).toBe("likes tea and cake")
  })

  it("keeps content exactly at the limit", () => {
    expect(formatMemorySnippet("abcde", 5)).toBe("abcde")
  })

  it("truncates long content with an ellipsis within the limit", () => {
    const snippet = formatMemorySnippet("abcdefghij", 5)
    expect(snippet).toBe("abcd…")
    expect(snippet.length).toBe(5)
  })

  it("does not leave trailing whitespace before the ellipsis", () => {
    expect(formatMemorySnippet("abc def", 5)).toBe("abc…")
  })
})

describe("formatModel", () => {
  it("returns the model id", () => {
    expect(formatModel("claude-opus-5-5")).toBe("claude-opus-5-5")
  })

  it.each([null, undefined, "  "])("falls back to the default label for %j", (value) => {
    expect(formatModel(value)).toBe("Default model")
  })
})

describe("botInfoUrl", () => {
  it("targets the bot info route", () => {
    expect(botInfoUrl("agent_123")).toBe("/api/bots/agent_123")
  })

  it("encodes unsafe characters in the agent id", () => {
    expect(botInfoUrl("a/b c")).toBe("/api/bots/a%2Fb%20c")
  })
})

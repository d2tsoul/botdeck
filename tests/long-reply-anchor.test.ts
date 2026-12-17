import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { anchoredScrollTop } from "@/components/ai-elements/conversation"

const root = path.resolve(import.meta.dirname, "..")

describe("anchoredScrollTop", () => {
  it("returns target unchanged when the reply fits under the question", () => {
    expect(
      anchoredScrollTop(240, {
        anchorTop: 400,
        replyTop: 460,
        viewportHeight: 600,
        gap: 16,
      })
    ).toBe(240)
  })

  it("caps at anchorTop - gap for a long reply when the question fits in view", () => {
    expect(
      anchoredScrollTop(2400, {
        anchorTop: 400,
        replyTop: 460,
        viewportHeight: 600,
        gap: 16,
      })
    ).toBe(384)
  })

  it("keeps the question in view at the exact viewport boundary", () => {
    // replyTop - anchorTop + gap === viewportHeight (600)
    expect(
      anchoredScrollTop(2400, {
        anchorTop: 400,
        replyTop: 984,
        viewportHeight: 600,
        gap: 16,
      })
    ).toBe(384)
  })

  it("falls back to replyTop - gap when the question is taller than the view", () => {
    expect(
      anchoredScrollTop(2400, {
        anchorTop: 400,
        replyTop: 1100,
        viewportHeight: 600,
        gap: 16,
      })
    ).toBe(1084)
  })

  it("never returns less than 0", () => {
    expect(
      anchoredScrollTop(800, {
        anchorTop: 8,
        replyTop: 60,
        viewportHeight: 600,
        gap: 24,
      })
    ).toBe(0)

    expect(
      anchoredScrollTop(800, {
        anchorTop: 0,
        replyTop: 10,
        viewportHeight: 5,
        gap: 24,
      })
    ).toBe(0)

    expect(
      anchoredScrollTop(-50, {
        anchorTop: 400,
        replyTop: 460,
        viewportHeight: 600,
        gap: 16,
      })
    ).toBe(0)
  })
})

describe("Transcript long-reply anchor wiring", () => {
  const transcriptSrc = fs.readFileSync(
    path.join(root, "components/thread/transcript.tsx"),
    "utf8"
  )

  it("passes the anchor selector prop to Conversation", () => {
    expect(transcriptSrc).toMatch(/<Conversation[\s\S]*anchorSelector=/)
    expect(transcriptSrc).toContain("anchorSelector='[data-anchor=\"latest-question\"]'")
    expect(transcriptSrc).toContain("replySelector='[data-anchor=\"latest-reply\"]'")
  })

  it("marks the latest question and reply wrappers with data-anchor", () => {
    expect(transcriptSrc).toContain("data-anchor={anchor}")
    expect(transcriptSrc).toContain('"latest-question"')
    expect(transcriptSrc).toContain('"latest-reply"')
  })

  it("does not let WorkingIndicator bypass the anchor cap via scrollIntoView", () => {
    const workingBlock = transcriptSrc.slice(
      transcriptSrc.indexOf("function WorkingIndicator("),
      transcriptSrc.indexOf("function MessageJump(")
    )
    expect(workingBlock).not.toContain("scrollIntoView")
    expect(workingBlock).toContain("calculatedTargetScrollTop")
  })
})

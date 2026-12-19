import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import {
  AgentMessage,
  BOT_STACK_CLASS,
  MESSAGE_BUBBLE_CLASS,
  messageGroupPositions,
  splitAtSteers,
  timeDividers,
  Transcript,
} from "@/components/thread/transcript"
import type { XirynMessage } from "@/lib/agent/tools"

const members = [{ id: "a", name: "Nova", role: "Helper", glyph: "n", model: null }]
const html = (element: React.ReactElement) => renderToStaticMarkup(element)

const userMsg = (
  id: string,
  text: string,
  metadata?: Record<string, unknown>
): XirynMessage =>
  ({
    id,
    role: "user",
    parts: text ? [{ type: "text", text }] : [],
    ...(metadata ? { metadata } : {}),
  }) as XirynMessage

const botMsg = (
  id: string,
  parts: XirynMessage["parts"],
  metadata?: Record<string, unknown>
): XirynMessage =>
  ({
    id,
    role: "assistant",
    parts,
    ...(metadata ? { metadata } : {}),
  }) as XirynMessage

function messageWrapperHtml(markup: string, id: string): string {
  const marker = `data-message-id="${id}"`
  const start = markup.indexOf(marker)
  expect(start, `wrapper for ${id} not found`).toBeGreaterThan(-1)
  const tagStart = markup.lastIndexOf("<div", start)
  const next = markup.indexOf('data-message-id="', start + marker.length)
  return next === -1 ? markup.slice(tagStart) : markup.slice(tagStart, next)
}

describe("messageGroupPositions", () => {
  it("returns single for one message", () => {
    const shown = [userMsg("u1", "Hello")]
    expect(messageGroupPositions(shown, timeDividers(shown))).toEqual(["single"])
  })

  it("returns first, middle, last for three user messages in a row", () => {
    const t0 = new Date("2026-12-17T10:00:00.000Z")
    const shown = [
      userMsg("u1", "One", { createdAt: t0.toISOString() }),
      userMsg("u2", "Two", { createdAt: new Date(t0.getTime() + 5_000).toISOString() }),
      userMsg("u3", "Three", {
        createdAt: new Date(t0.getTime() + 10_000).toISOString(),
      }),
    ]
    const dividers = timeDividers(shown)
    // First message has a time divider above it, which must not break the group with u2
    expect(dividers[0]).toBeInstanceOf(Date)
    expect(dividers[1]).toBeNull()
    expect(dividers[2]).toBeNull()
    expect(messageGroupPositions(shown, dividers)).toEqual(["first", "middle", "last"])
  })

  it("breaks groups on role change, time divider, thread divider, and voice marker", () => {
    const t0 = new Date("2026-12-17T10:00:00.000Z")
    // Role change
    const byRole = [
      userMsg("u1", "Hi"),
      userMsg("u2", "There"),
      botMsg("a1", [{ type: "text", text: "Hello!" }]),
      userMsg("u3", "Back"),
    ]
    expect(messageGroupPositions(byRole, timeDividers(byRole))).toEqual([
      "first",
      "last",
      "single",
      "single",
    ])

    // 10-minute time divider gap
    const byTime = [
      userMsg("u1", "Earlier", { createdAt: t0.toISOString() }),
      userMsg("u2", "Still earlier", {
        createdAt: new Date(t0.getTime() + 60_000).toISOString(),
      }),
      userMsg("u3", "After 10m", {
        createdAt: new Date(t0.getTime() + 11 * 60_000).toISOString(),
      }),
      userMsg("u4", "Right after", {
        createdAt: new Date(t0.getTime() + 11 * 60_000 + 5_000).toISOString(),
      }),
    ]
    expect(messageGroupPositions(byTime, timeDividers(byTime))).toEqual([
      "first",
      "last",
      "first",
      "last",
    ])

    // Thread divider
    const threadDivider = {
      id: "div-1",
      role: "system",
      parts: [{ type: "data-thread-divider", data: { title: "Old chat" } }],
    } as unknown as XirynMessage
    const byThread = [userMsg("u1", "Before"), threadDivider, userMsg("u2", "After")]
    expect(messageGroupPositions(byThread, timeDividers(byThread))).toEqual([
      "single",
      "single",
      "single",
    ])

    // Voice-chat marker on previous message
    const byVoice = [
      userMsg("u1", "Call me"),
      userMsg("u2", "Wrapped up", { voiceCall: { durationMs: 42_000 } }),
      userMsg("u3", "Follow up"),
    ]
    expect(messageGroupPositions(byVoice, timeDividers(byVoice))).toEqual([
      "first",
      "last",
      "single",
    ])
  })

  it("breaks groups on handback, vault, and invisible assistant messages", () => {
    const handback = userMsg("u2", "", { handback: { note: "Done" } })
    const vault = userMsg("u4", "", {
      vault: { action: "approved", summary: "$5" },
    })
    const emptyBot = botMsg("a2", [{ type: "text", text: "   " }])

    expect(
      messageGroupPositions([userMsg("u1", "A"), handback, userMsg("u3", "B")], [])
    ).toEqual(["single", "single", "single"])

    expect(
      messageGroupPositions([userMsg("u1", "A"), vault, userMsg("u3", "B")], [])
    ).toEqual(["single", "single", "single"])

    expect(
      messageGroupPositions(
        [
          botMsg("a1", [{ type: "text", text: "First" }]),
          emptyBot,
          botMsg("a3", [{ type: "text", text: "Second" }]),
        ],
        []
      )
    ).toEqual(["single", "single", "single"])
  })

  it("groups file or picture-only user messages", () => {
    const picOnly = {
      id: "u1",
      role: "user",
      parts: [{ type: "file", url: "/api/files/1.png", mediaType: "image/png" }],
    } as XirynMessage
    const shown = [picOnly, userMsg("u2", "Caption")]
    expect(messageGroupPositions(shown, [])).toEqual(["first", "last"])
  })

  it("groups consecutive assistant runs produced by splitAtSteers", () => {
    const raw: XirynMessage[] = [
      userMsg("u1", "Start"),
      botMsg("a1", [
        { type: "text", text: "Working on it." },
        {
          type: "data-side-reply",
          data: { id: "sr-1", status: "done", text: "Quick side answer." },
        } as XirynMessage["parts"][number],
        { type: "text", text: "Main reply finished." },
      ]),
    ]
    const shown = splitAtSteers(raw)
    expect(shown.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "assistant",
      "assistant",
    ])
    expect(messageGroupPositions(shown, timeDividers(shown))).toEqual([
      "single",
      "first",
      "middle",
      "last",
    ])
  })
})

describe("Transcript message grouping rendering", () => {
  it("sets data-group and joining-corner classes on grouped owner messages and keeps single bot bubble rounded-[22px]", () => {
    const messages: XirynMessage[] = [
      userMsg("u1", "Grouped one"),
      userMsg("u2", "Grouped two", { quote: "Earlier line" }),
      userMsg("u3", "Grouped three"),
      botMsg("a1", [{ type: "text", text: "Got all three." }]),
    ]
    const out = html(
      React.createElement(Transcript, {
        messages,
        members,
        status: "ready",
        isSquad: false,
        empty: null,
      })
    )

    const w1 = messageWrapperHtml(out, "u1")
    const w2 = messageWrapperHtml(out, "u2")
    const w3 = messageWrapperHtml(out, "u3")
    const wa = messageWrapperHtml(out, "a1")

    expect(w1).toContain('data-group="first"')
    expect(w2).toContain('data-group="middle"')
    expect(w3).toContain('data-group="last"')
    expect(wa).toContain('data-group="single"')

    // Tight vertical spacing inside group, normal spacing on first and single
    expect(w1).not.toContain("-mt-4")
    expect(w2).toContain("-mt-4")
    expect(w3).toContain("-mt-4")
    expect(wa).not.toContain("-mt-4")

    // Joining-corner classes on owner bubbles
    expect(w1).toContain("group-[.is-user]:rounded-br-[6px]")
    expect(w1).not.toContain("group-[.is-user]:rounded-tr-[6px]")
    expect(w2).toContain("group-[.is-user]:rounded-tr-[6px]")
    expect(w2).toContain("group-[.is-user]:rounded-br-[6px]")
    expect(w3).toContain("group-[.is-user]:rounded-tr-[6px]")
    expect(w3).not.toContain("group-[.is-user]:rounded-br-[6px]")

    // Quote stays inside its own bubble
    expect(w2).toContain('data-testid="user-message-quote"')
    expect(w2).toContain("Earlier line")

    // Single bot bubble has no joining-corner classes and keeps rounded-[22px]
    expect(wa).toContain("rounded-[22px]")
    expect(wa).not.toContain("rounded-tl-[6px]")
    expect(wa).not.toContain("rounded-bl-[6px]")
    expect(MESSAGE_BUBBLE_CLASS).toBe(
      "rounded-[22px] px-4 py-2.5 text-[length:var(--message-text)]"
    )
    expect(BOT_STACK_CLASS).toContain("gap-1")
  })

  it("renders message-react on each grouped owner message and keeps reaction chips inside its own wrapper", () => {
    const messages: XirynMessage[] = [
      userMsg("u1", "First", { reactions: ["👍"] }),
      userMsg("u2", "Second"),
      userMsg("u3", "Third", { reactions: ["❤️"] }),
    ]
    const out = html(
      React.createElement(Transcript, {
        messages,
        members,
        status: "ready",
        isSquad: false,
        empty: null,
      })
    )

    const w1 = messageWrapperHtml(out, "u1")
    const w2 = messageWrapperHtml(out, "u2")
    const w3 = messageWrapperHtml(out, "u3")

    for (const w of [w1, w2, w3]) {
      expect(w).toContain('data-testid="message-react"')
    }
    expect(w1).toContain('data-testid="message-reaction"')
    expect(w1).toContain("👍")
    expect(w2).not.toContain('data-testid="message-reaction"')
    expect(w3).toContain('data-testid="message-reaction"')
    expect(w3).toContain("❤️")
  })

  it("applies left-side joining corners between bubbles in a bot stack", () => {
    const out = html(
      React.createElement(AgentMessage, {
        message: botMsg("a1", [
          {
            type: "text",
            text: "Intro\n\n```ts\nconst x = 1\n```\n\nOutro",
          },
        ]),
        members,
        streaming: false,
      })
    )
    const bubbles = [...out.matchAll(/<div[^>]*data-testid="bot-bubble"[^>]*>/g)].map(
      (m) => m[0]
    )
    expect(bubbles).toHaveLength(3)
    expect(bubbles[0]).toContain("rounded-bl-[6px]")
    expect(bubbles[0]).not.toContain("rounded-tl-[6px]")
    expect(bubbles[1]).toContain("rounded-tl-[6px]")
    expect(bubbles[1]).toContain("rounded-bl-[6px]")
    expect(bubbles[2]).toContain("rounded-tl-[6px]")
    expect(bubbles[2]).not.toContain("rounded-bl-[6px]")
  })

  it("renders grouped assistant runs from splitAtSteers with tight spacing, joining corners, and compact reactions", () => {
    const messages: XirynMessage[] = [
      userMsg("u1", "Start"),
      botMsg("a1", [
        { type: "text", text: "Working on it." },
        {
          type: "data-side-reply",
          data: { id: "sr-1", status: "done", text: "Quick side answer." },
        } as XirynMessage["parts"][number],
        { type: "text", text: "Main reply finished." },
      ]),
    ]
    const shown = splitAtSteers(messages)
    const assistantIds = shown.filter((m) => m.role === "assistant").map((m) => m.id)
    expect(assistantIds).toHaveLength(3)

    const out = html(
      React.createElement(Transcript, {
        messages,
        members,
        status: "ready",
        isSquad: false,
        empty: null,
      })
    )

    const wu = messageWrapperHtml(out, "u1")
    const wa1 = messageWrapperHtml(out, assistantIds[0])
    const wa2 = messageWrapperHtml(out, assistantIds[1])
    const wa3 = messageWrapperHtml(out, assistantIds[2])

    expect(wu).toContain('data-group="single"')
    expect(wa1).toContain('data-group="first"')
    expect(wa2).toContain('data-group="middle"')
    expect(wa3).toContain('data-group="last"')

    // Tight vertical spacing inside assistant group
    expect(wa1).not.toContain("-mt-4")
    expect(wa2).toContain("-mt-4")
    expect(wa3).toContain("-mt-4")

    // Left-side joining-corner classes across grouped assistant messages
    expect(wa1).toContain("rounded-bl-[6px]")
    expect(wa1).not.toContain("rounded-tl-[6px]")
    expect(wa2).toContain("rounded-tl-[6px]")
    expect(wa2).toContain("rounded-bl-[6px]")
    expect(wa3).toContain("rounded-tl-[6px]")
    expect(wa3).not.toContain("rounded-bl-[6px]")

    // Compact action bar sits beside the bubble stack without overlaying cards or reserving a row below
    for (const w of [wa1, wa2, wa3]) {
      expect(w).toContain('data-testid="message-copy"')
      expect(w).toContain('data-testid="message-react"')
      expect(w).toContain("flex w-full items-end gap-1")
      expect(w).toContain("pointer-events-none")
      expect(w).toContain("group-hover/message:pointer-events-auto")
      expect(w).toContain("focus-within:pointer-events-auto")
      expect(w).not.toContain("absolute right-0 bottom-0")
      expect(w).not.toContain("-mt-2 items-start")
    }
  })

  it("places compact assistant actions beside full-width card bubbles instead of overlaying them", () => {
    const messages: XirynMessage[] = [
      botMsg("a1", [{ type: "text", text: "Code:\n\n```ts\nconst x = 1\n```" }]),
      botMsg("a2", [{ type: "text", text: "Follow-up." }]),
    ]
    const out = html(
      React.createElement(Transcript, {
        messages,
        members,
        status: "ready",
        isSquad: false,
        empty: null,
      })
    )

    const wa1 = messageWrapperHtml(out, "a1")
    expect(wa1).toContain('data-group="first"')
    expect(wa1).toContain('data-ghost-card="code"')
    expect(wa1).toContain("flex w-full items-end gap-1")
    expect(wa1).toContain("shrink-0")
    expect(wa1).not.toContain("absolute right-0 bottom-0")
  })

  it("keeps reaction chips inside the owning grouped assistant wrapper", () => {
    const messages: XirynMessage[] = [
      botMsg("a1", [{ type: "text", text: "First reply." }], { reactions: ["🔥"] }),
      botMsg("a2", [{ type: "text", text: "Second reply." }]),
    ]
    const out = html(
      React.createElement(Transcript, {
        messages,
        members,
        status: "ready",
        isSquad: false,
        empty: null,
      })
    )

    const wa1 = messageWrapperHtml(out, "a1")
    const wa2 = messageWrapperHtml(out, "a2")

    expect(wa1).toContain('data-group="first"')
    expect(wa2).toContain('data-group="last"')
    expect(wa1).toContain('data-testid="message-reaction"')
    expect(wa1).toContain("🔥")
    expect(wa2).not.toContain('data-testid="message-reaction"')
  })

  it("groups a pending owner message with preceding saved owner messages and keeps latest-question on shown", () => {
    const messages: XirynMessage[] = [userMsg("u1", "First"), userMsg("u2", "Second")]
    const pending: XirynMessage[] = [userMsg("p1", "Pending third")]
    const out = html(
      React.createElement(Transcript, {
        messages,
        pending,
        members,
        status: "streaming",
        isSquad: false,
        empty: null,
        footer: React.createElement("div", { "data-testid": "custom-footer" }, "Footer"),
      })
    )

    const w1 = messageWrapperHtml(out, "u1")
    const w2 = messageWrapperHtml(out, "u2")
    const wp1 = messageWrapperHtml(out, "p1")

    expect(w1).toContain('data-group="first"')
    expect(w1).not.toContain("-mt-4")
    expect(w2).toContain('data-group="middle"')
    expect(w2).toContain("-mt-4")
    expect(w2).toContain('data-anchor="latest-question"')
    expect(wp1).toContain('data-group="last"')
    expect(wp1).toContain("-mt-4")
    expect(wp1).not.toContain('data-anchor="latest-question"')
    expect(out.indexOf('data-message-id="p1"')).toBeLessThan(
      out.indexOf('data-testid="custom-footer"')
    )
  })

  it("does not group a pending owner message with a preceding visible bot reply", () => {
    const messages: XirynMessage[] = [
      userMsg("u1", "Question"),
      botMsg("a1", [{ type: "text", text: "Answer." }]),
    ]
    const pending: XirynMessage[] = [userMsg("p1", "Follow-up")]
    const out = html(
      React.createElement(Transcript, {
        messages,
        pending,
        members,
        status: "streaming",
        isSquad: false,
        empty: null,
      })
    )

    const wp1 = messageWrapperHtml(out, "p1")
    expect(wp1).toContain('data-group="single"')
    expect(wp1).not.toContain("-mt-4")
  })

  it("groups two pending owner messages after a bot reply as first and last", () => {
    const messages: XirynMessage[] = [
      userMsg("u1", "Question"),
      botMsg("a1", [{ type: "text", text: "Answer." }]),
    ]
    const pending: XirynMessage[] = [
      userMsg("p1", "Follow-up one"),
      userMsg("p2", "Follow-up two"),
    ]
    const out = html(
      React.createElement(Transcript, {
        messages,
        pending,
        members,
        status: "streaming",
        isSquad: false,
        empty: null,
      })
    )

    const wp1 = messageWrapperHtml(out, "p1")
    const wp2 = messageWrapperHtml(out, "p2")
    expect(wp1).toContain('data-group="first"')
    expect(wp1).not.toContain("-mt-4")
    expect(wp2).toContain('data-group="last"')
    expect(wp2).toContain("-mt-4")
  })

  it("groups pending owner messages with the preceding owner message across an empty streaming assistant placeholder", () => {
    const messages: XirynMessage[] = [
      userMsg("u1", "First"),
      botMsg("a1", [{ type: "step-start" } as XirynMessage["parts"][number]]),
    ]
    const pending: XirynMessage[] = [userMsg("p1", "Second"), userMsg("p2", "Third")]
    const out = html(
      React.createElement(Transcript, {
        messages,
        pending,
        members,
        status: "streaming",
        isSquad: false,
        empty: null,
      })
    )

    const w1 = messageWrapperHtml(out, "u1")
    const wp1 = messageWrapperHtml(out, "p1")
    const wp2 = messageWrapperHtml(out, "p2")

    expect(out).not.toContain('data-message-id="a1"')
    expect(w1).toContain('data-group="first"')
    expect(w1).not.toContain("-mt-4")
    expect(wp1).toContain('data-group="middle"')
    expect(wp1).toContain("-mt-4")
    expect(wp2).toContain('data-group="last"')
    expect(wp2).toContain("-mt-4")
  })
})

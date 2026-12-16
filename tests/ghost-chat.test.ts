import fs from "node:fs"
import path from "node:path"

import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { CREATE_MENU_ACTIONS, CreateMenu } from "@/components/ghost/create-menu"
import {
  clampProgress,
  FORMING_TICKER,
  formingTicker,
  IMAGE_CARD_SIZE,
  ImageCard,
  imageCardLabel,
  imageCardState,
} from "@/components/ghost/image-card"
import {
  SLINGSHOT_PULL_THRESHOLD,
  SlingshotSend,
  slingshotShouldFire,
} from "@/components/ghost/slingshot-send"
import { TodoList, todoSummary, type TodoStep } from "@/components/ghost/todo-list"
import type { XirynMessage } from "@/lib/agent/tools"
import {
  COMPOSER_HINT,
  ComposerSendControls,
  startVoiceCall,
  VOICE_CALL_EVENT,
  type VoiceCallDetail,
} from "@/components/thread/composer"
import {
  AgentMessage,
  BOT_CARD_BUBBLE_CLASS,
  BOT_MESSAGE_BUBBLE_CLASS,
  BUBBLE_BG_CLASS,
  ChatFileCard,
  fileCardDetail,
  formatChatTimestamp,
  hasVisibleContent,
  MESSAGE_BUBBLE_CLASS,
  formatVoiceDuration,
  humanizeToolName,
  messageCreatedAt,
  shouldShowTimeDivider,
  TimeDivider,
  timeDividers,
  todoStepsFromTools,
  splitAtSteers,
  splitMarkdownBlocks,
  replyText,
  stripLocalImageMarkdown,
  Transcript,
  USER_BUBBLE_CLASS,
  UserMessage,
  VoiceChatMarker,
  voiceCallDuration,
  workingIndicatorProps,
} from "@/components/thread/transcript"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")
const html = (element: React.ReactElement) => renderToStaticMarkup(element)

const STEPS: TodoStep[] = [
  { id: "1", label: "Look up the price", state: "done" },
  { id: "2", label: "Get the history", state: "done" },
  { id: "3", label: "Draw the chart", state: "doing" },
  { id: "4", label: "Explain the move", state: "todo" },
]

describe("TodoList", () => {
  it("summarises progress as 'X of Y done'", () => {
    expect(todoSummary(STEPS)).toBe("2 of 4 done")
    expect(todoSummary([])).toBe("0 of 0 done")
  })

  it("renders a read-only To-do card with a data-state per row", () => {
    const out = html(React.createElement(TodoList, { steps: STEPS }))
    expect(out).toContain("To-do")
    expect(out).toContain("2 of 4 done")
    expect(out).toContain("w-[360px] max-w-full")
    // The bot bubble around it gives the shape and colour
    expect(out).not.toContain("rounded-[20px]")
    expect(out).not.toContain("bg-[#1A1A1D]")
    expect(out.match(/data-state="done"/g)).toHaveLength(2)
    expect(out.match(/data-state="doing"/g)).toHaveLength(1)
    expect(out.match(/data-state="todo"/g)).toHaveLength(1)
    expect(out).toContain("line-through")
    expect(out).toContain("text-[#8F8F91]")
    expect(out).toContain("border-[#3D3D3F]")
    expect(out).not.toContain("<button")
    expect(out).not.toContain('type="checkbox"')
  })

  it("renders nothing for an empty plan", () => {
    expect(html(React.createElement(TodoList, { steps: [] }))).toBe("")
  })
})

describe("todoStepsFromTools", () => {
  const part = (id: string, name: string, state: string) =>
    ({ type: `tool-${name}`, toolCallId: id, state }) as never

  it("marks finished calls done and at most one unfinished call doing while live", () => {
    const steps = todoStepsFromTools(
      [
        part("a", "web_search", "output-available"),
        part("b", "browser_open", "output-error"),
        part("c", "generate_image", "input-available"),
        part("d", "memory_write", "input-streaming"),
      ],
      true
    )
    expect(steps.map((s) => s.state)).toEqual(["done", "done", "doing", "todo"])
    expect(steps[0].label).toBe("Web search")
    expect(steps[2].id).toBe("c")
  })

  it("never shows doing once the turn is no longer streaming", () => {
    const steps = todoStepsFromTools([part("a", "x", "input-available")], false)
    expect(steps[0].state).toBe("todo")
  })

  it("humanizes tool names", () => {
    expect(humanizeToolName("generate_image")).toBe("Generate image")
    expect(humanizeToolName("")).toBe("Step")
  })
})

describe("ImageCard", () => {
  it("derives forming vs done from progress", () => {
    expect(imageCardState(42)).toBe("forming")
    expect(imageCardState(100)).toBe("done")
    expect(imageCardState(null)).toBe("done")
    expect(clampProgress(140)).toBe(100)
    expect(clampProgress(-5)).toBe(0)
    expect(clampProgress(Number.NaN)).toBeNull()
    expect(imageCardLabel("A flower", 86)).toBe("Generating the picture, 86% done")
    expect(imageCardLabel("A flower", null)).toBe("A flower")
  })

  it("renders the forming state with a % scrim pill over a soft picture", () => {
    const out = html(
      React.createElement(ImageCard, {
        src: "/api/media/generated/abc.png",
        progress: 86,
      })
    )
    expect(out).toContain('data-state="forming"')
    expect(out).toContain("86%")
    expect(out).toContain("bg-[var(--scrim)]")
    expect(out).toContain("blur(10px)")
    expect(out).toContain(`width:${IMAGE_CARD_SIZE.width}px`)
    expect(out).toContain(`height:${IMAGE_CARD_SIZE.height}px`)
    expect(out).toContain("rounded-[20px]")
  })

  it("renders the finished picture edge to edge with nothing over it", () => {
    const out = html(
      React.createElement(ImageCard, { src: "/api/media/generated/abc.png", alt: "Cat" })
    )
    expect(out).not.toContain("data-state")
    expect(out).not.toContain("%</span>")
    expect(out).toContain('src="/api/media/generated/abc.png"')
    expect(out).toContain("object-cover")
    expect(out).toContain('aria-label="Cat"')
  })
})

describe("ImageCard live forming", () => {
  it("eases the built-in ticker from 8% to 92% over ~18s", () => {
    expect(formingTicker(0)).toBe(FORMING_TICKER.from)
    expect(formingTicker(-100)).toBe(8)
    const mid = formingTicker(9_000)
    expect(mid).toBeGreaterThan(50)
    expect(mid).toBeLessThan(92)
    expect(formingTicker(4_000)).toBeLessThan(mid)
    expect(formingTicker(FORMING_TICKER.durationMs)).toBe(FORMING_TICKER.to)
    expect(formingTicker(60_000)).toBe(92)
    expect(FORMING_TICKER.holdMs).toBe(350)
  })

  it("renders a forming card with a paper backdrop and the starting %", () => {
    const out = html(React.createElement(ImageCard, { forming: true }))
    expect(out).toContain('data-state="forming"')
    expect(out).toContain("8%")
    expect(out).toContain("data-forming-backdrop")
    expect(out).toContain("bg-[#E6E6E8]")
    expect(out).toContain('aria-label="Generating the picture, 8% done"')
  })

  it("prefers an explicit percentage over the ticker", () => {
    const out = html(React.createElement(ImageCard, { forming: true, progress: 40 }))
    expect(out).toContain("40%")
  })

  it("renders the finished picture crisp once forming ends", () => {
    const out = html(
      React.createElement(ImageCard, {
        forming: false,
        src: "/api/media/generated/b.jpg",
      })
    )
    expect(out).not.toContain("data-state")
    expect(out).toContain("blur(0px)")
  })

  function agentHtml(parts: object[], streaming: boolean) {
    return html(
      React.createElement(AgentMessage, {
        message: { id: "m", role: "assistant", parts } as never,
        members: [{ id: "a", name: "Gemini", role: "bot", glyph: "g", model: null }],
        streaming,
      })
    )
  }

  it("shows the forming card while streaming, then lands the picture once", () => {
    const forming = {
      type: "data-image-forming",
      id: "f",
      data: { id: "f", status: "forming" },
    }
    expect(agentHtml([forming], true)).toContain('data-state="forming"')
    expect(agentHtml([forming], false)).not.toContain("data-state")

    const url = "/api/media/generated/b.jpg"
    const done = { ...forming, data: { id: "f", status: "done", url } }
    const out = agentHtml([done, { type: "file", mediaType: "image/jpeg", url }], false)
    expect(out.split(`src="${url}"`)).toHaveLength(2)
  })

  it("strips legacy local image markdown from stored replies", () => {
    const reply =
      "Here is your banana:\n\n![Banana](/Users/me/x/banana.jpg)\n\nSaved at [banana.jpg](file:///Users/me/x/banana.jpg)."
    expect(stripLocalImageMarkdown(reply)).toBe("Here is your banana:")
    const safe = "![cat](/api/media/generated/c.png) ![dog](https://x.dev/d.png)"
    expect(stripLocalImageMarkdown(safe)).toBe(safe)
    const out = agentHtml([{ type: "text", text: reply }], false)
    expect(out).not.toContain("/Users/me")
    expect(out).not.toContain("banana.jpg")
    expect(out).toContain("Here is your banana:")
  })

  it("strips 'Saved at' filenames and standalone filename lines from history", () => {
    const name = "ripe_yellow_banana_1797028604319.jpg"
    expect(stripLocalImageMarkdown(`Here is your banana! Saved at ${name}.`)).toBe(
      "Here is your banana!"
    )
    expect(stripLocalImageMarkdown(`Here is your banana!\n\n${name}\n\nEnjoy.`)).toBe(
      "Here is your banana!\n\nEnjoy."
    )
    expect(stripLocalImageMarkdown("Saved at .")).toBe("")
    expect(stripLocalImageMarkdown("See [notes](file:///Users/me/notes.md).")).toBe(
      "See notes."
    )
    const prose = "Saved to your desktop. Let me know if you want a different style."
    expect(stripLocalImageMarkdown(prose)).toBe(prose)
  })

  it("renders no model, token, cost or duration footer under a reply", () => {
    const out = html(
      React.createElement(AgentMessage, {
        message: {
          id: "m",
          role: "assistant",
          parts: [{ type: "text", text: "Hi there." }],
          metadata: {
            agentId: "a",
            model: "harness:agy/gemini-4-neon-medium",
            cost: 0,
            durationMs: 30_000,
            usage: { input: 1200, output: 340 },
          },
        } as never,
        members: [{ id: "a", name: "Gemini", role: "bot", glyph: "g", model: null }],
        streaming: false,
      })
    )
    expect(out).toContain("Hi there.")
    expect(out).not.toContain("harness:agy")
    expect(out).not.toContain("$0")
    expect(out).not.toContain("free · local")
    expect(out).not.toContain("30.0s")
    expect(out).not.toMatch(/ in · .* out/)
  })

  it("tells bots to skip pre-image narration and 'Saved at' filenames", async () => {
    const { ghostFormattingPrompt } = await import("@/lib/agent/instructions")
    const prompt = ghostFormattingPrompt()
    expect(prompt).toMatch(/image tool immediately with no pre-tool narration/)
    expect(prompt).toContain("I'll share it as soon as it's ready")
    expect(prompt).toContain('"Saved at ..."')
  })
})

describe("CreateMenu", () => {
  it("lists the four create actions in order", () => {
    expect(CREATE_MENU_ACTIONS.map((a) => a.label)).toEqual([
      "Attach file",
      "Generate picture",
      "New issue",
      "Spawn worker",
    ])
  })

  it("renders a closed 38px #272729 Create pill", () => {
    const out = html(React.createElement(CreateMenu, { onSelect: () => {} }))
    expect(out).toContain('aria-haspopup="menu"')
    expect(out).toContain('aria-expanded="false"')
    expect(out).toContain("h-[38px]")
    expect(out).toContain("bg-[#272729]")
    expect(out).toContain("rounded-full")
    expect(out).toContain("Create")
    expect(out).not.toContain('role="menu"')
  })
})

describe("SlingshotSend", () => {
  it("fires only when pulled back far enough", () => {
    expect(slingshotShouldFire(0, SLINGSHOT_PULL_THRESHOLD)).toBe(true)
    expect(slingshotShouldFire(-SLINGSHOT_PULL_THRESHOLD, 0)).toBe(true)
    expect(slingshotShouldFire(-7, 7)).toBe(true)
    expect(slingshotShouldFire(0, 5)).toBe(false)
    expect(slingshotShouldFire(30, -30)).toBe(false)
  })

  it("renders a 40px #303034 socket with a 30px #F2F2F3 ball and #0E0E10 arrow", () => {
    const out = html(React.createElement(SlingshotSend, { onSend: () => {} }))
    expect(out).toContain('aria-label="Send"')
    expect(out).toContain("size-10")
    expect(out).toContain("bg-[#303034]")
    expect(out).toContain("size-[30px]")
    expect(out).toContain("bg-[#F2F2F3]")
    expect(out).toContain('stroke="#0E0E10"')
  })

  it("turns into a stop button while the bot is busy", () => {
    const out = html(React.createElement(SlingshotSend, { onSend: () => {}, busy: true }))
    expect(out).toContain('aria-label="Stop the agent"')
  })
})

describe("Composer", () => {
  it("dispatches ghost:start-voice-call with the agent and thread", () => {
    const target = new EventTarget()
    const listener = vi.fn()
    target.addEventListener(VOICE_CALL_EVENT, listener)
    startVoiceCall({ agentId: "agt_1", threadId: "thr_1" }, target)
    expect(VOICE_CALL_EVENT).toBe("ghost:start-voice-call")
    expect(listener).toHaveBeenCalledTimes(1)
    const event = listener.mock.calls[0][0] as CustomEvent<VoiceCallDetail>
    expect(event.detail).toEqual({ agentId: "agt_1", threadId: "thr_1" })
  })

  it("wires Create, voice wave, Dictate and Slingshot in order with the hint line", () => {
    const src = read("components/thread/composer.tsx")
    expect(COMPOSER_HINT).toBe("Return to send · Shift + Return for a new line")
    const order = [
      "<CreateMenu",
      'aria-label="Start voice call"',
      '"Dictate"',
      "<SlingshotSend",
    ].map((needle) => src.indexOf(needle))
    expect(order.every((i) => i > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(src).toContain("startVoiceCall({ agentId, threadId })")
    expect(src).toContain(
      "mx-auto flex w-full max-w-[920px] flex-col items-center gap-2 px-6 pb-4"
    )
    expect(src).not.toContain("max-w-[680px]")
    expect(src).toContain("rounded-[24px] bg-[#1A1A1D]")
  })

  const sendControls = (props: { busy: boolean; disabled?: boolean }) =>
    html(
      React.createElement(ComposerSendControls, {
        ...props,
        onSend: () => {},
        onStop: () => {},
      })
    )

  it("shows only Stop while busy, and nothing named steer", () => {
    const out = sendControls({ busy: true })
    expect(out).toContain('aria-label="Stop the agent"')
    expect(out).not.toContain('aria-label="Send"')
    expect(out.match(/<button/g)).toHaveLength(1)
    expect(out).toMatch(/data-testid="composer-send".*data-testid="composer-stop"/s)
    expect(out).not.toMatch(/(aria-label|title)="[^"]*steer/i)
  })

  it("shows only Send when the bot is idle", () => {
    const out = sendControls({ busy: false })
    expect(out).toContain('aria-label="Send"')
    expect(out).not.toContain("Stop the agent")
  })

  it("never disables Stop, even when the composer is disabled", () => {
    const out = sendControls({ busy: true, disabled: true })
    expect(out).toContain('aria-label="Stop the agent"')
    expect(out).not.toMatch(/<button[^>]*aria-label="Stop the agent"[^>]*disabled=""/)
    expect(out).not.toContain('aria-label="Send"')
  })

  it("disables Send when idle and the composer is disabled", () => {
    const out = sendControls({ busy: false, disabled: true })
    expect(out).toMatch(/<button[^>]*aria-label="Send"[^>]*disabled=""/)
    expect(out).not.toContain("composer-stop")
  })

  it("keeps Send and Stop in one fixed 40px slot that swaps with a short crossfade", () => {
    const src = read("components/thread/composer.tsx")
    const controls = src.slice(src.indexOf("export function ComposerSendControls"))
    expect(controls).toMatch(
      /data-testid="composer-send" className="[^"]*size-10 shrink-0/
    )
    expect(controls).toContain("<AnimatePresence")
    expect(controls).toContain("useReducedMotion()")
    expect(controls).toMatch(/duration: reduce \? 0 : 0\.15/)
    expect(controls).not.toContain("Stop sits next to it")
  })

  it("keeps the normal placeholder and hint while busy, sending mid-answer to onSteer", () => {
    const src = read("components/thread/composer.tsx")
    expect(src).toContain("placeholder={placeholder}")
    expect(src).not.toMatch(/STEER_HINT|STEER_PLACEHOLDER|steerReady/)
    // Text or pictures, busy or not; the box clears before the message goes
    expect(src).toContain("const canSend = !!text.trim() || pictures.length > 0")
    const busyBranch = src.slice(src.indexOf("    if (busy) {"))
    expect(busyBranch.indexOf('setText("")')).toBeLessThan(
      busyBranch.indexOf("onSteer?.(")
    )
    expect(busyBranch.indexOf("setPictures([])")).toBeLessThan(
      busyBranch.indexOf("onSteer?.(")
    )
  })

  it("has no user-visible steer wording in the chat components", () => {
    for (const file of [
      "components/thread/composer.tsx",
      "components/thread/transcript.tsx",
      "components/thread/thread-view.tsx",
    ]) {
      const src = read(file)
      expect(src).not.toMatch(/(aria-label|title|placeholder|alt)=["{`][^"}`]*steer/i)
      expect(src).not.toMatch(/SteerNote|You steered|Couldn't steer|not read yet/)
    }
  })

  it("names the bot in the placeholder", () => {
    expect(read("components/thread/thread-view.tsx")).toContain(
      "`Message ${props.owner.name}`"
    )
  })
})

describe("Ghost chat transcript", () => {
  it("formats the voice chat marker as MM:SS", () => {
    expect(formatVoiceDuration(134_000)).toBe("02:14")
    expect(formatVoiceDuration(0)).toBe("00:00")
    expect(
      voiceCallDuration({ metadata: { voiceCall: { durationMs: 5000 } } } as never)
    ).toBe(5000)
    expect(voiceCallDuration({ metadata: {} })).toBeNull()
    const out = html(React.createElement(VoiceChatMarker, { durationMs: 134_000 }))
    expect(out).toContain("Voice chat · 02:14")
    expect(out).toContain("justify-center")
    expect(out).toContain("py-1")
    expect(out).not.toContain("justify-end")
  })

  it("keeps the 920px column, rich cards and the thinking sticker", () => {
    const src = read("components/thread/transcript.tsx")
    expect(src).toContain("mx-auto flex w-full max-w-[920px] flex-col gap-5 px-6 py-8")
    expect(src).not.toContain("max-w-[680px]")
    expect(src).toContain("<TodoList")
    expect(src).toContain("<ImageCard")
    expect(src).toContain("<PriceCard")
    expect(src).toContain("<BotThinkingSticker")
  })

  it("renders bot text in a dark left bubble", () => {
    const message = {
      id: "m1",
      role: "assistant",
      parts: [{ type: "text", text: "Here is the report" }],
    } as never
    const out = html(
      React.createElement(AgentMessage, {
        message,
        members: [{ id: "a", name: "Grok", role: "bot", glyph: "g", model: null }],
        streaming: false,
      })
    )
    expect(BOT_MESSAGE_BUBBLE_CLASS).toBe(
      `w-fit max-w-[70%] min-w-0 self-start ${MESSAGE_BUBBLE_CLASS} ${BUBBLE_BG_CLASS}`
    )
    expect(BUBBLE_BG_CLASS).toBe("bg-[var(--fill-strong)]")
    expect(out).toContain("text-[#F2F2F3]")
    expect(BOT_MESSAGE_BUBBLE_CLASS).not.toMatch(/\bborder\b|border-white\//)
    expect(out).toContain(BOT_MESSAGE_BUBBLE_CLASS)
    expect(out).toContain("items-start")
    expect(out).toContain("Here is the report")
  })

  it("renders user text in a lighter right bubble", () => {
    const message = {
      id: "m2",
      role: "user",
      parts: [{ type: "text", text: "Condense it" }],
    } as never
    const out = html(React.createElement(UserMessage, { message }))
    expect(USER_BUBBLE_CLASS).toContain("max-w-[70%]")
    expect(USER_BUBBLE_CLASS).not.toContain("max-w-[78%]")
    expect(USER_BUBBLE_CLASS).toContain("rounded-[22px]")
    expect(USER_BUBBLE_CLASS).toContain("bg-[#303034]")
    expect(USER_BUBBLE_CLASS).toContain("text-[length:var(--message-text)]")
    expect(USER_BUBBLE_CLASS).toContain("leading-[var(--message-leading)]")
    expect(USER_BUBBLE_CLASS).not.toContain("leading-[1.5]")
    expect(USER_BUBBLE_CLASS).not.toMatch(/\bborder\b|border-white\//)
    expect(out).toContain("justify-end")
    expect(out).toContain(USER_BUBBLE_CLASS)
    expect(out).toContain("Condense it")
  })

  it("renders non-image files as file cards, never inside a text bubble", () => {
    const message = {
      id: "m3",
      role: "assistant",
      parts: [
        { type: "text", text: "Done" },
        {
          type: "file",
          mediaType: "text/markdown",
          filename: "report_condensed.md",
          url: "/api/media/report_condensed.md",
        },
        { type: "file", mediaType: "image/png", url: "/api/media/cat.png" },
      ],
    } as never
    const out = html(
      React.createElement(AgentMessage, {
        message,
        members: [{ id: "a", name: "Grok", role: "bot", glyph: "g", model: null }],
        streaming: false,
      })
    )
    expect(out).toContain("report_condensed.md")
    expect(out).toContain('href="/api/media/report_condensed.md"')
    expect(out).toContain('src="/api/media/cat.png"')
    // The file card is an item in the stack, not inside any bubble
    const bubbles = bubblesOf(out)
    expect(bubbles.map((b) => b.kind)).toEqual(["text", "picture"])
    expect(bubbles.some((b) => b.html.includes("report_condensed.md"))).toBe(false)
    expect(bubbles[1].html).toContain('src="/api/media/cat.png"')
  })

  it("keeps every message cloud and file card borderless at the message text size", () => {
    const src = read("components/thread/transcript.tsx")
    expect(src).not.toContain("border-white/")
    expect(src).not.toContain("text-[15px]")
    expect(src).toMatch(/rounded-\[20px\] bg-\[#1A1A1D\] px-4 py-3\.5/)
    const css = read("app/globals.css")
    expect(css).toContain("--message-text: 17px;")
    expect(css).toContain("--message-leading: 1.55;")
    expect(css).toContain(
      "@apply text-[length:var(--message-text)] leading-[var(--message-leading)] text-[#F2F2F3];"
    )
    const composer = read("components/thread/composer.tsx")
    expect(composer).toContain(
      "text-[length:var(--message-text)] leading-[var(--message-leading)]"
    )
    expect(composer).not.toContain("text-[15px]")
    expect(composer).not.toContain("leading-relaxed")
    const todoHtml = html(
      React.createElement(TodoList, {
        steps: [{ id: "1", label: "Check prices", state: "todo" }],
      })
    )
    expect(todoHtml).toContain(
      "text-[length:var(--message-text)] leading-[var(--message-leading)]"
    )
    expect(todoHtml).not.toContain("text-[14px]")
  })
})

// Each bot bubble in rendered markup, in order, with its full outer HTML
const bubblesOf = (out: string) => {
  const found: { kind: string; html: string }[] = []
  const open = /<div data-testid="bot-bubble" data-bubble="(\w+)"[^>]*>/g
  let match: RegExpExecArray | null
  while ((match = open.exec(out)) !== null) {
    const tag = /<(\/?)div\b[^>]*>/g
    tag.lastIndex = open.lastIndex
    let depth = 1
    let next: RegExpExecArray | null
    while (depth > 0 && (next = tag.exec(out)) !== null) depth += next[1] ? -1 : 1
    found.push({ kind: match[1], html: out.slice(match.index, tag.lastIndex) })
  }
  return found
}

describe("ChatFileCard", () => {
  it("renders a compact dark card linking to the file", () => {
    const out = html(
      React.createElement(ChatFileCard, {
        url: "/files/report_condensed.md",
        filename: "report_condensed.md",
        size: 29_000,
      })
    )
    expect(out).toContain('href="/files/report_condensed.md"')
    expect(out).toContain('target="_blank"')
    expect(out).toContain('rel="noreferrer"')
    expect(out).toContain("min-w-[260px]")
    expect(out).toContain("max-w-[340px]")
    expect(out).toContain("rounded-[20px]")
    expect(out).toContain("bg-[#1A1A1D]")
    expect(out).toContain("size-10")
    expect(out).toContain("rounded-[10px]")
    expect(out).toContain("bg-[#272729]")
    expect(out).toContain("report_condensed.md")
    expect(out).toContain("29kB")
  })

  it("describes the file by size, or by type when the size is unknown", () => {
    expect(fileCardDetail({ size: 29_000 })).toBe("29kB")
    expect(fileCardDetail({ size: 1_200_000 })).toBe("1.2MB")
    expect(fileCardDetail({ size: 512 })).toBe("512B")
    expect(fileCardDetail({ filename: "data.csv" })).toBe("CSV")
    expect(fileCardDetail({ mediaType: "application/pdf" })).toBe("PDF")
    expect(fileCardDetail({})).toBe("File")
  })
})

describe("Time dividers", () => {
  const now = new Date(2026, 11, 11, 18, 0)

  it("formats Today, Yesterday and older dates", () => {
    expect(formatChatTimestamp(new Date(2026, 11, 11, 16, 39), now)).toBe("Today 4:39 PM")
    expect(formatChatTimestamp(new Date(2026, 11, 10, 14, 15), now)).toBe(
      "Yesterday 2:15 PM"
    )
    expect(formatChatTimestamp(new Date(2026, 11, 11, 0, 5), now)).toBe("Today 12:05 AM")
    expect(formatChatTimestamp(new Date(2025, 11, 11, 16, 39), now)).toBe(
      "Dec 11, 4:39 PM"
    )
    expect(
      formatChatTimestamp(new Date(2026, 0, 1, 12, 0), new Date(2026, 0, 2, 9))
    ).toBe("Yesterday 12:00 PM")
  })

  it("shows a divider first and after gaps of 10 minutes or more", () => {
    const t = new Date(2026, 11, 11, 16, 0)
    const at = (min: number) => new Date(t.getTime() + min * 60_000)
    expect(shouldShowTimeDivider(null, t)).toBe(true)
    expect(shouldShowTimeDivider(undefined, t)).toBe(true)
    expect(shouldShowTimeDivider(t, at(9))).toBe(false)
    expect(shouldShowTimeDivider(t, at(10))).toBe(true)
    expect(shouldShowTimeDivider(t, null)).toBe(false)
  })

  it("places dividers on the first timestamped message and after 10-minute gaps", () => {
    const m = (iso?: string) => ({ metadata: iso ? ({ createdAt: iso } as never) : {} })
    const out = timeDividers([
      m(),
      m("2026-12-11T16:00:00.000Z"),
      m("2026-12-11T16:05:00.000Z"),
      m(),
      m("2026-12-11T16:15:00.000Z"),
    ])
    expect(out.map((d) => d?.toISOString() ?? null)).toEqual([
      null,
      "2026-12-11T16:00:00.000Z",
      null,
      null,
      "2026-12-11T16:15:00.000Z",
    ])
  })

  it("reads createdAt from message metadata", () => {
    const iso = "2026-12-11T16:39:00.000Z"
    expect(
      messageCreatedAt({ metadata: { createdAt: iso } as never })?.toISOString()
    ).toBe(iso)
    expect(messageCreatedAt({ metadata: {} })).toBeNull()
    expect(messageCreatedAt({ metadata: { createdAt: "nope" } as never })).toBeNull()
  })

  it("renders a centered muted divider", () => {
    const out = html(
      React.createElement(TimeDivider, { date: new Date(2026, 11, 11, 16, 39), now })
    )
    expect(out).toContain("Today 4:39 PM")
    expect(out).toContain("text-center")
    expect(out).toContain("text-[12px]")
    expect(out).toContain("text-[#9A9AA0]")
    expect(out).toContain("select-none")
  })

  it("loads messages with their createdAt timestamp", () => {
    expect(read("lib/agent/runtime.ts")).toContain(
      "createdAt: row.createdAt.toISOString()"
    )
  })
})

describe("messages sent while the bot answers", () => {
  const steerPart = (
    id: string,
    text: string,
    images?: { url: string; mediaType: string }[]
  ) =>
    ({
      type: "data-steer",
      id,
      data: { id, text, ...(images ? { images } : {}) },
    }) as never
  const reply = (parts: unknown[]) =>
    ({ id: "a1", role: "assistant", parts, metadata: {} }) as unknown as XirynMessage
  const transcript = (messages: XirynMessage[], status: "streaming" | "ready") =>
    html(
      React.createElement(Transcript, {
        messages,
        members: [],
        status,
        isSquad: false,
        empty: null,
      })
    )

  it("shows a user bubble between the two text stretches of a streaming reply", () => {
    const out = transcript(
      [
        reply([
          { type: "text", text: "Counting one two" },
          steerPart("s1", "also say BANANA at the very end"),
          { type: "text", text: "three BANANA" },
        ]),
      ],
      "streaming"
    )
    const before = out.indexOf("Counting one two")
    const bubble = out.indexOf("also say BANANA at the very end")
    const after = out.indexOf("three BANANA")
    expect(before).toBeGreaterThanOrEqual(0)
    expect(bubble).toBeGreaterThan(before)
    expect(after).toBeGreaterThan(bubble)
    expect(out.slice(before, after)).toContain(USER_BUBBLE_CLASS.split(" ")[0])
    // Shown once, and never as a note
    expect(out.split("also say BANANA at the very end")).toHaveLength(2)
    expect(out).not.toMatch(/steer/i)
  })

  it("renders a legacy saved data-steer part as a user bubble", () => {
    const pieces = splitAtSteers([
      reply([
        { type: "text", text: "Before" },
        steerPart("s1", "old message", [
          { url: "/api/media/uploads/a.png", mediaType: "image/png" },
        ]),
        { type: "text", text: "After" },
      ]),
    ])
    expect(pieces.map((message) => message.role)).toEqual([
      "assistant",
      "user",
      "assistant",
    ])
    expect(pieces[0].id).toBe("a1")
    expect(pieces[1].id).toBe("s1")
    expect(pieces[1].parts).toEqual([
      { type: "text", text: "old message" },
      { type: "file", url: "/api/media/uploads/a.png", mediaType: "image/png" },
    ])
    const out = html(React.createElement(UserMessage, { message: pieces[1] }))
    expect(out).toContain("old message")
    expect(out).toContain("/api/media/uploads/a.png")
    expect(transcript([pieces[0], pieces[1], pieces[2]], "ready")).not.toMatch(/steer/i)
  })

  it("leaves replies without data-steer parts as they are", () => {
    const plain = reply([{ type: "text", text: "Hi" }])
    expect(splitAtSteers([plain])).toEqual([plain])
  })

  it("splits data-side-reply right after its steer and renders text or short error", () => {
    const pieces = splitAtSteers([
      reply([
        { type: "text", text: "Main before" },
        steerPart("s1", "Quick question?"),
        {
          type: "data-side-reply",
          id: "s1",
          data: { id: "s1", status: "done", text: "Quick answer!" },
        },
        { type: "text", text: "Main after" },
      ]),
    ])
    expect(pieces.map((m) => [m.role, m.id])).toEqual([
      ["assistant", "a1"],
      ["user", "s1"],
      ["assistant", "s1:side-reply"],
      ["assistant", "a1:3"],
    ])
    const rendered = transcript(pieces, "ready")
    expect(rendered.indexOf("Main before")).toBeLessThan(
      rendered.indexOf("Quick question?")
    )
    expect(rendered.indexOf("Quick question?")).toBeLessThan(
      rendered.indexOf("Quick answer!")
    )
    expect(rendered.indexOf("Quick answer!")).toBeLessThan(rendered.indexOf("Main after"))
    expect(rendered).toContain('data-side-reply="true"')

    const errPieces = splitAtSteers([
      reply([
        steerPart("s2", "Will fail"),
        {
          type: "data-side-reply",
          id: "s2",
          data: {
            id: "s2",
            status: "error",
            text: "",
            error: "Couldn't reply right now.",
          },
        },
      ]),
    ])
    expect(hasVisibleContent(errPieces[1], false)).toBe(true)
    const errRendered = transcript(errPieces, "ready")
    expect(errRendered).toContain('data-side-reply="error"')
    expect(errRendered).toContain("Couldn&#x27;t reply right now.")
  })
})

describe("bot reply bubbles", () => {
  const members = [{ id: "a", name: "Grok", role: "bot", glyph: "g", model: null }]
  const render = (parts: unknown[], extra: Record<string, unknown> = {}) =>
    html(
      React.createElement(AgentMessage, {
        message: { id: "b1", role: "assistant", parts } as never,
        members,
        streaming: false,
        ...extra,
      })
    )
  const kinds = (out: string) => bubblesOf(out).map((b) => b.kind)
  const bgOf = (bubble: string) =>
    /class="([^"]*)"/
      .exec(bubble)![1]
      .split(" ")
      .filter((c) => c.startsWith("bg-"))
  const toolPart = {
    type: "tool-web_search",
    toolCallId: "t1",
    state: "output-available",
    input: { query: "btc" },
    output: "ok",
  }
  const filePart = { type: "file", mediaType: "image/png", url: "/api/media/cat.png" }
  const visible = (parts: unknown[]) =>
    hasVisibleContent({ id: "b1", role: "assistant", parts } as never)
  const TABLE_REPLY = "Intro\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nOutro"

  it("shares the bubble shape with the user bubble, in a different shade", () => {
    expect(MESSAGE_BUBBLE_CLASS).toBe(
      "rounded-[22px] px-4 py-2.5 text-[length:var(--message-text)]"
    )
    expect(BUBBLE_BG_CLASS).toBe("bg-[var(--fill-strong)]")
    expect(USER_BUBBLE_CLASS).toContain(MESSAGE_BUBBLE_CLASS)
    expect(BOT_MESSAGE_BUBBLE_CLASS).toContain(MESSAGE_BUBBLE_CLASS)
    expect(BOT_CARD_BUBBLE_CLASS).toBe(
      `w-fit max-w-full min-w-0 self-start ${MESSAGE_BUBBLE_CLASS} ${BUBBLE_BG_CLASS}`
    )
    expect(USER_BUBBLE_CLASS).toContain("bg-[#303034]")
    expect(USER_BUBBLE_CLASS).toContain("max-w-[70%]")
    expect(USER_BUBBLE_CLASS).not.toContain("--fill-strong")
    for (const cls of [BOT_MESSAGE_BUBBLE_CLASS, BOT_CARD_BUBBLE_CLASS]) {
      expect(cls.split(" ").filter((c) => c.startsWith("bg-"))).toEqual([BUBBLE_BG_CLASS])
    }
    expect(read("app/globals.css")).toMatch(/--fill-strong:\s*#272729/)
  })

  it("splitMarkdownBlocks cuts prose, tables and code in source order", () => {
    expect(
      splitMarkdownBlocks(
        "# Title\n\nOne.\n\n- a\n- b\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst x = 1\n```\n\nEnd."
      )
    ).toEqual([
      { kind: "text", text: "# Title\n\nOne.\n\n- a\n- b" },
      { kind: "table", text: "| a | b |\n| - | - |\n| 1 | 2 |" },
      { kind: "code", text: "```ts\nconst x = 1\n```" },
      { kind: "text", text: "End." },
    ])
  })

  it("splitMarkdownBlocks keeps plain prose whole and drops empty items", () => {
    expect(splitMarkdownBlocks("One.\n\nTwo.")).toEqual([
      { kind: "text", text: "One.\n\nTwo." },
    ])
    expect(splitMarkdownBlocks("")).toEqual([])
    expect(splitMarkdownBlocks("  \n\n ")).toEqual([])
    // An unfinished fence while streaming is still code
    expect(splitMarkdownBlocks("Run:\n\n```bash\nnpm i")).toEqual([
      { kind: "text", text: "Run:" },
      { kind: "code", text: "```bash\nnpm i" },
    ])
  })

  it("renders text, table and text as three bubbles in one colour", () => {
    const out = render([{ type: "text", text: TABLE_REPLY }])
    const bubbles = bubblesOf(out)
    expect(bubbles.map((b) => b.kind)).toEqual(["text", "table", "text"])
    expect(bubbles[0].html).toContain("Intro")
    expect(bubbles[1].html).toContain('data-ghost-card="table"')
    expect(bubbles[2].html).toContain("Outro")
    for (const b of bubbles) expect(bgOf(b.html)).toEqual([BUBBLE_BG_CLASS])
    expect(bubbles[0].html).toContain(BOT_MESSAGE_BUBBLE_CLASS)
    expect(bubbles[1].html).toContain(BOT_CARD_BUBBLE_CLASS)
    expect(out).toContain("flex w-full min-w-0 flex-col items-start gap-1.5")
  })

  it("renders a code block as its own bubble with its toolbar inside", () => {
    const out = render([{ type: "text", text: "Run:\n\n```ts\nconst x = 1\n```" }])
    const bubbles = bubblesOf(out)
    expect(bubbles.map((b) => b.kind)).toEqual(["text", "code"])
    expect(bubbles[1].html).toContain('data-ghost-card="code"')
    expect(bubbles[1].html).toContain('aria-label="Copy code"')
  })

  it("keeps table toolbars inside the table bubble", () => {
    const table = bubblesOf(render([{ type: "text", text: TABLE_REPLY }]))[1].html
    expect(table).toContain('aria-label="Copy table"')
    expect(table).toContain('aria-label="Download table"')
    expect(table).toContain('aria-label="Expand table"')
  })

  it("puts text, to-do, details and text bubbles in part order", () => {
    const out = render([
      { type: "step-start" },
      { type: "text", text: "Checking." },
      toolPart,
      { type: "step-start" },
      { type: "text", text: "Done." },
    ])
    const bubbles = bubblesOf(out)
    expect(bubbles.map((b) => b.kind)).toEqual(["text", "todo", "details", "text"])
    expect(bubbles[0].html).toContain("Checking.")
    expect(bubbles[1].html).toContain('aria-label="To-do list"')
    expect(bubbles[2].html).toContain("Details")
    expect(bubbles[3].html).toContain("Done.")
  })

  it("gives cards inside bubbles no background, border, 20px corners or margin", () => {
    const out = render([
      { type: "text", text: `${TABLE_REPLY}\n\n\`\`\`ts\nconst x = 1\n\`\`\`` },
      toolPart,
    ])
    expect(kinds(out)).toEqual(["text", "table", "text", "code", "todo", "details"])
    const roots = [
      ...out.matchAll(
        /<(?:section|div)[^>]*(?:data-ghost-card="\w+"|aria-label="To-do list")[^>]*class="([^"]*)"/g
      ),
    ].map((m) => m[1])
    expect(roots).toHaveLength(3)
    for (const cls of roots) {
      expect(cls).not.toMatch(/\bbg-|\bborder\b|rounded-\[20px\]|\bmy-3\b|\bp[xy]?-\d/)
    }
    for (const b of bubblesOf(out)) {
      expect(b.html).not.toContain("bg-[#1A1A1D]")
      expect(b.html).not.toContain("rounded-[20px]")
    }
  })

  it("renders squad author and delegation rows above the bubbles, not in them", () => {
    const squad = [
      { id: "a", name: "Lead", role: "lead", glyph: "l", model: null },
      { id: "b", name: "Scout", role: "research", glyph: "s", model: null },
    ]
    const out = html(
      React.createElement(AgentMessage, {
        message: {
          id: "b2",
          role: "assistant",
          metadata: { agentId: "a" },
          parts: [
            { type: "text", text: "Handing off." },
            {
              type: "tool-delegate",
              toolCallId: "d1",
              state: "output-available",
              input: {},
              output: { agentId: "b" },
            },
            { type: "text", text: "Found it." },
          ],
        } as never,
        members: squad,
        streaming: false,
        showAuthor: true,
      })
    )
    for (const b of bubblesOf(out)) {
      expect(b.html).not.toContain("delegated to")
      expect(b.html).not.toContain(">Lead<")
      expect(b.html).not.toContain(">Scout<")
    }
    expect(out).toContain("Lead delegated to Scout")
    expect(out.indexOf(">Lead<")).toBeLessThan(out.indexOf("Handing off."))
    expect(out.indexOf(">Scout<")).toBeLessThan(out.indexOf("Found it."))
    expect(out.indexOf(">Scout<")).toBeGreaterThan(out.indexOf("Handing off."))
  })

  it("renders the copy button once after the whole stack, only when finished", () => {
    const parts = [{ type: "text", text: TABLE_REPLY }]
    const done = render(parts)
    expect(done.match(/data-testid="message-copy"/g)).toHaveLength(1)
    const lastBubble = bubblesOf(done).at(-1)!
    expect(done.indexOf('data-testid="message-copy"')).toBeGreaterThanOrEqual(
      done.indexOf(lastBubble.html) + lastBubble.html.length
    )
    for (const b of bubblesOf(done)) expect(b.html).not.toContain("message-copy")
    expect(render(parts, { streaming: true })).not.toContain("message-copy")
    // It still copies the whole reply, table markdown included
    expect(replyText({ id: "b1", role: "assistant", parts } as never)).toBe(TABLE_REPLY)
  })

  it("renders nothing and no bot-thinking while streaming with only step-start", () => {
    const out = render([{ type: "step-start" }], { streaming: true })
    expect(out).toBe("")
    expect(bubblesOf(out)).toHaveLength(0)
    expect(out).not.toContain('data-testid="bot-bubble"')
    expect(out).not.toContain('data-testid="bot-thinking"')
  })

  it("shows no squad author, delegation rows, or bot-thinking while working with no output", () => {
    const squad = [
      { id: "a", name: "Lead", role: "lead", glyph: "l", model: null },
      { id: "b", name: "Scout", role: "research", glyph: "s", model: null },
    ]
    const out = html(
      React.createElement(AgentMessage, {
        message: {
          id: "b3",
          role: "assistant",
          metadata: { agentId: "a" },
          parts: [{ type: "step-start" }],
        } as never,
        members: squad,
        streaming: true,
        showAuthor: true,
      })
    )
    expect(out).toBe("")
    expect(bubblesOf(out)).toHaveLength(0)
    expect(out).not.toContain('data-testid="bot-thinking"')
    expect(out).not.toContain(">Lead<")
    expect(out).not.toContain("delegated to")
  })

  it.each([
    ["no parts", []],
    ["only step-start", [{ type: "step-start" }]],
    ["whitespace-only text", [{ type: "step-start" }, { type: "text", text: "  \n " }]],
  ])("renders nothing for a finished reply with %s", (_, parts) => {
    expect(render(parts)).toBe("")
  })

  it("keeps a text bubble for a reply stopped after some text", () => {
    const out = render([{ type: "step-start" }, { type: "text", text: "Partial" }])
    const bubbles = bubblesOf(out)
    expect(bubbles.map((b) => b.kind)).toEqual(["text"])
    expect(bubbles[0].html).toContain("Partial")
    expect(out).toContain('data-testid="message-copy"')
  })

  it("keeps bubbles for a finished tool-only or picture-only reply", () => {
    const tool = bubblesOf(render([{ type: "step-start" }, toolPart]))
    expect(tool.map((b) => b.kind)).toEqual(["todo", "details"])
    const file = bubblesOf(render([filePart]))
    expect(file.map((b) => b.kind)).toEqual(["picture"])
    expect(file[0].html).toContain('src="/api/media/cat.png"')
    expect(file[0].html).toContain('aria-label="Open picture:')
  })

  it("renders reasoning as its own bubble", () => {
    const out = render([
      { type: "reasoning", text: "Hmm", state: "done" },
      { type: "text", text: "Answer" },
    ])
    expect(kinds(out)).toEqual(["reasoning", "text"])
  })

  it("renders interactive tool calls as stack items, not in a bubble", () => {
    const out = render([
      { type: "text", text: "Need a hand." },
      {
        type: "tool-request_takeover",
        toolCallId: "rt1",
        state: "input-available",
        input: { reason: "captcha" },
      },
    ])
    expect(kinds(out)).toEqual(["text"])
  })

  it("renders nothing and no bot-thinking while an empty reply streams", () => {
    const out = render([], { streaming: true })
    expect(out).toBe("")
    expect(bubblesOf(out)).toHaveLength(0)
    expect(out).not.toContain('data-testid="bot-thinking"')
  })

  it("hasVisibleContent tells a reply with output from one without", () => {
    expect(visible([])).toBe(false)
    expect(visible([{ type: "step-start" }])).toBe(false)
    expect(visible([{ type: "text", text: "   " }])).toBe(false)
    expect(visible([{ type: "reasoning", text: " " }])).toBe(false)
    expect(
      visible([
        { type: "data-image-forming", data: { status: "forming", prompt: "cat" } },
      ])
    ).toBe(false)
    expect(visible([{ type: "step-start" }, { type: "text", text: "Partial" }])).toBe(
      true
    )
    expect(visible([toolPart])).toBe(true)
    expect(visible([filePart])).toBe(true)
    expect(visible([{ type: "reasoning", text: "Hmm" }])).toBe(true)
    expect(
      visible([
        { type: "data-image-forming", data: { status: "done", url: "/api/media/c.png" } },
      ])
    ).toBe(true)
  })

  it("never renders bot-thinking inside AgentMessage while text streams", () => {
    const out = render([{ type: "text", text: TABLE_REPLY }], { streaming: true })
    const bubbles = bubblesOf(out)
    expect(bubbles.map((b) => b.kind)).toEqual(["text", "table", "text"])
    expect(out).not.toContain("bot-thinking")
    expect(out).not.toContain("pl-[30px]")
  })

  it("never puts the bot's own picture in a bubble or renders bot-thinking in AgentMessage", () => {
    const out = render([{ type: "text", text: "Partial" }], {
      streaming: true,
      members: [{ ...members[0], avatarUrl: "/api/uploads/bot.png" }],
    })
    for (const b of bubblesOf(out)) {
      expect(b.html).not.toContain('src="/api/uploads/bot.png"')
    }
    expect(out).not.toContain('data-testid="bot-thinking"')
  })

  it("shows no sticker once the reply is finished", () => {
    expect(render([{ type: "text", text: "Done" }])).not.toContain("bot-thinking")
  })
})

describe("Transcript typing indicator", () => {
  const grok = {
    id: "a",
    name: "Grok",
    role: "bot",
    glyph: "g",
    model: null,
    avatarUrl: "/api/uploads/bot.png",
  }
  const squad = [
    { id: "a", name: "Lead", role: "lead", glyph: "l", model: null },
    { id: "b", name: "Scout", role: "research", glyph: "s", model: null },
  ]
  const userMsg = (id: string, text: string) =>
    ({
      id,
      role: "user",
      parts: [{ type: "text", text }],
      metadata: {},
    }) as unknown as XirynMessage
  const botMsg = (id: string, parts: unknown[], agentId?: string) =>
    ({
      id,
      role: "assistant",
      parts,
      metadata: agentId ? { agentId } : {},
    }) as unknown as XirynMessage
  const renderTranscript = ({
    messages,
    members = [grok],
    status,
    isSquad = false,
    footer,
  }: {
    messages: XirynMessage[]
    members?: typeof squad
    status: "submitted" | "streaming" | "ready" | "error"
    isSquad?: boolean
    footer?: React.ReactNode
  }) =>
    html(
      React.createElement(Transcript, {
        messages,
        members,
        status,
        isSquad,
        empty: null,
        footer,
      })
    )

  it("renders exactly one bot-thinking while submitted or streaming, and none while ready or error", () => {
    const messages = [userMsg("u1", "Hi"), botMsg("a1", [{ type: "text", text: "Hey" }])]
    for (const status of ["submitted", "streaming"] as const) {
      const out = renderTranscript({ messages, status })
      expect(out.match(/data-testid="bot-thinking"/g)).toHaveLength(1)
    }
    for (const status of ["ready", "error"] as const) {
      const out = renderTranscript({ messages, status })
      expect(out).not.toContain('data-testid="bot-thinking"')
    }
  })

  it("renders no bubble when streaming an empty or step-start-only reply, only one indicator", () => {
    for (const parts of [[], [{ type: "step-start" }]]) {
      const out = renderTranscript({
        messages: [userMsg("u1", "Hi"), botMsg("a1", parts)],
        status: "streaming",
      })
      expect(bubblesOf(out)).toHaveLength(0)
      expect(out.match(/data-testid="bot-thinking"/g)).toHaveLength(1)
      expect(out).toContain('aria-label="Grok is working"')
    }
  })

  it("places the indicator after every message and after footer (queued mid-turn messages)", () => {
    const queued = userMsg("q1", "Queued mid-turn")
    const out = renderTranscript({
      messages: [
        userMsg("u1", "Start"),
        botMsg("a1", [{ type: "text", text: "Working" }]),
      ],
      status: "streaming",
      footer: React.createElement(UserMessage, { message: queued }),
    })
    expect(out.match(/data-testid="bot-thinking"/g)).toHaveLength(1)
    const footerPos = out.indexOf("Queued mid-turn")
    const indicatorPos = out.indexOf('data-testid="bot-thinking"')
    expect(footerPos).toBeGreaterThan(out.indexOf("Working"))
    expect(indicatorPos).toBeGreaterThan(footerPos)
  })

  it("places the indicator after a split data-steer reply and continuation, or after a trailing steer user message", () => {
    const steer = {
      type: "data-steer",
      id: "s1",
      data: { id: "s1", text: "Also mention two" },
    }
    const withCont = renderTranscript({
      messages: [
        botMsg("a1", [
          { type: "text", text: "First half" },
          steer,
          { type: "text", text: "Second half" },
        ]),
      ],
      status: "streaming",
    })
    expect(withCont.match(/data-testid="bot-thinking"/g)).toHaveLength(1)
    expect(withCont.indexOf('data-testid="bot-thinking"')).toBeGreaterThan(
      withCont.indexOf("Second half")
    )

    const trailingSteer = renderTranscript({
      messages: [botMsg("a1", [{ type: "text", text: "First half" }, steer])],
      status: "streaming",
    })
    expect(trailingSteer.match(/data-testid="bot-thinking"/g)).toHaveLength(1)
    expect(trailingSteer.indexOf('data-testid="bot-thinking"')).toBeGreaterThan(
      trailingSteer.indexOf("Also mention two")
    )
  })

  it("shows the active squad author's aria-label, falling back to members[0]", () => {
    const submitted = renderTranscript({
      messages: [userMsg("u1", "Go")],
      members: squad,
      status: "submitted",
      isSquad: true,
    })
    expect(submitted).toContain('aria-label="Lead is working"')

    const workingEmpty = renderTranscript({
      messages: [userMsg("u1", "Go"), botMsg("a1", [{ type: "step-start" }], "a")],
      members: squad,
      status: "streaming",
      isSquad: true,
    })
    expect(workingEmpty).toContain('aria-label="Lead is working"')
    expect(workingEmpty).not.toContain(">Lead<")
    expect(workingEmpty).not.toContain("delegated to")

    const delegated = renderTranscript({
      messages: [
        userMsg("u1", "Go"),
        botMsg(
          "a1",
          [
            { type: "text", text: "Handing off." },
            {
              type: "tool-delegate",
              toolCallId: "d1",
              state: "output-available",
              input: {},
              output: { agentId: "b" },
            },
          ],
          "a"
        ),
      ],
      members: squad,
      status: "streaming",
      isSquad: true,
    })
    expect(delegated).toContain('aria-label="Scout is working"')

    const nextTurnSubmitted = renderTranscript({
      messages: [
        userMsg("u1", "Go"),
        botMsg(
          "a1",
          [
            { type: "text", text: "Handing off." },
            {
              type: "tool-delegate",
              toolCallId: "d1",
              state: "output-available",
              input: {},
              output: { agentId: "b" },
            },
            { type: "text", text: "Done." },
          ],
          "a"
        ),
        userMsg("u2", "Next question"),
      ],
      members: squad,
      status: "submitted",
      isSquad: true,
    })
    expect(nextTurnSubmitted).toContain('aria-label="Lead is working"')
    expect(nextTurnSubmitted).not.toContain('aria-label="Scout is working"')
  })

  it("shows the bot's avatarUrl in the indicator and never inside any bubble", () => {
    const out = renderTranscript({
      messages: [
        userMsg("u1", "Hi"),
        botMsg("a1", [{ type: "text", text: "Partial reply" }]),
      ],
      members: [grok],
      status: "streaming",
    })
    for (const b of bubblesOf(out)) {
      expect(b.html).not.toContain('src="/api/uploads/bot.png"')
    }
    const indicator = out.slice(out.indexOf('data-testid="bot-thinking"'))
    expect(indicator).toContain('src="/api/uploads/bot.png"')
  })

  it("switches mode between thinking and typing based on visible reply output", () => {
    const u1 = userMsg("u1", "Hi")
    expect(workingIndicatorProps([u1], squad)).toEqual({
      author: squad[0],
      mode: "thinking",
    })
    const emptyReply = botMsg("a1", [{ type: "step-start" }], "a")
    expect(workingIndicatorProps([u1, emptyReply], squad)).toEqual({
      author: squad[0],
      mode: "thinking",
    })
    const partialReply = botMsg("a1", [{ type: "text", text: "Hello" }], "a")
    expect(workingIndicatorProps([u1, partialReply], squad)).toEqual({
      author: squad[0],
      mode: "typing",
    })

    const steer = {
      type: "data-steer",
      id: "s1",
      data: { id: "s1", text: "Also mention two" },
    }
    const delegateToScout = {
      type: "tool-delegate",
      toolCallId: "d1",
      state: "output-available",
      input: {},
      output: { agentId: "b" },
    }
    const previousDelegatedTurn = [
      u1,
      botMsg(
        "a1",
        [
          { type: "text", text: "Handing off." },
          delegateToScout,
          { type: "text", text: "Done." },
        ],
        "a"
      ),
      userMsg("u2", "Follow-up"),
    ]
    expect(workingIndicatorProps(previousDelegatedTurn, squad)).toEqual({
      author: squad[0],
      mode: "thinking",
    })

    const trailingSteer = [
      botMsg("a1", [{ type: "text", text: "First half" }, delegateToScout, steer], "a"),
    ]
    expect(workingIndicatorProps(trailingSteer, squad)).toEqual({
      author: squad[1],
      mode: "thinking",
    })
    const emptyContinuation = [
      botMsg(
        "a1",
        [
          { type: "text", text: "First half" },
          delegateToScout,
          steer,
          { type: "step-start" },
        ],
        "a"
      ),
    ]
    expect(workingIndicatorProps(emptyContinuation, squad)).toEqual({
      author: squad[1],
      mode: "thinking",
    })
    const withContinuation = [
      botMsg(
        "a1",
        [
          { type: "text", text: "First half" },
          delegateToScout,
          steer,
          { type: "text", text: "Second" },
        ],
        "a"
      ),
    ]
    expect(workingIndicatorProps(withContinuation, squad)).toEqual({
      author: squad[1],
      mode: "typing",
    })
  })
})

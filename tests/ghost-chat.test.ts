import fs from "node:fs"
import path from "node:path"

import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { CREATE_MENU_ACTIONS, CreateMenu } from "@/components/ghost/create-menu"
import {
  clampProgress,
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
import {
  COMPOSER_HINT,
  startVoiceCall,
  VOICE_CALL_EVENT,
  type VoiceCallDetail,
} from "@/components/thread/composer"
import {
  formatVoiceDuration,
  humanizeToolName,
  todoStepsFromTools,
  VoiceChatMarker,
  voiceCallDuration,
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
    expect(out).toContain("max-w-[360px]")
    expect(out).toContain("rounded-[20px]")
    expect(out).toContain("bg-[#1A1A1D]")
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
    expect(src).toContain("max-w-[680px]")
    expect(src).toContain("rounded-[24px] bg-[#1A1A1D]")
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
    expect(out).toContain("justify-end")
  })

  it("uses #222226 20px user bubbles and a 680px column", () => {
    const src = read("components/thread/transcript.tsx")
    expect(src).toContain("rounded-[20px] bg-[#222226]")
    expect(src).toContain("max-w-[680px]")
    expect(src).toContain("<TodoList")
    expect(src).toContain("<ImageCard")
  })
})

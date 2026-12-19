import fs from "node:fs"
import path from "node:path"

import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { ToolCall, type ToolPart } from "@/components/thread/tool-call"
import {
  AgentMessage,
  BOT_CARD_BUBBLE_CLASS,
  BOT_MESSAGE_BUBBLE_CLASS,
  BUBBLE_BG_CLASS,
  USER_BUBBLE_CLASS,
  UserMessage,
} from "@/components/thread/transcript"
import type { XirynMessage } from "@/lib/agent/tools"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")
const html = (element: React.ReactElement) => renderToStaticMarkup(element)

describe("AI Elements transcript migration", () => {
  it("imports Conversation, Message and Reasoning from components/ai-elements in transcript.tsx", () => {
    const src = read("components/thread/transcript.tsx")
    expect(src).toContain("@/components/ai-elements/conversation")
    expect(src).toContain("@/components/ai-elements/message")
    expect(src).toContain("@/components/ai-elements/reasoning")
    expect(src).not.toMatch(/function\s+ScrollToBottom\b/)
    expect(src).not.toMatch(/function\s+Reasoning\b/)
    expect(src).not.toContain("<StickToBottom")
  })

  it("imports Tool, CodeBlock and Loader from components/ai-elements in tool-call.tsx", () => {
    const src = read("components/thread/tool-call.tsx")
    expect(src).toContain("@/components/ai-elements/tool")
    expect(src).toContain("@/components/ai-elements/code-block")
    expect(src).toContain("@/components/ai-elements/loader")
    expect(src).not.toMatch(/function\s+Pre\b/)
  })

  it("renders Markdown through MessageResponse from components/ai-elements/message", () => {
    const src = read("components/thread/markdown.tsx")
    expect(src).toContain("@/components/ai-elements/message")
    expect(src).toContain("<MessageResponse")
    expect(src).toContain("export const Markdown")
  })

  it("keeps @radix-ui/* out of components/ai-elements/ and package.json, and keeps base-nova", () => {
    const dir = path.join(root, "components/ai-elements")
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"))
    expect(files.sort()).toEqual([
      "code-block.tsx",
      "conversation.tsx",
      "loader.tsx",
      "message.tsx",
      "reasoning.tsx",
      "tool.tsx",
    ])
    for (const file of files) {
      const content = fs.readFileSync(path.join(dir, file), "utf8")
      expect(content, `${file} must not import @radix-ui/*`).not.toContain("@radix-ui/")
    }
    const pkg = JSON.parse(read("package.json")) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies }
    expect(Object.keys(allDeps).filter((d) => d.startsWith("@radix-ui/"))).toEqual([])
    const componentsJson = JSON.parse(read("components.json")) as { style?: string }
    expect(componentsJson.style).toBe("base-nova")
  })

  it("preserves bubble classes and data-bubble kinds on AgentMessage and UserMessage", () => {
    const members = [{ id: "a", name: "Grok", role: "bot", glyph: "g", model: null }]
    const agentOut = html(
      React.createElement(AgentMessage, {
        message: {
          id: "a1",
          role: "assistant",
          parts: [
            { type: "reasoning", text: "Checking numbers", state: "done" },
            {
              type: "text",
              text: "Hello\n\n| k | v |\n| - | - |\n| x | 1 |\n\n```ts\nconst n = 1\n```",
            },
            {
              type: "tool-web_search",
              toolCallId: "t1",
              state: "output-available",
              input: { query: "btc" },
              output: { results: [] },
            },
          ],
        } as unknown as XirynMessage,
        members,
        streaming: false,
      })
    )

    expect(agentOut).toContain(BOT_MESSAGE_BUBBLE_CLASS)
    expect(agentOut).toContain(BOT_CARD_BUBBLE_CLASS)
    expect(agentOut).toContain(BUBBLE_BG_CLASS)
    expect(agentOut).toContain('data-testid="bot-bubble"')
    for (const kind of ["reasoning", "text", "table", "code", "todo", "details"]) {
      expect(agentOut).toContain(`data-bubble="${kind}"`)
    }
    expect(agentOut).toContain("items-start")

    const userOut = html(
      React.createElement(UserMessage, {
        message: {
          id: "u1",
          role: "user",
          parts: [{ type: "text", text: "Hi there" }],
        } as unknown as XirynMessage,
      })
    )
    expect(userOut).toContain(USER_BUBBLE_CLASS)
    expect(userOut).toContain("justify-end")
    expect(userOut).toContain("Hi there")
  })

  it("renders reasoning as 'thinking' while streaming, 'thought' when done, and nothing when empty and finished", () => {
    const members = [{ id: "a", name: "Grok", role: "bot", glyph: "g", model: null }]
    const renderMsg = (parts: unknown[], streaming: boolean) =>
      html(
        React.createElement(AgentMessage, {
          message: { id: "r1", role: "assistant", parts } as unknown as XirynMessage,
          members,
          streaming,
        })
      )

    const live = renderMsg(
      [{ type: "reasoning", text: "Step 1", state: "streaming" }],
      true
    )
    expect(live).toContain("thinking")
    expect(live).toContain("shimmer-text")

    const done = renderMsg([{ type: "reasoning", text: "Step 1", state: "done" }], false)
    expect(done).toContain("thought")
    expect(done).not.toContain("thinking")

    const emptyDone = renderMsg(
      [{ type: "reasoning", text: "   ", state: "done" }],
      false
    )
    expect(emptyDone).toBe("")
  })

  it("renders distinct ToolCall states using AI Elements Tool and Loader", () => {
    const base = {
      type: "tool-shell",
      toolCallId: "c1",
      input: { command: "ls" },
    } as const

    const running = html(
      React.createElement(ToolCall, {
        part: { ...base, state: "input-available" } as unknown as ToolPart,
        live: true,
      })
    )
    expect(running).toContain('role="status"')
    expect(running).toContain("shimmer-text")

    const interrupted = html(
      React.createElement(ToolCall, {
        part: { ...base, state: "input-available" } as unknown as ToolPart,
        live: false,
      })
    )
    expect(interrupted).toContain("interrupted")

    const failed = html(
      React.createElement(ToolCall, {
        part: {
          ...base,
          state: "output-error",
          errorText: "boom",
        } as unknown as ToolPart,
        live: false,
      })
    )
    expect(failed).toContain("text-destructive")

    const done = html(
      React.createElement(ToolCall, {
        part: {
          ...base,
          state: "output-available",
          output: { output: "ok", exitCode: 0, durationMs: 120 },
        } as unknown as ToolPart,
        live: false,
      })
    )
    expect(done).toContain("text-emerald-500")
    expect(done).toContain("120ms")
  })

  it("does not auto-close Reasoning when defaultOpen={false} is passed", () => {
    const reasoningSrc = read("components/ai-elements/reasoning.tsx")
    const autoCloseBlock = reasoningSrc.slice(
      reasoningSrc.indexOf("// Auto-close when streaming ends"),
      reasoningSrc.indexOf("const handleOpenChange")
    )
    expect(autoCloseBlock).toContain("!isExplicitlyClosed")
    const transcriptSrc = read("components/thread/transcript.tsx")
    expect(transcriptSrc).toContain("defaultOpen={false}")
  })

  it("preserves shell prompt/exit colors and fs_list directory colors inside CodeBlock containers", () => {
    const toolCallSrc = read("components/thread/tool-call.tsx")
    const shellBlock = toolCallSrc.slice(
      toolCallSrc.indexOf('case "shell":'),
      toolCallSrc.indexOf('case "fs_read":')
    )
    expect(shellBlock).toContain("text-primary select-none")
    expect(shellBlock).toContain(
      'output.exitCode === 0 ? "text-emerald-500" : "text-destructive"'
    )
    expect(shellBlock).toContain("<ToolCode")

    const fsListBlock = toolCallSrc.slice(
      toolCallSrc.indexOf('case "fs_list":'),
      toolCallSrc.indexOf('case "screen_capture":')
    )
    expect(fsListBlock).toContain("<CodeBlockContainer")
    expect(fsListBlock).toContain('entry.dir ? "text-primary" : undefined')
  })
})

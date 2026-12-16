import fs from "node:fs"
import path from "node:path"

import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { BotThinkingSticker } from "@/components/ghost/bot-thinking-sticker"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")
const html = (props: React.ComponentProps<typeof BotThinkingSticker>) =>
  renderToStaticMarkup(React.createElement(BotThinkingSticker, props))

const BLUE_RE =
  /#(?:0{2}[0-9a-f]{2}ff|3b82f6|2563eb|1d4ed8|60a5fa|0a84ff|007aff)\b|\b(?:text|bg|border|ring|fill|stroke)-(?:blue|sky|indigo|rigel)\b/i

describe("BotThinkingSticker", () => {
  it("defaults to thinking mode with an accessible status and bot name", () => {
    const out = html({ botName: "Mira" })
    expect(out).toContain('role="status"')
    expect(out).toContain('aria-live="polite"')
    expect(out).toContain('data-mode="thinking"')
    expect(out).toContain("Mira is thinking")
    expect(out).toContain("rounded-[20px]")
    expect(out).toContain('width="56"')
    expect(out.match(/data-dot=""/g)).toHaveLength(3)
  })

  it("falls back to Ghost when no bot name is given", () => {
    expect(html({})).toContain("Ghost is thinking")
    expect(html({ botName: "  ", mode: "typing" })).toContain("Ghost is typing")
  })

  it("renders a compact typing pill in typing mode", () => {
    const out = html({ botName: "Mira", mode: "typing" })
    expect(out).toContain('role="status"')
    expect(out).toContain('data-mode="typing"')
    expect(out).toContain("Mira is typing")
    expect(out).not.toContain("is thinking")
    expect(out).toContain("rounded-full")
    expect(out).toContain('width="32"')
    expect(out).toContain('height="32"')
    expect(out).not.toContain('width="20"')
    expect(out.match(/data-dot=""/g)).toHaveLength(3)
  })

  it("shows the bot's own picture in the typing pill when it has one", () => {
    const out = html({
      botName: "Mira",
      mode: "typing",
      avatarUrl: "/api/uploads/mira.png",
    })
    expect(out).toContain("<img")
    expect(out).toContain('data-slot="bot-avatar"')
    expect(out).toContain('src="/api/uploads/mira.png"')
    expect(out).toContain("gh-avatar")
    expect(out).toContain('alt=""')
    expect(out).toContain('aria-hidden="true"')
    expect(out).toContain("Mira is typing")
    expect(out).toContain("rounded-full")
    expect(out.match(/data-dot=""/g)).toHaveLength(3)
    expect(out).not.toContain('data-sticker="ghost"')
    expect(out).not.toContain('width="20"')
  })

  it("keeps the 32px ghost in the typing pill when the picture is blank or missing", () => {
    for (const avatarUrl of ["  ", "", null, undefined]) {
      const out = html({ botName: "Mira", mode: "typing", avatarUrl })
      expect(out).toContain('data-sticker="ghost"')
      expect(out).toContain('width="32"')
      expect(out).toContain('height="32"')
      expect(out).not.toContain("<img")
      expect(out).not.toContain('data-slot="bot-avatar"')
    }
  })

  it("leaves the thinking card unchanged when a picture is given", () => {
    const out = html({ botName: "Mira", avatarUrl: "/api/uploads/mira.png" })
    expect(out).toBe(html({ botName: "Mira" }))
    expect(out).toContain('width="56"')
    expect(out).toContain("Mira is thinking")
    expect(out).toContain("rounded-[20px]")
    expect(out).not.toContain("<img")
  })

  it("renders legacy pet:verdia bots with the same default sticker as any glyph", () => {
    for (const mode of ["thinking", "typing"] as const) {
      const legacy = html({ botName: "Verdia", glyph: "pet:verdia", mode })
      expect(legacy).toBe(html({ botName: "Verdia", glyph: "verdia-seed", mode }))
      expect(legacy).toContain('data-sticker="ghost"')
      expect(legacy).not.toContain("<img")
    }
  })

  it("renders the Ghost mascot sticker for custom bots", () => {
    const out = html({ botName: "Mira", glyph: "mira-seed" })
    expect(out).toContain('data-sticker="ghost"')
    expect(out).toContain("#0E0E10")
    expect(out).not.toContain("<img")
  })

  it("uses no blue anywhere", () => {
    for (const out of [
      html({ glyph: "x" }),
      html({ glyph: "x", mode: "typing" }),
      read("components/ghost/bot-thinking-sticker.tsx"),
    ]) {
      expect(out).not.toMatch(BLUE_RE)
    }
  })
})

describe("transcript wiring", () => {
  const src = read("components/thread/transcript.tsx")

  it("drops the legacy booting/working placeholders", () => {
    expect(src).not.toContain("booting turn…")
    expect(src).not.toContain("working…")
  })

  it("renders the sticker for thinking and typing states", () => {
    expect(src).toContain("BotThinkingSticker")
    expect(src).toContain("glyph={members[0]?.glyph}")
    expect(src).toContain("glyph={segment.author?.glyph}")
    expect(src).toContain("avatarUrl={activeAuthor?.avatarUrl}")
    expect(src).toContain("avatarUrl={segment.author?.avatarUrl}")
    expect(src).toContain("avatarUrl={members[0]?.avatarUrl}")
    expect(src).toContain('mode="typing"')
    expect(src).toMatch(/streaming && !working/)
  })
})

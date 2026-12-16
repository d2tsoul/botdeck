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
  const picture = "/api/uploads/mira.png"

  it("renders the same markup in thinking and typing modes", () => {
    for (const avatarUrl of [picture, null]) {
      expect(html({ botName: "Mira", avatarUrl, mode: "thinking" })).toBe(
        html({ botName: "Mira", avatarUrl, mode: "typing" })
      )
      expect(html({ botName: "Mira", avatarUrl })).toBe(
        html({ botName: "Mira", avatarUrl, mode: "typing" })
      )
    }
  })

  it("is an accessible status with only the avatar and three dots", () => {
    const out = html({ botName: "Mira", avatarUrl: picture })
    expect(out).toContain('role="status"')
    expect(out).toContain('aria-live="polite"')
    expect(out).toContain('aria-label="Mira is working"')
    expect(out.match(/data-slot="bot-avatar"/g)).toHaveLength(1)
    expect(out.match(/data-dot=""/g)).toHaveLength(3)
  })

  it("has no pill, card or surface and no ghost sticker", () => {
    for (const mode of ["thinking", "typing"] as const) {
      for (const avatarUrl of [picture, null]) {
        const out = html({ botName: "Mira", avatarUrl, mode })
        const wrapper = out.slice(0, out.indexOf(">"))
        expect(out).not.toContain("rounded-full")
        expect(out).not.toContain("rounded-[20px]")
        expect(out).not.toContain("bg-[var(--surface)]")
        expect(wrapper).not.toMatch(/\bp[xy]-/)
        expect(out).not.toContain('data-sticker="ghost"')
      }
    }
  })

  it("renders no visible typing or thinking text", () => {
    for (const mode of ["thinking", "typing"] as const) {
      const out = html({ botName: "Mira", mode })
      expect(out).not.toContain("is typing")
      expect(out).not.toContain("is thinking")
    }
  })

  it("falls back to Ghost in the aria-label when no bot name is given", () => {
    expect(html({})).toContain('aria-label="Ghost is working"')
    expect(html({ botName: "  ", mode: "typing" })).toContain(
      'aria-label="Ghost is working"'
    )
  })

  it("shows the bot's own picture at 36px when it has one", () => {
    const out = html({ botName: "Mira", mode: "typing", avatarUrl: picture })
    expect(out).toContain("<img")
    expect(out).toContain('data-slot="bot-avatar"')
    expect(out).toContain(`src="${picture}"`)
    expect(out).toContain("size-9")
    expect(out).toContain('alt=""')
    expect(out).toContain('aria-hidden="true"')
  })

  it("shows the letter avatar at 36px when the picture is blank or missing", () => {
    for (const avatarUrl of ["  ", "", null, undefined]) {
      const out = html({ botName: "Mira", mode: "typing", avatarUrl })
      expect(out).toMatch(
        /<span data-slot="bot-avatar"[^>]*class="[^"]*size-9[^"]*">M<\/span>/
      )
      expect(out).not.toContain("<img")
      expect(out).not.toContain("data-sticker")
    }
  })

  it("renders legacy pet:verdia bots the same as any glyph", () => {
    for (const mode of ["thinking", "typing"] as const) {
      const legacy = html({ botName: "Verdia", glyph: "pet:verdia", mode })
      expect(legacy).toBe(html({ botName: "Verdia", glyph: "verdia-seed", mode }))
      expect(legacy).not.toContain("data-sticker")
      expect(legacy).not.toContain("<img")
    }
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
    expect(src).toContain("const author = activeAuthor ?? members[0]")
    expect(src).toContain("avatarUrl={author?.avatarUrl}")
    expect(src).toContain("avatarUrl={members[0]?.avatarUrl}")
    expect(src).toContain('mode={working ? "thinking" : "typing"}')
  })
})

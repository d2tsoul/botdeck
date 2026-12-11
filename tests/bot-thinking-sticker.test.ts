import fs from "node:fs"
import path from "node:path"

import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import {
  BotThinkingSticker,
  petIdFromGlyph,
} from "@/components/ghost/bot-thinking-sticker"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")
const html = (props: React.ComponentProps<typeof BotThinkingSticker>) =>
  renderToStaticMarkup(React.createElement(BotThinkingSticker, props))

const BLUE_RE =
  /#(?:0{2}[0-9a-f]{2}ff|3b82f6|2563eb|1d4ed8|60a5fa|0a84ff|007aff)\b|\b(?:text|bg|border|ring|fill|stroke)-(?:blue|sky|indigo|rigel)\b/i

describe("petIdFromGlyph", () => {
  it("extracts the pet id from pet:<id> glyphs", () => {
    expect(petIdFromGlyph("pet:verdia")).toBe("verdia")
    expect(petIdFromGlyph("pet:gpt-chan")).toBe("gpt-chan")
    expect(petIdFromGlyph(" pet:Verdia ")).toBe("verdia")
  })

  it("returns null for non-pet, empty or unsafe glyphs", () => {
    expect(petIdFromGlyph("Mira")).toBeNull()
    expect(petIdFromGlyph("pet:")).toBeNull()
    expect(petIdFromGlyph("pet:../secret")).toBeNull()
    expect(petIdFromGlyph(null)).toBeNull()
    expect(petIdFromGlyph(undefined)).toBeNull()
  })
})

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
    expect(out).toContain('width="20"')
    expect(out.match(/data-dot=""/g)).toHaveLength(3)
  })

  it("renders an in-character pet sticker for pet glyphs", () => {
    const out = html({ botName: "Verdia", glyph: "pet:verdia" })
    expect(out).toContain('data-sticker="pet"')
    expect(out).toContain('src="/pets/verdia/avatar.png"')
    expect(out).not.toContain('data-sticker="ghost"')
  })

  it("renders the Ghost mascot sticker for custom bots", () => {
    const out = html({ botName: "Mira", glyph: "mira-seed" })
    expect(out).toContain('data-sticker="ghost"')
    expect(out).toContain("#0E0E10")
    expect(out).not.toContain("/pets/")
  })

  it("uses no blue anywhere", () => {
    for (const out of [
      html({ glyph: "pet:verdia" }),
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
    expect(src).toContain('glyph={members[0]?.glyph}')
    expect(src).toContain('glyph={segment.author?.glyph}')
    expect(src).toContain('mode="typing"')
    expect(src).toMatch(/streaming && !working/)
  })
})

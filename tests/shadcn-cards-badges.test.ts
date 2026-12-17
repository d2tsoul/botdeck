import fs from "node:fs"
import path from "node:path"

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")

const CARD_FILES = [
  "components/settings/settings-form.tsx",
  "components/settings/coding-agents.tsx",
  "components/settings/local-models.tsx",
  "components/settings/vault-panel.tsx",
  "components/settings/telegram-panel.tsx",
  "components/issues/issue-view.tsx",
  "components/workbench/activity-panel.tsx",
  "components/workbench/bot-info-panel.tsx",
  "components/workbench/machine.tsx",
  "components/workbench/machine-size.tsx",
  "app/(workspace)/usage/page.tsx",
  "components/usage/spend-controls.tsx",
  "components/routines/routines-view.tsx",
  "components/templates/gallery.tsx",
  "components/home/actions.tsx",
  "components/onboarding/first-run-setup.tsx",
] as const

const BADGE_FILES = [
  "components/settings/coding-agents.tsx",
  "components/settings/local-models.tsx",
  "components/issues/issue-view.tsx",
  "components/workbench/activity-panel.tsx",
  "components/templates/gallery.tsx",
  "components/onboarding/first-run-setup.tsx",
] as const

const CLICKABLE_CARD_FILES = [
  "components/issues/issue-view.tsx",
  "components/workbench/bot-info-panel.tsx",
  "components/routines/routines-view.tsx",
  "components/templates/gallery.tsx",
  "components/home/actions.tsx",
  "components/onboarding/first-run-setup.tsx",
] as const

const EXCLUDED_HANDMADE_FILES = [
  "components/thread/composer.tsx",
  "components/ghost/price-card.tsx",
  "components/ghost/todo-list.tsx",
] as const

function extractCardOpeningTags(src: string): string[] {
  const tags: string[] = []
  const re = /<Card\b/g
  let match: RegExpExecArray | null
  while ((match = re.exec(src)) !== null) {
    let i = match.index + match[0].length
    let braceDepth = 0
    let quote: string | null = null
    while (i < src.length) {
      const ch = src[i]
      if (quote) {
        if (ch === "\\" && i + 1 < src.length) {
          i += 2
          continue
        }
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch
      } else if (ch === "{") {
        braceDepth += 1
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1)
      } else if (ch === ">" && braceDepth === 0) {
        tags.push(src.slice(match.index, i + 1))
        break
      }
      i += 1
    }
  }
  return tags
}

describe("shadcn/ui cards and badges migration (GHO-290)", () => {
  it("exports all shadcn Card primitives and supports the Base UI render prop", () => {
    expect(Card).toBeTypeOf("function")
    expect(CardHeader).toBeTypeOf("function")
    expect(CardTitle).toBeTypeOf("function")
    expect(CardDescription).toBeTypeOf("function")
    expect(CardAction).toBeTypeOf("function")
    expect(CardContent).toBeTypeOf("function")
    expect(CardFooter).toBeTypeOf("function")

    const defaultHtml = renderToStaticMarkup(createElement(Card, null, "Hello"))
    expect(defaultHtml).toContain("<div")
    expect(defaultHtml).toContain('data-slot="card"')

    const buttonHtml = renderToStaticMarkup(
      createElement(
        Card,
        {
          render: createElement("button", { type: "button" }),
          "data-testid": "clickable-card",
        } as React.ComponentProps<typeof Card>,
        "Click"
      )
    )
    expect(buttonHtml).toContain("<button")
    expect(buttonHtml).toContain('type="button"')
    expect(buttonHtml).toContain('data-slot="card"')
    expect(buttonHtml).toContain('data-testid="clickable-card"')
  })

  it.each(CARD_FILES)("%s imports and renders shadcn Card", (file) => {
    const src = read(file)
    expect(src).toContain('from "@/components/ui/card"')
    expect(src).toContain("<Card")
  })

  it.each(BADGE_FILES)("%s imports and renders shadcn Badge", (file) => {
    const src = read(file)
    expect(src).toContain('from "@/components/ui/badge"')
    expect(src).toContain("<Badge")
  })

  it.each(CLICKABLE_CARD_FILES)(
    "%s uses Card's render prop for interactive cards",
    (file) => {
      const src = read(file)
      expect(src).toMatch(/<Card[\s\S]*?render=\{/)
    }
  )

  it.each(EXCLUDED_HANDMADE_FILES)(
    "%s stays hand-made and does not import Card",
    (file) => {
      const src = read(file)
      expect(src).not.toContain("@/components/ui/card")
      expect(src).not.toContain("<Card")
    }
  )

  it.each(CARD_FILES)(
    "%s overrides Card's default text-sm font size on every Card",
    (file) => {
      const src = read(file)
      const cardOpenTags = extractCardOpeningTags(src)
      expect(cardOpenTags.length).toBeGreaterThan(0)
      for (const tag of cardOpenTags) {
        expect(tag).toMatch(/\btext-\[\d+(?:\.\d+)?px\]/)
      }
    }
  )

  it("strips Card's default text-sm when text-[13px] is passed", () => {
    const html = renderToStaticMarkup(
      createElement(Card, { className: "text-[13px] text-inherit" }, "Body")
    )
    expect(html).toContain("text-[13px]")
    expect(html).not.toMatch(/\btext-sm\b/)
  })

  it("scopes issue card hover/focus group separately from the board column Card", () => {
    const src = read("components/issues/issue-view.tsx")
    expect(src).toContain("group/issue-card")
    expect(src).toContain("group-hover/issue-card:inline-flex")
    expect(src).toContain("group-focus-within/issue-card:inline-flex")
    expect(src).not.toContain("group-hover/card:")
    expect(src).not.toContain("group-focus-within/card:")
  })
})

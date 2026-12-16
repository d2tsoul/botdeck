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
})

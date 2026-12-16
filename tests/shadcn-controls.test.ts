import fs from "node:fs"
import path from "node:path"

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { BotProfileAvatar } from "@/components/glyph"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")

const SELECT_FILES = [
  "components/settings/settings-form.tsx",
  "components/ghost/voice-call-bar.tsx",
  "components/routines/routines-view.tsx",
  "components/workbench/machine-size.tsx",
  "components/dialogs/agent-dialog.tsx",
  "components/issues/issue-dialog.tsx",
] as const

const DIALOG_OR_POPOVER_FILES = [
  "components/feedback/feedback-prompt.tsx",
  "components/ghost/voice-call-bar.tsx",
  "components/workbench/file-viewer.tsx",
] as const

const CONVERTED_UI_IMPORTS: ReadonlyArray<[string, string]> = [
  ["components/settings/settings-form.tsx", "@/components/ui/select"],
  ["components/settings/settings-form.tsx", "@/components/ui/switch"],
  ["components/ghost/voice-call-bar.tsx", "@/components/ui/select"],
  ["components/ghost/voice-call-bar.tsx", "@/components/ui/popover"],
  ["components/routines/routines-view.tsx", "@/components/ui/select"],
  ["components/workbench/machine-size.tsx", "@/components/ui/select"],
  ["components/workbench/activity-panel.tsx", "@/components/ui/toggle-group"],
  ["components/workbench/file-viewer.tsx", "@/components/ui/dialog"],
  ["components/dialogs/agent-dialog.tsx", "@/components/ui/select"],
  ["components/issues/issue-dialog.tsx", "@/components/ui/select"],
  ["components/feedback/feedback-prompt.tsx", "@/components/ui/dialog"],
  ["components/glyph.tsx", "@/components/ui/avatar"],
  ["app/(workspace)/usage/page.tsx", "@/components/ui/table"],
]

describe("shadcn/ui controls migration (GHO-281)", () => {
  it.each(SELECT_FILES)("%s has no native <select> left", (file) => {
    expect(read(file)).not.toContain("<select")
  })

  it('removes hand-made role="switch" from settings-form.tsx', () => {
    expect(read("components/settings/settings-form.tsx")).not.toContain('role="switch"')
  })

  it("uses shadcn ToggleGroup for Worker harness in activity-panel.tsx", () => {
    const src = read("components/workbench/activity-panel.tsx")
    expect(src).not.toContain('role="radiogroup"')
    expect(src).toContain('aria-label="Worker harness"')
    expect(src).toContain("<ToggleGroup")
    expect(src).toContain("multiple={false}")
    expect(src).toContain("formatHarnessBadge(")
  })

  it.each(DIALOG_OR_POPOVER_FILES)('%s has no hand-made role="dialog"', (file) => {
    expect(read(file)).not.toContain('role="dialog"')
  })

  it("keeps FeedbackPrompt non-modal in the bottom-right corner without a backdrop overlay", () => {
    const src = read("components/feedback/feedback-prompt.tsx")
    expect(src).toContain("modal={false}")
    expect(src).toContain('aria-label="Feedback"')
    expect(src).toContain("right-4 bottom-12")
    expect(src).toContain("<DialogPortal")
    expect(src).toContain("<DialogPrimitive.Popup")
    expect(src).not.toContain("<DialogContent")
    expect(src).not.toContain("<DialogOverlay")
  })

  it("replaces native <table> in usage/page.tsx with shadcn Table", () => {
    const src = read("app/(workspace)/usage/page.tsx")
    expect(src).not.toContain("<table")
    for (const part of [
      "Table",
      "TableHeader",
      "TableRow",
      "TableHead",
      "TableBody",
      "TableCell",
    ]) {
      expect(src).toContain(part)
    }
  })

  it.each(CONVERTED_UI_IMPORTS)("%s imports from %s", (file, uiImport) => {
    expect(read(file)).toContain(`from "${uiImport}"`)
  })

  it("keeps the Milestone filter native <select> in issue-view.tsx", () => {
    expect(read("components/issues/issue-view.tsx")).toContain("</select>")
  })

  it("uses BotProfileAvatar in sidebar, settings and agent dialog", () => {
    for (const file of [
      "components/workspace/sidebar.tsx",
      "components/settings/settings-form.tsx",
      "components/dialogs/agent-dialog.tsx",
    ]) {
      expect(read(file), file).toContain("BotProfileAvatar")
    }
  })

  it("server-renders BotProfileAvatar with the bot's letter when no picture is set", () => {
    const html = renderToStaticMarkup(
      createElement(BotProfileAvatar, { name: "Mira", avatarUrl: null })
    )
    expect(html).toContain('data-slot="bot-profile-avatar"')
    expect(html).toContain("M")
    expect(html).not.toContain("<img")
  })
})

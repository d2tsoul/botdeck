import fs from "node:fs"
import path from "node:path"

import { describe, expect, it, vi } from "vitest"

// The dialogs import server actions that open the real database
vi.mock("@/actions/agents", () => ({
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
  deleteAgent: vi.fn(),
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
  redirect: vi.fn(),
}))

import {
  BOT_MODEL_OPTIONS,
  BOT_VOICES,
  botModelOf,
  botModelSpec,
  buildBotInput,
  canSubmitBot,
  DEFAULT_BOT_ROLE,
} from "@/components/dialogs/agent-dialog"
import {
  formatPrice,
  planPrice,
  PLANS,
  PLANS_SCRIM,
} from "@/components/dialogs/plans-dialog"
import { botAvatarSource } from "@/components/glyph"
import { botSubtitle, filterSidebar, SIDEBAR_WIDTH } from "@/components/workspace/sidebar"
import type { NavAgent } from "@/queries/workspace"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")

describe("Ghost tokens", () => {
  const css = read("app/globals.css")
  const tokens: Record<string, string> = {
    "--ground": "#0e0e10",
    "--sidebar": "#141416",
    "--surface": "#1a1a1d",
    "--raised": "#1f1f23",
    "--fill": "#222226",
    "--fill-strong": "#272729",
    "--fill-active": "#303034",
    "--track": "#2b2b2e",
    "--ring": "#3d3d3f",
    "--line": "#1f1f23",
    "--ink": "#f2f2f3",
    "--ink-2": "#c8c8cc",
    "--ink-muted": "#9a9aa0",
    "--ink-faint": "#8f8f91",
    "--ink-icon": "#b4b4b8",
    "--on-ink": "#0e0e10",
    "--paper": "#e6e6e8",
    "--ctx-memory": "#34c759",
    "--space-6": "24px",
    "--radius-sm": "8px",
    "--radius-xl": "24px",
    "--radius-full": "999px",
  }

  it.each(Object.entries(tokens))("defines %s as %s", (name, value) => {
    expect(css.toLowerCase()).toContain(`${name}: ${value};`)
  })

  it("uses Helvetica Neue and the single pop shadow", () => {
    expect(css).toContain('--font-sans: "Helvetica Neue", Helvetica, Arial, sans-serif;')
    expect(css).toContain(
      "--shadow-pop: 0 0 0 1px #2b2b2e, 0 12px 32px rgba(0, 0, 0, 0.5);"
    )
  })

  it("ships the Ghost component and state classes", () => {
    for (const cls of [
      ".gh-btn",
      ".gh-icon-btn",
      ".gh-row",
      ".gh-switch",
      ".gh-toggle",
      ".gh-field",
      ".gh-status",
      ".gh-drag",
    ]) {
      expect(css).toContain(`${cls} {`)
    }
    expect(css).toContain("opacity: 0.4;")
    expect(css).toContain("box-shadow: 0 0 0 1.5px var(--ink-muted);")
    expect(css).toContain("-webkit-app-region: drag;")
    expect(css).toContain("-webkit-app-region: no-drag;")
  })

  it("has no blue accents left in the token block", () => {
    const tokenBlock = css.slice(0, css.indexOf("@theme inline"))
    expect(tokenBlock).not.toMatch(/oklch\([^)]*\b2[0-6]\d\)/)
  })

  it("titles the app Ghost, dark only, without Inter", () => {
    const layout = read("app/layout.tsx")
    expect(layout).toContain('default: "Ghost"')
    expect(layout).toContain('themeColor: "#0E0E10"')
    expect(layout).not.toContain("inter")
  })
})

describe("Electron hiddenInset chrome", () => {
  const main = read("electron/main.mjs")

  it("configures the main window with Ghost chrome on macOS", () => {
    expect(main).toContain('titleBarStyle: "hiddenInset"')
    expect(main).toContain("trafficLightPosition: { x: 14, y: 14 }")
    expect(main).toContain('backgroundColor: "#0E0E10"')
    expect(main).toContain('title: "Ghost"')
    expect(main).toContain('platform !== "darwin"')
    expect(main).toContain("...mainWindowChrome()")
  })

  it("leaves a drag strip and traffic-light clearance in the workspace", () => {
    expect(read("app/(workspace)/layout.tsx")).toContain("gh-drag")
    const sidebar = read("components/workspace/sidebar.tsx")
    expect(sidebar).toContain("gh-drag")
    expect(sidebar).toContain('macElectron && "pt-7"')
  })
})

const agent = (overrides: Partial<NavAgent> = {}) =>
  ({
    id: "a1",
    name: "Mira",
    role: "Research analyst",
    glyph: "abc123",
    model: "harness:claude",
    instructions: "Be brief.",
    voice: "Male · Russian",
    avatarUrl: null,
    keepOnDesktop: false,
    threads: [],
    latestThreadId: "t1",
    busy: false,
    workingCount: 0,
    ...overrides,
  }) as NavAgent

describe("New / Edit bot", () => {
  it("only submits with a non-empty name of at most 40 characters", () => {
    expect(canSubmitBot("")).toBe(false)
    expect(canSubmitBot("   ")).toBe(false)
    expect(canSubmitBot("Mira")).toBe(true)
    expect(canSubmitBot("x".repeat(41))).toBe(false)
  })

  it("offers Claude and Gemini with their default models", () => {
    expect(BOT_MODEL_OPTIONS.map((o) => o.label)).toEqual(["Claude", "Gemini"])
    expect(botModelSpec("claude")).toBe("harness:claude/claude-opus-5-5")
    expect(botModelSpec("agy")).toBe("harness:agy/gemini-4-neon-high")
  })

  it("maps stored models to the picker", () => {
    expect(botModelOf(null)).toBe("claude")
    expect(botModelOf("harness:claude")).toBe("claude")
    expect(botModelOf("harness:agy")).toBe("agy")
    expect(botModelOf("harness:agy/gemini-3-pro")).toBe("agy")
    expect(botModelOf("openai/gpt-6-luna")).toBe("claude")
  })

  it("lists the four voices", () => {
    expect(BOT_VOICES).toEqual([
      "Female · English",
      "Female · Russian",
      "Male · English",
      "Male · Russian",
    ])
  })

  it("builds a new bot as a Personal assistant on the chosen harness", () => {
    const input = buildBotInput({
      name: "  Nova ",
      model: "agy",
      voice: "Female · Russian",
      avatarUrl: "/api/media/uploads/abc.png",
      keepOnDesktop: true,
    })
    expect(input).toMatchObject({
      name: "Nova",
      role: DEFAULT_BOT_ROLE,
      model: "harness:agy/gemini-4-neon-high",
      voice: "Female · Russian",
      avatarUrl: "/api/media/uploads/abc.png",
      keepOnDesktop: true,
    })
    expect(input.glyph).toMatch(/^\S{10}$/)
  })

  it("keeps an existing bot's role, orders, glyph and exact model when editing", () => {
    const existing = agent({ model: "harness:claude/claude-sonnet-5-5" })
    const input = buildBotInput(
      {
        name: "Mira 2",
        model: "claude",
        voice: "Male · Russian",
        avatarUrl: null,
        keepOnDesktop: false,
      },
      existing
    )
    expect(input).toMatchObject({
      name: "Mira 2",
      role: "Research analyst",
      instructions: "Be brief.",
      glyph: "abc123",
      model: "harness:claude/claude-sonnet-5-5",
    })
  })

  it("switches an existing bot to the other harness default", () => {
    const input = buildBotInput(
      {
        name: "Mira",
        model: "agy",
        voice: "Female · English",
        avatarUrl: null,
        keepOnDesktop: false,
      },
      agent()
    )
    expect(input.model).toBe("harness:agy/gemini-4-neon-high")
  })

  it("has no role field, templates, reroll or effort picker", () => {
    const dialog = read("components/dialogs/agent-dialog.tsx")
    expect(dialog).toContain('placeholder="Name your bot"')
    expect(dialog).toContain("PNG or JPG")
    expect(dialog).toContain('"/api/uploads"')
    expect(dialog).toContain("Keep on your desktop")
    expect(dialog).not.toMatch(/agentTemplates|Start from|reroll|Shuffle|effort/i)
  })
})

describe("Plans", () => {
  it("lists Free, Pro and Team at $0, $20 and $40 a month", () => {
    expect(
      PLANS.map((p) => [p.name, formatPrice(planPrice(p.monthly, "monthly"))])
    ).toEqual([
      ["Free", "$0"],
      ["Pro", "$20"],
      ["Team", "$40"],
    ])
    expect(PLANS.filter((p) => "featured" in p && p.featured).map((p) => p.id)).toEqual([
      "pro",
    ])
  })

  it("takes 20% off when billed yearly", () => {
    expect(planPrice(20, "yearly")).toBe(16)
    expect(planPrice(40, "yearly")).toBe(32)
    expect(planPrice(0, "yearly")).toBe(0)
    expect(formatPrice(planPrice(12.5, "yearly"))).toBe("$10")
    expect(formatPrice(9.99)).toBe("$9.99")
  })

  it("dims the app with the design's scrim and is reachable from the workspace", () => {
    expect(PLANS_SCRIM).toBe("rgba(0, 0, 0, 0.6)")
    expect(read("components/workspace/context.tsx")).toContain("openPlansDialog")
    expect(read("app/(workspace)/layout.tsx")).toContain("<PlansDialog />")
  })
})

describe("Sidebar", () => {
  it("is 232px wide", () => {
    expect(SIDEBAR_WIDTH).toBe(232)
    expect(read("components/workspace/sidebar.tsx")).toContain("w-[232px]")
  })

  it("subtitles bots by kind", () => {
    expect(botSubtitle({ glyph: "pet:verdia", role: "Anything" })).toBe(
      "Desktop companion"
    )
    expect(botSubtitle({ glyph: "x", role: "Writer" })).toBe("Writer")
    expect(botSubtitle({ glyph: "x", role: " " })).toBe("Personal assistant")
  })

  it("filters bots by name or role and threads by title", () => {
    const agents = [
      agent({ name: "Mira", role: "Research" }),
      agent({ id: "a2", name: "Vega", role: "Travel" }),
    ]
    const threads = [
      { title: "Trip to Rome" },
      { title: "Reading list" },
      { title: null },
    ]
    expect(filterSidebar(agents, threads, "")).toEqual({ agents, threads: [] })
    expect(filterSidebar(agents, threads, "  TRAV ").agents.map((a) => a.name)).toEqual([
      "Vega",
    ])
    expect(filterSidebar(agents, threads, "search").agents.map((a) => a.name)).toEqual([
      "Mira",
    ])
    expect(filterSidebar(agents, threads, "read").threads).toEqual([
      { title: "Reading list" },
    ])
  })

  it("picks the avatar: upload, then pet portrait, then letter", () => {
    expect(
      botAvatarSource({
        name: "Mira",
        glyph: "pet:verdia",
        avatarUrl: "/api/media/uploads/a.png",
      })
    ).toEqual({ kind: "image", src: "/api/media/uploads/a.png" })
    expect(botAvatarSource({ name: "Mira", glyph: "pet:gpt-chan" })).toEqual({
      kind: "image",
      src: "/pets/gpt-chan/avatar.png",
    })
    expect(botAvatarSource({ name: "mira", glyph: "abc" })).toEqual({
      kind: "letter",
      letter: "M",
    })
  })

  it("keeps the Now Playing slot, desktop pet switch and footer", () => {
    const sidebar = read("components/workspace/sidebar.tsx")
    expect(sidebar).toContain('data-slot="sidebar-now-playing"')
    expect(sidebar).toContain("On your desktop")
    expect(sidebar).toContain("Switch")
    expect(sidebar).toContain('"Connected"')
    expect(sidebar).toContain("Usage")
    expect(sidebar).toContain("SearchButton")
  })
})

describe("Templates, Routines and Feedback are gone", () => {
  const navFiles = [
    "components/workspace/sidebar.tsx",
    "components/workspace/command-palette.tsx",
    "components/workspace/mobile-nav.tsx",
    "components/workspace/botdeck-home.tsx",
    "app/(workspace)/layout.tsx",
  ]

  it.each(navFiles)("%s has no Templates, Routines or Feedback entry", (file) => {
    const source = read(file)
    expect(source).not.toMatch(
      /href="\/(templates|routines)"|go\("\/(templates|routines)"\)/
    )
    expect(source).not.toMatch(/>\s*(Templates|Routines|Send feedback|Feedback)\s*</)
    expect(source).not.toMatch(/FeedbackPrompt|useFeedbackContext/)
  })

  it.each(["app/(workspace)/templates/page.tsx", "app/(workspace)/routines/page.tsx"])(
    "%s redirects to /",
    (file) => {
      expect(read(file)).toContain('redirect("/")')
    }
  )
})

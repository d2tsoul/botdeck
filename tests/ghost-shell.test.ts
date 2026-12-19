import fs from "node:fs"
import path from "node:path"

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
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
  BOT_PERMISSION_OPTIONS,
  BOT_VOICES,
  botModelOf,
  botModelSpec,
  buildBotInput,
  canSubmitBot,
  DEFAULT_BOT_PERMISSION_MODE,
  DEFAULT_BOT_ROLE,
} from "@/components/dialogs/agent-dialog"
import {
  formatPrice,
  planPrice,
  PLANS,
  PLANS_SCRIM,
} from "@/components/dialogs/plans-dialog"
import { botAvatarSource, Glyph, SquadGlyph } from "@/components/glyph"
import {
  botSubtitle,
  filterSidebar,
  parseSidebarLayout,
  resolveSidebarWidth,
  SIDEBAR_COLLAPSE_THRESHOLD,
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_EXPANDED_WIDTH,
  SIDEBAR_WIDTH,
} from "@/components/workspace/sidebar"
import type { NavAgent } from "@/queries/workspace"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")

describe("shadcn/ui neutral tokens", () => {
  const css = read("app/globals.css")
  const tokens = [
    "--background",
    "--foreground",
    "--card",
    "--card-foreground",
    "--popover",
    "--popover-foreground",
    "--primary",
    "--primary-foreground",
    "--secondary",
    "--secondary-foreground",
    "--muted",
    "--muted-foreground",
    "--accent",
    "--accent-foreground",
    "--destructive",
    "--destructive-foreground",
    "--border",
    "--input",
    "--ring",
    "--sidebar",
    "--sidebar-foreground",
    "--sidebar-border",
    "--radius",
  ]

  it.each(tokens)("defines %s in app/globals.css", (name) => {
    expect(css).toContain(`${name}:`)
  })

  it("removes legacy Ghost tokens and .gh-* component classes", () => {
    for (const legacy of [
      "--ground:",
      "--surface:",
      "--fill:",
      "--fill-strong:",
      "--ink:",
      "--rigel:",
      "--betelgeuse:",
      ".gh-btn",
      ".gh-icon-btn",
      ".gh-switch",
      ".gh-toggle",
      ".gh-field",
    ]) {
      expect(css).not.toContain(legacy)
    }
  })

  it("keeps functional Electron window-drag rules inside @layer components", () => {
    expect(css).toContain(".window-drag {")
    expect(css).toContain("-webkit-app-region: drag;")
    expect(css).toContain("-webkit-app-region: no-drag;")
  })

  it("titles the app Ghost with Inter and dark/light colorScheme", () => {
    const layout = read("app/layout.tsx")
    expect(layout).toContain('default: "Ghost"')
    expect(layout).toContain('colorScheme: "dark light"')
    expect(layout).toContain("inter")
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
    expect(read("app/(workspace)/layout.tsx")).toContain("window-drag")
    const sidebar = read("components/workspace/sidebar.tsx")
    expect(sidebar).toContain("window-drag")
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
    permissionMode: "auto",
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
    expect(botModelSpec("agy")).toBe("harness:agy/gemini-4-neon-medium")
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
      permissionMode: "auto",
    })
    expect(input).toMatchObject({
      name: "Nova",
      role: DEFAULT_BOT_ROLE,
      model: "harness:agy/gemini-4-neon-medium",
      voice: "Female · Russian",
      avatarUrl: "/api/media/uploads/abc.png",
    })
    expect(input).not.toHaveProperty("keepOnDesktop")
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
        permissionMode: "auto",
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
        permissionMode: "auto",
      },
      agent()
    )
    expect(input.model).toBe("harness:agy/gemini-4-neon-medium")
  })

  it("has no role field, templates, reroll or effort picker", () => {
    const dialog = read("components/dialogs/agent-dialog.tsx")
    expect(dialog).toContain('placeholder="Name your bot"')
    expect(dialog).toContain("PNG or JPG")
    expect(dialog).toContain('"/api/uploads"')
    expect(dialog).not.toContain("Keep on your desktop")
    expect(dialog).not.toMatch(/agentTemplates|Start from|reroll|Shuffle|effort/i)
  })

  it("offers Auto (default), Ask and Accept edits permissions, never Bypass", () => {
    expect(BOT_PERMISSION_OPTIONS.map((o) => [o.id, o.label])).toEqual([
      ["auto", "Auto"],
      ["default", "Ask"],
      ["acceptEdits", "Accept edits"],
    ])
    expect(DEFAULT_BOT_PERMISSION_MODE).toBe("auto")
    const dialog = read("components/dialogs/agent-dialog.tsx")
    expect(dialog).toContain('aria-label="Permissions"')
    // An existing bot opens on its saved value
    expect(dialog).toContain("agent?.permissionMode ?? DEFAULT_BOT_PERMISSION_MODE")
    // Shown only while Model is Claude
    expect(dialog).toMatch(/draft\.model === "claude" && \(\s*<label/)
    expect(dialog).not.toMatch(/bypass|dangerously/)
  })

  it("sends a Claude bot's permission mode", () => {
    const draft = {
      name: "Mira",
      model: "claude" as const,
      voice: "Female · English",
      avatarUrl: null,
      keepOnDesktop: false,
    }
    expect(buildBotInput({ ...draft, permissionMode: "acceptEdits" })).toMatchObject({
      permissionMode: "acceptEdits",
    })
    expect(
      buildBotInput({ ...draft, permissionMode: "default" }, agent()).permissionMode
    ).toBe("default")
  })

  it("leaves permissions out for a Gemini bot", () => {
    const input = buildBotInput(
      {
        name: "Nova",
        model: "agy",
        voice: "Female · English",
        avatarUrl: null,
        permissionMode: "acceptEdits",
      },
      agent({ permissionMode: "default" })
    )
    expect(input).not.toHaveProperty("permissionMode")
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
  it("defaults to 232px wide with a 68px rail and a 320px cap", () => {
    expect(SIDEBAR_WIDTH).toBe(232)
    expect(SIDEBAR_DEFAULT_WIDTH).toBe(232)
    expect(SIDEBAR_COLLAPSED_WIDTH).toBe(68)
    expect(SIDEBAR_COLLAPSE_THRESHOLD).toBe(132)
    expect(SIDEBAR_MIN_EXPANDED_WIDTH).toBe(188)
    expect(SIDEBAR_MAX_WIDTH).toBe(320)
  })

  it("snaps drags narrower than 132px to the collapsed 68px rail", () => {
    for (const raw of [131.9, 100, 68, 0, -40, Number.NaN]) {
      expect(resolveSidebarWidth(raw)).toEqual({ width: 68, collapsed: true })
    }
  })

  it("clamps expanded widths between 188px and the 320px cap", () => {
    expect(resolveSidebarWidth(132)).toEqual({ width: 188, collapsed: false })
    expect(resolveSidebarWidth(160)).toEqual({ width: 188, collapsed: false })
    expect(resolveSidebarWidth(232)).toEqual({ width: 232, collapsed: false })
    expect(resolveSidebarWidth(320)).toEqual({ width: 320, collapsed: false })
    expect(resolveSidebarWidth(900)).toEqual({ width: 320, collapsed: false })
  })

  it("restores a persisted layout and falls back to the default when corrupt", () => {
    expect(parseSidebarLayout(null)).toEqual({ width: 232, collapsed: false })
    expect(parseSidebarLayout("{oops")).toEqual({ width: 232, collapsed: false })
    expect(parseSidebarLayout('{"width":280,"collapsed":true}')).toEqual({
      width: 280,
      collapsed: true,
    })
    expect(parseSidebarLayout('{"width":999}')).toEqual({ width: 320, collapsed: false })
    expect(parseSidebarLayout('{"width":10,"collapsed":false}')).toEqual({
      width: 232,
      collapsed: false,
    })
  })

  it("has an accessible, neutral right-edge resize handle persisted to localStorage", () => {
    const src = read("components/workspace/sidebar.tsx")
    expect(src).toContain('role="separator"')
    expect(src).toContain('aria-orientation="vertical"')
    expect(src).toContain('aria-label="Resize sidebar"')
    expect(src).toContain("cursor-col-resize")
    expect(src).toContain("w-[6px]")
    expect(src).toContain("group-hover:bg-border")
    expect(src).toContain('"ghost.sidebar.layout"')
    expect(src).toContain("onDoubleClick")
    // The handle stays neutral monochrome; only the Update button is blue
    const handle = src.slice(
      src.indexOf("function ResizeHandle("),
      src.indexOf("\n}\n", src.indexOf("function ResizeHandle("))
    )
    expect(handle).toContain('role="separator"')
    expect(handle).not.toMatch(/blue|#3b82f6|#2563eb|sky-/i)
  })

  it("lets NowPlaying fill the sidebar width", () => {
    expect(read("components/ghost/now-playing.tsx")).not.toContain("max-w-[208px]")
    expect(read("components/workspace/sidebar.tsx")).toContain(
      '<NowPlaying className="w-full" />'
    )
  })

  it("subtitles bots by role, legacy pet:verdia glyphs included", () => {
    expect(botSubtitle({ glyph: "pet:verdia", role: "Anything" })).toBe("Anything")
    expect(botSubtitle({ glyph: "pet:verdia", role: "" })).toBe("Personal assistant")
    expect(botSubtitle({ glyph: "x", role: "Writer" })).toBe("Writer")
    expect(botSubtitle({ glyph: "x", role: " " })).toBe("Personal assistant")
  })

  it("filters bots by name or role", () => {
    const agents = [
      agent({ name: "Mira", role: "Research" }),
      agent({ id: "a2", name: "Vega", role: "Travel" }),
    ]
    expect(filterSidebar(agents, "")).toEqual({ agents })
    expect(filterSidebar(agents, "  TRAV ").agents.map((a) => a.name)).toEqual(["Vega"])
    expect(filterSidebar(agents, "search").agents.map((a) => a.name)).toEqual(["Mira"])
    expect(filterSidebar(agents, "rome")).toEqual({ agents: [] })
    expect(filterSidebar(agents, "")).not.toHaveProperty("threads")
  })

  it("has no Threads section and searches bots and messages", () => {
    const sidebar = read("components/workspace/sidebar.tsx")
    expect(sidebar).toContain('placeholder="Search bots and messages"')
    expect(sidebar).not.toContain(">Threads<")
    expect(sidebar).not.toContain("nav.threads")
    expect(read("components/workspace/command-palette.tsx")).not.toContain(
      'heading="Threads"'
    )
  })

  it("picks the avatar: upload, then letter, legacy pet:gpt-chan glyphs included", () => {
    expect(
      botAvatarSource({
        name: "Mira",
        glyph: "pet:verdia",
        avatarUrl: "/api/media/uploads/a.png",
      })
    ).toEqual({ kind: "image", src: "/api/media/uploads/a.png" })
    expect(botAvatarSource({ name: "Mira", glyph: "pet:gpt-chan" })).toEqual({
      kind: "letter",
      letter: "M",
    })
    expect(botAvatarSource({ name: "mira", glyph: "abc" })).toEqual({
      kind: "letter",
      letter: "M",
    })
  })

  it("draws the generated glyph for legacy pet:verdia seeds", () => {
    const out = renderToStaticMarkup(createElement(Glyph, { seed: "pet:verdia" }))
    expect(out).toMatch(/^<svg data-slot="glyph"/)
    expect(out).not.toContain("<img")
  })

  it("keeps the Now Playing slot and footer with no desktop companion row", () => {
    const sidebar = read("components/workspace/sidebar.tsx")
    expect(sidebar).toContain('data-slot="sidebar-now-playing"')
    expect(sidebar).not.toMatch(/On your desktop|Desktop companion/)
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
    "components/workspace/empty-workspace.tsx",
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

// Walks the stylesheet's blocks and returns the at-rule/selector stack that
// encloses each top-level rule, so the cascade layer of a rule can be checked
function enclosingBlocks(css: string) {
  const rules: { selector: string; body: string; stack: string[] }[] = []
  const stack: { header: string; start: number }[] = []
  let headerStart = 0
  // Preserve quoted strings (e.g. `@source ".../*.js"`) while stripping CSS comments
  const clean = css.replace(/"[^"]*"|\/\*[\s\S]*?\*\//g, (match) =>
    match.startsWith('"') ? match : " ".repeat(match.length)
  )
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (ch === "{") {
      stack.push({ header: clean.slice(headerStart, i).trim(), start: i + 1 })
      headerStart = i + 1
    } else if (ch === "}") {
      const block = stack.pop()!
      if (!block.header.startsWith("@")) {
        rules.push({
          selector: block.header,
          body: clean.slice(block.start, i),
          stack: stack.map((b) => b.header),
        })
      }
      headerStart = i + 1
    } else if (ch === ";" && clean.slice(headerStart, i).trim().startsWith("@")) {
      headerStart = i + 1
    }
  }
  return rules
}

describe("Tailwind v4 cascade layers", () => {
  const rules = enclosingBlocks(read("app/globals.css"))
  const find = (selector: string) => {
    const rule = rules.find((r) => r.selector === selector)
    expect(rule, selector).toBeDefined()
    return rule!
  }

  it("keeps base resets inside @layer base so utilities override them", () => {
    expect(find("body").stack).toEqual(["@layer base"])
    expect(find(":focus-visible").stack).toEqual(["@layer base"])
  })

  it("puts utility component classes inside @layer components", () => {
    for (const selector of [".label-mono", ".interactive-card", ".window-drag"]) {
      expect(find(selector).stack, selector).toEqual(["@layer components"])
    }
  })

  it("leaves no legacy .gh rules in globals.css", () => {
    const legacy = rules.filter((r) => /(^|[\s,(])\.gh(-|\b)/.test(r.selector))
    expect(legacy.map((r) => r.selector)).toEqual([])
  })
})

describe("Monochrome Glyph (no blue anywhere)", () => {
  it("has no hue, oklch or hsl colour in its source", () => {
    const source = read("components/glyph.tsx")
    expect(source).not.toMatch(/oklch|hsl\(|\bhue\b(?!\))|rigel|blue/i)
  })

  it("renders only shadcn CSS variables for single and squad glyphs", () => {
    const markup = [
      renderToStaticMarkup(createElement(Glyph, { seed: "mira" })),
      renderToStaticMarkup(createElement(SquadGlyph, { seeds: ["a", "b", "c"] })),
    ].join("")
    const colours = [...markup.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1])
    expect(colours.length).toBeGreaterThan(0)
    for (const colour of colours) {
      if (colour === "none") continue
      expect(colour, colour).toMatch(
        /^var\(--(?:muted|accent|muted-foreground|foreground)\)$/
      )
    }
  })
})

describe("GHO-189 screen alignment", () => {
  it("renders NowPlaying as null when not connected and the full player when connected", async () => {
    const { NowPlaying } = await import("@/components/ghost/now-playing")
    // Before /api/spotify/state resolves there is no state: nothing renders
    expect(renderToStaticMarkup(createElement(NowPlaying))).toBe("")

    const player = read("components/ghost/now-playing.tsx")
    expect(player).toContain("if (!connected) return null")
    expect(player).not.toContain("Connect in Settings")
    expect(player).not.toContain('from "next/link"')

    const online = player.slice(player.indexOf("if (!connected) return null"))
    for (const piece of [
      'aria-label="Now playing"',
      "track?.coverUrl",
      "RAIL_CLASS",
      'aria-label="Previous"',
      'isPlaying ? "Pause" : "Play"',
      'aria-label="Next"',
    ]) {
      expect(online, piece).toContain(piece)
    }

    const sidebar = read("components/workspace/sidebar.tsx")
    expect(sidebar).toMatch(
      /data-slot="sidebar-now-playing" className="w-full empty:hidden">\s*<NowPlaying className="w-full" \/>/
    )
  })

  it("closes the ContextMeter popover on outside click, Escape and blur whenever open", () => {
    const meter = read("components/ghost/context-meter.tsx")
    const effect = meter.slice(meter.indexOf("if (!open) return"))
    const body = effect.slice(0, effect.indexOf("}, [open])"))
    for (const piece of ['"pointerdown"', '"Escape"', '"blur"', "setHovered(false)"]) {
      expect(body, piece).toContain(piece)
    }
  })

  it("has no + on Working and no New chat", () => {
    const panel = read("components/workbench/activity-panel.tsx")
    expect(panel).not.toContain(
      'aria-label={spawnOpen ? "Close spawn worker" : "Spawn worker"}'
    )
    expect(panel).not.toContain("New chat")
  })

  it("offers Model, Voice and Permissions as matching Ghost dropdowns in the bot modal", () => {
    const dialog = read("components/dialogs/agent-dialog.tsx")
    expect(dialog).toContain('aria-label="Model"')
    expect(dialog).toContain('aria-label="Voice"')
    expect(dialog).toContain('aria-label="Permissions"')
    expect(dialog.match(/className=\{DROPDOWN\}/g)).toHaveLength(3)
  })

  it("only shows the panel re-open button in the thread header when the panel is closed", () => {
    const thread = read("components/thread/thread-view.tsx")
    expect(thread).toContain("onToggleWorkbench && !workbenchOpen")
    const empty = thread.slice(thread.indexOf("function EmptyThread"))
    expect(empty).not.toContain("font-mono")
  })

  it("clears the macOS traffic lights above Back in Settings", () => {
    const form = read("components/settings/settings-form.tsx")
    expect(form).toContain("useMacElectron()")
    expect(form).toContain('macElectron && "box-content pt-10"')
  })
})

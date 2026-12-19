import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return db
}

// The app's default database, swapped for a fresh in-memory one per test
const current = vi.hoisted(() => ({ db: null as null | ReturnType<typeof openTestDb> }))

vi.mock("@/db", () => ({
  get db() {
    current.db ??= openTestDb()
    return current.db
  },
  DATA_DIR: "",
  DB_PATH: ":memory:",
}))

const { HarnessInstallCard, readableInstallError } =
  await import("@/components/ghost/harness-install-card")
const { Composer, composerModelGroups } = await import("@/components/thread/composer")
const { effortProviderOptions } = await import("@/lib/agent/runtime")
const { POST } = await import("@/app/api/threads/[threadId]/turn/route")
const { DEFAULT_EFFORT, HARNESS_INSTALL_INFO, isEffortLevel } =
  await import("@/lib/harnesses/models")
const { getProviderMeta } = await import("@/lib/providers/catalog")
const { findPrice } = await import("@/lib/providers/pricing")

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")

describe("HarnessInstallCard", () => {
  for (const harness of ["agy", "claude"] as const) {
    it(`offers to install ${harness} with copy command and setup guide`, () => {
      const info = HARNESS_INSTALL_INFO[harness]
      const html = renderToStaticMarkup(
        React.createElement(HarnessInstallCard, {
          harness,
          modelLabel: harness === "agy" ? "Gemini 4 Neon" : "Claude Opus 5.5",
          onInstalled: () => {},
          onDismiss: () => {},
        })
      )
      expect(html).toContain(
        harness === "agy"
          ? "Install Antigravity to use Gemini 4 Neon"
          : "Install Claude Code to use Claude Opus 5.5"
      )
      expect(html).toContain(`Install ${info.name}</button>`)
      expect(html).toContain(`<code class="font-mono">${info.binary}</code>`)
      expect(html).toContain("Copy command")
      expect(html).toContain(`href="${info.docsUrl}"`)
      expect(html).toContain("Setup guide")
      expect(html).toContain('aria-label="Dismiss"')
      expect(html).toContain("rounded-2xl")
    })
  }

  it("turns installer failures into one readable line", () => {
    expect(
      readableInstallError("curl: (6) Could not resolve host\n    at spawn (x.js:1)")
    ).toBe("curl: (6) Could not resolve host")
    expect(readableInstallError(null)).toBe("The installer didn't finish.")
  })
})

describe("Composer model & effort selectors", () => {
  it("renders the model and effort selectors inside the input box", () => {
    const html = renderToStaticMarkup(
      React.createElement(Composer, {
        placeholder: "Message Scout",
        busy: false,
        onSend: () => {},
        onStop: () => {},
        draftKey: "t1",
        selectedModel: "harness:agy/gemini-4-neon-medium",
        onModelChange: () => {},
        effort: "high",
        onEffortChange: () => {},
        harnesses: { claude: true, agy: false },
      })
    )
    expect(html).toContain('aria-label="Select model"')
    expect(html).toContain("Gemini 4 Neon")
    expect(html).toContain('aria-label="Select effort"')
    expect(html).toContain("Effort: High")
  })

  it("shows Extra high on the effort chip for xhigh", () => {
    const html = renderToStaticMarkup(
      React.createElement(Composer, {
        placeholder: "Message Scout",
        busy: false,
        onSend: () => {},
        onStop: () => {},
        draftKey: "t1",
        selectedModel: "harness:claude/claude-fable-5-2",
        onModelChange: () => {},
        effort: "xhigh",
        onEffortChange: () => {},
        harnesses: { claude: true, agy: true },
      })
    )
    expect(html).toContain("Fable 5.2")
    expect(html).toContain("Effort: Extra high")
  })

  it("hides the selectors when the caller doesn't handle them", () => {
    const html = renderToStaticMarkup(
      React.createElement(Composer, {
        placeholder: "Message Scout",
        busy: false,
        onSend: () => {},
        onStop: () => {},
        draftKey: "t1",
      })
    )
    expect(html).not.toContain("Select model")
    expect(html).not.toContain("Select effort")
  })

  it("keeps the toolbar order: Create → voice call → Dictate → Send", () => {
    const source = read("components/thread/composer.tsx")
    const order = [
      "<CreateMenu",
      'aria-label="Start voice call"',
      '"Dictate"',
      "<SlingshotSend",
    ]
    const positions = order.map((needle) => source.indexOf(needle))
    expect(positions.every((index) => index >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(source).toContain('aria-label="Select model"')
    expect(source).toContain('aria-label="Select effort"')
  })

  it("opens the model and effort menus above the composer on a solid surface", () => {
    const source = read("components/thread/composer.tsx")
    for (const name of ["function ModelSelect", "function EffortSelect"]) {
      const start = source.indexOf(name)
      expect(start).toBeGreaterThanOrEqual(0)
      const content =
        source.slice(start).match(/<DropdownMenuContent[\s\S]*?>/)?.[0] ?? ""
      expect(content).toContain('side="top"')
      expect(content).toContain("sideOffset={8}")
      expect(content).toContain("bg-popover")
      expect(content).toContain("border-border")
    }
  })

  it("groups Claude Code, Antigravity and configured providers, flagging missing CLIs", () => {
    const groups = composerModelGroups({ claude: false, agy: true }, [
      { id: "openai", name: "OpenAI", configured: true, suggested: ["gpt-6-luna"] },
      { id: "groq", name: "Groq", configured: false, suggested: ["llama"] },
    ])
    expect(groups.map((group) => group.label)).toEqual([
      "Claude Code",
      "Antigravity",
      "Configured Providers",
    ])
    expect(groups[0].items.every((item) => item.install)).toBe(true)
    expect(groups[1].items.some((item) => item.install)).toBe(false)
    expect(groups[2].items.map((item) => item.spec)).toEqual(["openai/gpt-6-luna"])
    expect(composerModelGroups()).toHaveLength(2)
  })

  it("starts the Claude Code group with Claude Fable 5.2", () => {
    const [claude] = composerModelGroups({ claude: true, agy: true })
    expect(claude.label).toBe("Claude Code")
    expect(claude.items[0].spec).toBe("harness:claude/claude-fable-5-2")
  })

  it("keeps the model and effort pill classes standardized on shadcn tokens", () => {
    const source = read("components/thread/composer.tsx")
    expect(source).toContain(
      'const TOOLBAR_PILL =\n  "flex h-8 shrink-0 items-center gap-1 rounded-full bg-secondary px-2.5 text-[12px] transition-colors hover:bg-secondary/80"'
    )
    expect(source).toContain('className={cn(TOOLBAR_PILL, "max-w-48 text-foreground")}')
    expect(source).toContain(
      'className={cn(TOOLBAR_PILL, "text-muted-foreground hover:text-foreground")}'
    )
  })
})

describe("effortProviderOptions", () => {
  it("maps effort only for providers whose models take it", () => {
    expect(effortProviderOptions("openai/gpt-6-luna", "max")).toEqual({
      providerOptions: { openai: { reasoningEffort: "high" } },
    })
    expect(effortProviderOptions("anthropic/claude-opus-5-5", "low")).toEqual({
      providerOptions: { anthropic: { effort: "low" } },
    })
    expect(effortProviderOptions("openai/gpt-4o", "high")).toEqual({})
    expect(effortProviderOptions("groq/llama-3", "high")).toEqual({})
    expect(effortProviderOptions("openai/gpt-6-luna", null)).toEqual({})
  })

  it("maps xhigh to high for providers without an xhigh setting", () => {
    expect(effortProviderOptions("openai/gpt-6-luna", "xhigh")).toEqual({
      providerOptions: { openai: { reasoningEffort: "high" } },
    })
    expect(effortProviderOptions("anthropic/claude-opus-5-5", "xhigh")).toEqual({
      providerOptions: { anthropic: { effort: "high" } },
    })
  })

  it("sends effort to Claude Fable 5.2 on the Anthropic API", () => {
    expect(effortProviderOptions("anthropic/claude-fable-5-2", "low")).toEqual({
      providerOptions: { anthropic: { effort: "low" } },
    })
  })
})

describe("POST /api/threads/[threadId]/turn", () => {
  let threadId: string

  beforeEach(() => {
    current.db = openTestDb()
    const agent = current.db
      .insert(schema.agents)
      .values({ name: "Scout", role: "Triage" })
      .returning()
      .get()
    threadId = current.db
      .insert(schema.threads)
      .values({ agentId: agent.id })
      .returning()
      .get().id
    vi.stubEnv("GHOST_SIMULATE_MISSING_HARNESSES", "agy,claude")
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const turn = (body: Record<string, unknown>) =>
    POST(
      new Request(`http://localhost/api/threads/${threadId}/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: { id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] },
          ...body,
        }),
      }),
      { params: Promise.resolve({ threadId }) }
    )

  for (const [harness, model] of [
    ["agy", "harness:agy/gemini-4-neon-medium"],
    ["claude", "harness:claude/claude-opus-5-5"],
  ] as const) {
    it(`answers 428 with missingHarness "${harness}" when its CLI is missing`, async () => {
      const response = await turn({ model, effort: "high" })
      expect(response.status).toBe(428)
      expect(await response.json()).toEqual({
        error: `The \`${harness}\` CLI isn't installed.`,
        missingHarness: harness,
      })
      // Nothing was saved for a turn that never started
      expect(current.db!.select().from(schema.messages).all()).toHaveLength(0)
    })

    it(`answers 428 with signInHarness "${harness}" when its CLI is signed out`, async () => {
      vi.stubEnv("GHOST_SIMULATE_MISSING_HARNESSES", "")
      vi.stubEnv("GHOST_SIMULATE_SIGNED_OUT_HARNESSES", "claude,agy")
      const response = await turn({ model, effort: "high" })
      expect(response.status).toBe(428)
      const body = (await response.json()) as Record<string, unknown>
      expect(body).toEqual({
        error: `Sign in to ${HARNESS_INSTALL_INFO[harness].name} to continue.`,
        signInHarness: harness,
      })
      expect(Object.keys(body).sort()).toEqual(["error", "signInHarness"])
      // Nothing was saved for a turn that never started
      expect(current.db!.select().from(schema.messages).all()).toHaveLength(0)
    })

    it(`prefers missingHarness over signInHarness for "${harness}" when both env vars are set`, async () => {
      vi.stubEnv("GHOST_SIMULATE_MISSING_HARNESSES", "claude,agy")
      vi.stubEnv("GHOST_SIMULATE_SIGNED_OUT_HARNESSES", "claude,agy")
      const response = await turn({ model, effort: "high" })
      expect(response.status).toBe(428)
      expect(await response.json()).toEqual({
        error: `The \`${harness}\` CLI isn't installed.`,
        missingHarness: harness,
      })
      expect(current.db!.select().from(schema.messages).all()).toHaveLength(0)
    })
  }

  it("accepts the xhigh effort level", async () => {
    // Past validation: the simulated missing CLI answers, not a 400
    const response = await turn({
      model: "harness:claude/claude-fable-5-2",
      effort: "xhigh",
    })
    expect(response.status).toBe(428)
    expect((await response.json()).missingHarness).toBe("claude")
  })

  it("rejects an unknown effort level", async () => {
    const response = await turn({ model: "harness:claude", effort: "extreme" })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Malformed message." })
  })
})

describe("ThreadView wiring", () => {
  const source = read("components/thread/thread-view.tsx")

  it("sends the model and effort with each turn and remembers them per bot", () => {
    expect(source).toContain("model: body?.model")
    expect(source).toContain("effort: body?.effort")
    expect(source).toContain("`ghost:model:${choiceKey}`")
    expect(source).toContain("`ghost:effort:${choiceKey}`")
  })

  it("restores a saved xhigh effort and falls back to medium for unknown values", () => {
    expect(source).toContain("isEffortLevel(savedEffort) ? savedEffort : DEFAULT_EFFORT")
    expect(isEffortLevel("xhigh")).toBe(true)
    expect(isEffortLevel("extreme")).toBe(false)
    expect(DEFAULT_EFFORT).toBe("medium")
  })

  it("shows the install card for a missing CLI and opens Issues from task cards", () => {
    expect(source).toContain("<HarnessInstallCard")
    expect(source).toContain('fetch("/api/harnesses")')
    expect(source).toContain("window.addEventListener(OPEN_ISSUES_EVENT")
  })
})

describe("tsconfig", () => {
  it("leaves build output out of the typecheck", () => {
    const exclude = JSON.parse(read("tsconfig.json")).exclude as string[]
    expect(exclude).toEqual(expect.arrayContaining(["dist", "build"]))
  })
})

describe("Claude Fable 5.2 on the Anthropic API", () => {
  it("is first in the Anthropic suggested models", () => {
    expect(getProviderMeta("anthropic")?.suggested).toEqual([
      "claude-fable-5-2",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ])
  })

  it("has no price yet, rather than borrowing an older Fable's", () => {
    expect(findPrice("anthropic/claude-fable-5-2")).toBeNull()
  })
})

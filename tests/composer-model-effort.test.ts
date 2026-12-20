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
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))

const { HarnessInstallCard, readableInstallError } =
  await import("@/components/ghost/harness-install-card")
const { Composer } = await import("@/components/thread/composer")
const {
  BOT_MODEL_OPTIONS,
  OPENROUTER_CUSTOM_VALUE,
  botModelChoices,
  botModelOf,
  botModelSpec,
  buildBotInput,
  canSubmitBot,
  initialBotModelSpec,
  isValidBotModelSpec,
  normalizeOpenRouterSpec,
  supportsEffort,
} = await import("@/components/dialogs/agent-dialog")
const { createAgent, updateAgent } = await import("@/actions/agents")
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
      expect(html).toContain("rounded-[20px]")
    })
  }

  it("turns installer failures into one readable line", () => {
    expect(
      readableInstallError("curl: (6) Could not resolve host\n    at spawn (x.js:1)")
    ).toBe("curl: (6) Could not resolve host")
    expect(readableInstallError(null)).toBe("The installer didn't finish.")
  })
})

describe("Composer stays clean without model/effort pickers", () => {
  it("renders no model or effort selector inside the chat input bar", () => {
    const html = renderToStaticMarkup(
      React.createElement(Composer, {
        placeholder: "Message Scout",
        busy: false,
        onSend: () => {},
        onStop: () => {},
        draftKey: "t1",
      })
    )
    expect(html).not.toContain('aria-label="Select model"')
    expect(html).not.toContain('aria-label="Select effort"')
    expect(html).not.toContain("Effort:")
  })

  it("removes ModelSelect and EffortSelect from composer.tsx while keeping toolbar order", () => {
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
    expect(source).not.toContain('aria-label="Select model"')
    expect(source).not.toContain('aria-label="Select effort"')
    expect(source).not.toContain("function ModelSelect")
    expect(source).not.toContain("function EffortSelect")
  })
})

describe("AgentDialog model, effort & API provider picker", () => {
  it("supports Claude CLI, Gemini CLI, Gemini API, and OpenRouter API", () => {
    expect(BOT_MODEL_OPTIONS.map((o) => o.id)).toEqual([
      "claude",
      "agy",
      "google",
      "openrouter",
    ])
    expect(botModelSpec("claude")).toBe("harness:claude/claude-opus-5-5")
    expect(botModelSpec("agy")).toBe("harness:agy/gemini-4-neon-medium")
    expect(botModelSpec("google")).toBe("google/gemini-2.5-flash")
    expect(botModelSpec("openrouter")).toBe("openrouter/anthropic/claude-sonnet-4.5")
  })

  it("maps stored model specs to the right provider", () => {
    expect(botModelOf(null)).toBe("claude")
    expect(botModelOf("harness:claude/claude-fable-5-2")).toBe("claude")
    expect(botModelOf("harness:agy/gemini-4-neon-medium")).toBe("agy")
    expect(botModelOf("google/gemini-2.5-pro")).toBe("google")
    expect(botModelOf("openrouter/meta-llama/llama-4-maverick")).toBe("openrouter")
  })

  it("lists Claude CLI models starting with Claude Fable 5.2 and Gemini CLI models", () => {
    const claude = botModelChoices("claude")
    expect(claude[0].spec).toBe("harness:claude/claude-fable-5-2")
    expect(claude.map((m) => m.spec)).toContain("harness:claude/claude-opus-5-5")

    const agy = botModelChoices("agy")
    expect(agy.map((m) => m.spec)).toEqual([
      "harness:agy/gemini-4-neon-medium",
      "harness:agy/gemini-4-carbon-medium",
      "harness:agy/gemini-4-hydrogen-medium",
    ])
  })

  it("lists direct Gemini API models and OpenRouter presets from catalog.ts", () => {
    const google = botModelChoices("google")
    expect(google.map((m) => m.spec)).toEqual(
      expect.arrayContaining(["google/gemini-2.5-flash", "google/gemini-2.5-pro"])
    )

    const openrouter = botModelChoices("openrouter")
    expect(openrouter.length).toBeGreaterThan(0)
    expect(openrouter.every((m) => m.spec.startsWith("openrouter/"))).toBe(true)
  })

  it("normalizes and validates OpenRouter custom model IDs", () => {
    expect(normalizeOpenRouterSpec("anthropic/claude-sonnet-4.5")).toBe(
      "openrouter/anthropic/claude-sonnet-4.5"
    )
    expect(normalizeOpenRouterSpec("openrouter/x-ai/grok-4")).toBe(
      "openrouter/x-ai/grok-4"
    )
    expect(normalizeOpenRouterSpec("   ")).toBe("")

    expect(isValidBotModelSpec("openrouter/x-ai/grok-4")).toBe(true)
    expect(isValidBotModelSpec("google/gemini-2.5-pro")).toBe(true)
    expect(isValidBotModelSpec("harness:agy/gemini-4-neon-medium")).toBe(true)
    expect(isValidBotModelSpec("")).toBe(false)
    expect(isValidBotModelSpec("openrouter/")).toBe(false)
    expect(isValidBotModelSpec("openrouter/bad model")).toBe(false)

    expect(canSubmitBot("Nova", "openrouter/x-ai/grok-4")).toBe(true)
    expect(canSubmitBot("Nova", "")).toBe(false)
    expect(OPENROUTER_CUSTOM_VALUE).toBe("__custom__")
  })

  it("enables effort selection for Claude CLI and Gemini CLI only", () => {
    expect(supportsEffort("claude")).toBe(true)
    expect(supportsEffort("agy")).toBe(true)
    expect(supportsEffort("google")).toBe(false)
    expect(supportsEffort("openrouter")).toBe(false)
  })

  it("builds payloads for all four providers including effort and permissions", () => {
    expect(
      buildBotInput({
        name: "Claude Bot",
        model: "claude",
        modelSpec: "harness:claude/claude-fable-5-2",
        effort: "xhigh",
        voice: "Female · English",
        avatarUrl: null,
        permissionMode: "acceptEdits",
      })
    ).toMatchObject({
      model: "harness:claude/claude-fable-5-2",
      effort: "xhigh",
      permissionMode: "acceptEdits",
    })

    const agyInput = buildBotInput({
      name: "Gemini CLI Bot",
      model: "agy",
      modelSpec: "harness:agy/gemini-4-hydrogen-medium",
      effort: "high",
      voice: "Female · English",
      avatarUrl: null,
      permissionMode: "default",
    })
    expect(agyInput).toMatchObject({
      model: "harness:agy/gemini-4-hydrogen-medium",
      effort: "high",
    })
    expect(agyInput).not.toHaveProperty("permissionMode")

    const googleInput = buildBotInput({
      name: "Gemini API Bot",
      model: "google",
      modelSpec: "google/gemini-2.5-pro",
      voice: "Female · English",
      avatarUrl: null,
      permissionMode: "auto",
    })
    expect(googleInput).toMatchObject({
      model: "google/gemini-2.5-pro",
      effort: "medium",
    })
    expect(googleInput).not.toHaveProperty("permissionMode")

    const openRouterInput = buildBotInput({
      name: "OpenRouter Bot",
      model: "openrouter",
      modelSpec: "x-ai/grok-4",
      voice: "Female · English",
      avatarUrl: null,
      permissionMode: "auto",
    })
    expect(openRouterInput).toMatchObject({
      model: "openrouter/x-ai/grok-4",
      effort: "medium",
    })
    expect(openRouterInput).not.toHaveProperty("permissionMode")
  })

  it("resolves initial model spec for existing agents cleanly", () => {
    expect(initialBotModelSpec(undefined)).toBe("harness:claude/claude-opus-5-5")
    expect(initialBotModelSpec({ model: "harness:claude" } as never)).toBe(
      "harness:claude/claude-opus-5-5"
    )
    expect(initialBotModelSpec({ model: "harness:agy" } as never)).toBe(
      "harness:agy/gemini-4-neon-medium"
    )
    expect(initialBotModelSpec({ model: "google/gemini-2.5-pro" } as never)).toBe(
      "google/gemini-2.5-pro"
    )
    expect(
      initialBotModelSpec({ model: "openrouter/meta-llama/llama-4-maverick" } as never)
    ).toBe("openrouter/meta-llama/llama-4-maverick")
  })

  it("renders Provider, Model, Effort, Voice, Permissions and OpenRouter custom ID in Ghost Quiet palette", () => {
    const source = read("components/dialogs/agent-dialog.tsx")
    expect(source).toContain('aria-label="Provider"')
    expect(source).toContain('aria-label="Model"')
    expect(source).toContain('aria-label="Effort"')
    expect(source).toContain('aria-label="Voice"')
    expect(source).toContain('aria-label="Permissions"')
    expect(source).toContain('aria-label="OpenRouter model ID"')
    expect(source).toContain("bg-[#141416]")
    expect(source).toContain("bg-[#1A1A1D]")
    expect(source).toContain("bg-[#272729]")
    expect(source).toContain("text-[#F2F2F3]")
    expect(source).toContain("text-[#9A9AA0]")
    expect(source).toContain("text-[#0E0E10]")
  })

  it("persists model and effort when creating and updating a bot in SQLite", async () => {
    current.db = openTestDb()
    const { agent: created } = await createAgent(
      buildBotInput({
        name: "Scout",
        model: "agy",
        modelSpec: "harness:agy/gemini-4-neon-medium",
        effort: "xhigh",
        voice: "Female · English",
        avatarUrl: null,
        permissionMode: "auto",
      })
    )
    expect(created.model).toBe("harness:agy/gemini-4-neon-medium")
    expect(created.effort).toBe("xhigh")

    const updated = await updateAgent(
      created.id,
      buildBotInput({
        name: "Scout",
        model: "google",
        modelSpec: "google/gemini-2.5-pro",
        effort: "high",
        voice: "Female · English",
        avatarUrl: null,
        permissionMode: "auto",
      })
    )
    expect(updated.model).toBe("google/gemini-2.5-pro")
    expect(updated.effort).toBe("high")

    const openRouterUpdated = await updateAgent(
      created.id,
      buildBotInput({
        name: "Scout",
        model: "openrouter",
        modelSpec: "anthropic/claude-sonnet-4.5",
        voice: "Female · English",
        avatarUrl: null,
        permissionMode: "auto",
      })
    )
    expect(openRouterUpdated.model).toBe("openrouter/anthropic/claude-sonnet-4.5")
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

  it("sends the bot's model and effort with each turn without composer pickers", () => {
    expect(source).toContain("model: body?.model")
    expect(source).toContain("effort: body?.effort")
    expect(source).toContain("liveAgent?.model ?? addressee?.model")
    expect(source).toContain("liveAgent?.effort ?? addressee?.effort")
    expect(source).not.toContain("onModelChange=")
    expect(source).not.toContain("onEffortChange=")
  })

  it("validates effort levels and falls back to medium for unknown values", () => {
    expect(source).toContain("isEffortLevel(rawEffort) ? rawEffort : DEFAULT_EFFORT")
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

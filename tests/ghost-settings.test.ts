import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  DB_PATH: ":memory:",
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("@/actions/memory", () => ({
  listMemories: vi.fn(async () => []),
  addMemory: vi.fn(async () => []),
  deleteMemory: vi.fn(async () => []),
  listSharedMemory: vi.fn(async () => []),
  addSharedMemory: vi.fn(async () => []),
  deleteSharedMemory: vi.fn(async () => []),
}))
vi.mock("@/actions/threads", () => ({
  clearAllThreads: vi.fn(async () => ({ removed: 0 })),
}))

const { getGhostSettings, saveSettings } = await import("@/actions/settings")
const { getProviderCredentials, isProviderConfigured } =
  await import("@/lib/providers/registry")
const {
  CALL_LANGUAGE_OPTIONS,
  GHOST_LANGUAGES,
  GHOST_SHORTCUTS,
  SETTINGS_SECTIONS,
  STT_PROVIDER_OPTIONS,
  VOICE_OPTIONS,
} = await import("@/components/settings/settings-form")

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")

// Keys a sourced .ghost/env.sh may export; isolated so results never depend on the shell
const ISOLATED_ENV = [
  "OPENROUTER_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "GEMINI_API_KEY",
  "ELEVENLABS_API_KEY",
  "GROQ_API_KEY",
  "OPENAI_API_KEY",
  "XAI_API_KEY",
  "SPOTIFY_CLIENT_ID",
] as const
let savedEnv: Partial<Record<(typeof ISOLATED_ENV)[number], string>> = {}

beforeEach(() => {
  savedEnv = {}
  for (const name of ISOLATED_ENV) {
    if (process.env[name] !== undefined) savedEnv[name] = process.env[name]
    delete process.env[name]
  }
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn?.sqlite.close()
  current.conn = null
  for (const name of ISOLATED_ENV) {
    if (savedEnv[name] === undefined) delete process.env[name]
    else process.env[name] = savedEnv[name]
  }
})

describe("Ghost Settings structure & design rules", () => {
  const form = read("components/settings/settings-form.tsx")
  const codingAgents = read("components/settings/coding-agents.tsx")
  const page = read("app/(workspace)/settings/page.tsx")

  it("exposes all 7 Ghost settings sections in exact order", () => {
    expect(SETTINGS_SECTIONS.map((s) => s.label)).toEqual([
      "General",
      "Bots",
      "Voice",
      "Music",
      "Usage",
      "Shortcuts",
      "About",
    ])
  })

  it("never renders Apple Music anywhere in the settings page or form", () => {
    expect(form).not.toMatch(/apple\s*music/i)
    expect(page).not.toMatch(/apple\s*music/i)
  })

  it("includes Coding agents, Spotify, and Clear all threads in General", () => {
    expect(form).toContain("Open Ghost at login")
    expect(form).not.toMatch(/desktop bot|keep a bot|GPT-chan|Verdia/i)
    expect(form).toContain("Return sends the message")
    expect(form).toContain("Show the to-do list")
    expect(form).toContain("Compact the context automatically")
    expect(form).toContain("<CodingAgentsSection")
    expect(codingAgents).toContain("Coding agents")
    expect(codingAgents).toContain("bg-[#2563EB]")
    expect(codingAgents).toContain("hover:bg-[#1D4ED8]")
    expect(form).toContain("Spotify")
    expect(form).toContain("Clear all threads")
    expect(form).toContain("clearAllThreads")
  })

  it("wires Spotify Connect / Disconnect to the PKCE auth and control routes", () => {
    expect(form).toContain('fetch("/api/spotify/auth"')
    expect(form).toContain('fetch("/api/spotify/control"')
    expect(form).toContain('JSON.stringify({ action: "disconnect" })')
    expect(form.match(/<SpotifyConnectionRow /g)).toHaveLength(2)
    expect(form).not.toContain('"ghost.spotify_connected": ghost.music.spotifyConnected')
  })

  it("wires Bots section to Edit Bot modal and 2-level Ghost memory", () => {
    expect(form).toContain("openAgentDialog({ agent })")
    expect(form).toContain("Ghost-shared memory")
    expect(form).toContain("Bot-private memory")
    expect(form).toContain("addSharedMemory")
    expect(form).toContain("deleteSharedMemory")
    expect(form).toContain("addMemory")
    expect(form).toContain("deleteMemory")
  })

  it("wires Usage Manage plan button to openPlansDialog() and lists Google Gemini & OpenRouter API keys", () => {
    expect(form).toContain("Manage plan")
    expect(form).toContain("openPlansDialog()")
    expect(form).toContain("Google Gemini API key")
    expect(form).toContain("OpenRouter API key")
    expect(form).toContain('aria-label="Google Gemini API key"')
    expect(form).toContain("google_api_key")
  })

  it("uses Ghost 232px #141416 left nav, 680px right column, and zero blue accents", () => {
    expect(form).toContain("w-[232px]")
    expect(form).toContain("bg-[#141416]")
    expect(form).toContain("max-w-[680px]")
    expect(form).toContain("rounded-[16px]")
    expect(form).toContain("bg-[#1A1A1D]")
    expect(form).toContain("h-[22px] w-[36px]")
    expect(form).not.toMatch(/sky-|blue-|indigo-|cyan-/)
  })

  it("shows only Open Ghost at login and Language under App", () => {
    const app = form.slice(form.indexOf('<SettingsGroup title="App">'))
    const group = app.slice(0, app.indexOf("</SettingsGroup>"))
    const rows = [...group.matchAll(/<SettingsRow\s+title="([^"]+)"/g)].map((m) => m[1])
    expect(rows).toEqual(["Open Ghost at login", "Language"])
  })

  it("provides the exact Ghost dropdown options and shortcuts", () => {
    expect(GHOST_LANGUAGES).toEqual(["English", "Russian"])
    expect(VOICE_OPTIONS).toEqual([
      "Female · English",
      "Female · Russian",
      "Male · English",
      "Male · Russian",
    ])
    expect(CALL_LANGUAGE_OPTIONS).toEqual(["Auto", "English", "Russian", "Ukrainian"])
    expect(STT_PROVIDER_OPTIONS).toEqual([
      "Local (Whisper Medium)",
      "Groq (whisper-large-v3)",
      "Groq Turbo (whisper-large-v3-turbo)",
      "OpenAI (gpt-4o-transcribe)",
      "Grok Streaming (grok-voice-transcribe-2.0)",
    ])
    expect(GHOST_SHORTCUTS.length).toBeGreaterThanOrEqual(4)
  })
})

describe("Ghost Settings persistence (actions/settings.ts)", () => {
  it("returns sensible defaults when no settings have been saved yet", async () => {
    const initial = await getGhostSettings()
    expect(initial).toEqual({
      general: {
        openAtLogin: true,
        language: "English",
        returnSends: true,
        showTodoList: true,
        autoCompact: true,
      },
      voice: {
        elevenLabsApiKey: { set: false, masked: null },
        defaultVoice: "Female · English",
        elevenLabsVoiceId: "",
        callLanguage: "Auto",
        sttProvider: "local",
        sttModel: "",
        groqApiKey: { set: false, masked: null },
        openaiApiKey: { set: false, masked: null },
        xaiApiKey: { set: false, masked: null },
      },
      music: {
        spotifyClientId: "",
        spotifyConnected: false,
      },
      usage: {
        openRouterApiKey: { set: false, masked: null },
        googleApiKey: { set: false, masked: null },
      },
    })
  })

  it("persists and reloads General preference toggles and dropdowns", async () => {
    await saveSettings({
      "ghost.open_at_login": "off",
      "ghost.language": "Russian",
      "ghost.return_sends": "off",
      "ghost.show_todo_list": "off",
      "ghost.auto_compact": "on",
    })

    const loaded = await getGhostSettings()
    expect(loaded.general).toEqual({
      openAtLogin: false,
      language: "Russian",
      returnSends: false,
      showTodoList: false,
      autoCompact: true,
    })
  })

  it("persists Voice settings and masks the ElevenLabs API key", async () => {
    const rawKey = "sk_elevenlabs_secret_987654321"
    await saveSettings({
      elevenlabs_api_key: rawKey,
      "ghost.default_voice": "Male · Russian",
      elevenlabs_voice_id: "21m00Tcm4TlvDq8ikWAM",
      "ghost.call_language": "Russian",
    })

    const loaded = await getGhostSettings()
    expect(loaded.voice.elevenLabsApiKey.set).toBe(true)
    expect(loaded.voice.elevenLabsApiKey.masked).toBe("sk_…4321")
    expect(loaded.voice.elevenLabsApiKey.masked).not.toContain(rawKey)
    expect(loaded.voice.defaultVoice).toBe("Male · Russian")
    expect(loaded.voice.elevenLabsVoiceId).toBe("21m00Tcm4TlvDq8ikWAM")
    expect(loaded.voice.callLanguage).toBe("Russian")

    await saveSettings({ elevenlabs_api_key: null, elevenlabs_voice_id: null })
    const cleared = await getGhostSettings()
    expect(cleared.voice.elevenLabsApiKey).toEqual({ set: false, masked: null })
    expect(cleared.voice.elevenLabsVoiceId).toBe("")
  })

  it("persists Cloud STT provider, model, masked API keys, and Ukrainian language", async () => {
    const groqRaw = "gsk_supersecret_groq_key_1234"
    const openaiRaw = "sk-proj-openai-secret-5678"
    const xaiRaw = "xai-supersecret-grok-key-9012"
    await saveSettings({
      "ghost.stt_provider": "groq",
      "ghost.stt_model": "whisper-large-v3-turbo",
      groq_api_key: groqRaw,
      openai_api_key: openaiRaw,
      xai_api_key: xaiRaw,
      "ghost.call_language": "Ukrainian",
    })

    const loaded = await getGhostSettings()
    expect(loaded.voice.sttProvider).toBe("groq")
    expect(loaded.voice.sttModel).toBe("whisper-large-v3-turbo")
    expect(loaded.voice.callLanguage).toBe("Ukrainian")
    expect(loaded.voice.groqApiKey).toEqual({ set: true, masked: "gsk…1234" })
    expect(loaded.voice.groqApiKey.masked).not.toContain(groqRaw)
    expect(loaded.voice.openaiApiKey).toEqual({ set: true, masked: "sk-…5678" })
    expect(loaded.voice.openaiApiKey.masked).not.toContain(openaiRaw)
    expect(loaded.voice.xaiApiKey).toEqual({ set: true, masked: "xai…9012" })
    expect(loaded.voice.xaiApiKey.masked).not.toContain(xaiRaw)

    await saveSettings({
      "ghost.stt_provider": "xai",
      "ghost.stt_model": "grok-voice-transcribe-2.0",
    })
    const xaiLoaded = await getGhostSettings()
    expect(xaiLoaded.voice.sttProvider).toBe("xai")
    expect(xaiLoaded.voice.sttModel).toBe("grok-voice-transcribe-2.0")
    expect(xaiLoaded.voice.xaiApiKey).toEqual({ set: true, masked: "xai…9012" })

    await saveSettings({
      "ghost.stt_provider": "local",
      "ghost.stt_model": null,
      groq_api_key: null,
      openai_api_key: null,
      xai_api_key: null,
    })
    const cleared = await getGhostSettings()
    expect(cleared.voice.sttProvider).toBe("local")
    expect(cleared.voice.sttModel).toBe("")
    expect(cleared.voice.groqApiKey).toEqual({ set: false, masked: null })
    expect(cleared.voice.openaiApiKey).toEqual({ set: false, masked: null })
    expect(cleared.voice.xaiApiKey).toEqual({ set: false, masked: null })
  })

  it("persists Music Spotify Client ID and connection state", async () => {
    await saveSettings({
      spotify_client_id: "spotify-client-abc123",
      "ghost.spotify_connected": "on",
    })

    const loaded = await getGhostSettings()
    expect(loaded.music).toEqual({
      spotifyClientId: "spotify-client-abc123",
      spotifyConnected: true,
    })
  })

  it("persists Usage OpenRouter API key and masks it on read", async () => {
    const rawKey = "sk-or-v1-supersecretkey9999"
    await saveSettings({ openrouter_api_key: rawKey })

    const loaded = await getGhostSettings()
    expect(loaded.usage.openRouterApiKey.set).toBe(true)
    expect(loaded.usage.openRouterApiKey.masked).toBe("sk-…9999")
    expect(loaded.usage.openRouterApiKey.masked).not.toContain(rawKey)

    await saveSettings({ openrouter_api_key: null })
    const cleared = await getGhostSettings()
    expect(cleared.usage.openRouterApiKey).toEqual({ set: false, masked: null })
  })

  it("persists Usage Google Gemini API key, masks it on read, and falls back to env vars", async () => {
    expect(isProviderConfigured("google")).toBe(false)
    expect(getProviderCredentials("google").apiKey).toBeUndefined()

    // GEMINI_API_KEY fallback when GOOGLE_GENERATIVE_AI_API_KEY is unset
    process.env.GEMINI_API_KEY = "AIzaSyGeminiEnvFallback1111"
    expect(isProviderConfigured("google")).toBe(true)
    expect(getProviderCredentials("google").apiKey).toBe("AIzaSyGeminiEnvFallback1111")
    const fromGeminiEnv = await getGhostSettings()
    expect(fromGeminiEnv.usage.googleApiKey).toEqual({
      set: true,
      masked: "AIz…1111",
    })

    // GOOGLE_GENERATIVE_AI_API_KEY takes precedence over GEMINI_API_KEY
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "AIzaSyGoogleGenAiEnv2222"
    expect(getProviderCredentials("google").apiKey).toBe("AIzaSyGoogleGenAiEnv2222")
    const fromGoogleEnv = await getGhostSettings()
    expect(fromGoogleEnv.usage.googleApiKey).toEqual({
      set: true,
      masked: "AIz…2222",
    })

    // Saved DB google_api_key takes precedence over env vars and is masked
    const rawKey = "AIzaSySavedInSettings3333"
    await saveSettings({ google_api_key: rawKey })
    expect(getProviderCredentials("google").apiKey).toBe(rawKey)
    const loaded = await getGhostSettings()
    expect(loaded.usage.googleApiKey.set).toBe(true)
    expect(loaded.usage.googleApiKey.masked).toBe("AIz…3333")
    expect(loaded.usage.googleApiKey.masked).not.toContain(rawKey)

    // Clearing google_api_key removes the DB key; with env cleared it is unset
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY
    delete process.env.GEMINI_API_KEY
    await saveSettings({ google_api_key: null })
    const cleared = await getGhostSettings()
    expect(cleared.usage.googleApiKey).toEqual({ set: false, masked: null })
    expect(isProviderConfigured("google")).toBe(false)
    expect(getProviderCredentials("google").apiKey).toBeUndefined()
  })

  it("rejects invalid toggle, enum, and unknown setting keys", async () => {
    await expect(saveSettings({ "ghost.open_at_login": "maybe" })).rejects.toThrow(
      /either on or off/
    )
    await expect(saveSettings({ "ghost.language": "Klingon" })).rejects.toThrow(
      /Invalid value/
    )
    await expect(saveSettings({ "not.a.real.setting": "1" })).rejects.toThrow(
      /Unknown setting/
    )
  })

  it("rejects the removed desktop pet keys as unknown settings", async () => {
    await expect(saveSettings({ "ghost.desktop_bot": "Verdia" })).rejects.toThrow(
      /Unknown setting/
    )
    await expect(saveSettings({ "ghost.keep_bot_on_desktop": "on" })).rejects.toThrow(
      /Unknown setting/
    )
  })

  it("loads a data folder that still stores the legacy desktop pet rows", async () => {
    const { db } = current.conn!
    const legacy = [
      { key: "ghost.keep_bot_on_desktop", value: "off", updatedAt: new Date() },
      { key: "ghost.desktop_bot", value: "Verdia", updatedAt: new Date() },
    ]
    db.insert(schema.settings).values(legacy).run()

    const loaded = await getGhostSettings()
    expect(Object.keys(loaded.general).sort()).toEqual(
      ["autoCompact", "language", "openAtLogin", "returnSends", "showTodoList"].sort()
    )
    expect(JSON.stringify(loaded)).not.toMatch(/desktop|Verdia/i)

    const rows = db.select().from(schema.settings).all()
    expect(rows.map((row) => [row.key, row.value])).toEqual(
      expect.arrayContaining([
        ["ghost.keep_bot_on_desktop", "off"],
        ["ghost.desktop_bot", "Verdia"],
      ])
    )
  })
})

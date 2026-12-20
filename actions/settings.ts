"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"

import { db } from "@/db"
import { settings } from "@/db/schema"
import { describeSetting, isWritableSetting, maskSecret, setSetting } from "@/lib/config"
import { modelSight } from "@/lib/providers/capabilities"
import { getProviderMeta, parseModelSpec, type ProviderId } from "@/lib/providers/catalog"
import { discoverModels } from "@/lib/providers/discover"
import { pingFirecrawl } from "@/lib/web"

function reason(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

const GHOST_TOGGLE_KEYS = new Set([
  "ghost.open_at_login",
  "ghost.return_sends",
  "ghost.show_todo_list",
  "ghost.auto_compact",
  "ghost.spotify_connected",
])

const GHOST_ENUM_VALUES: Record<string, readonly string[]> = {
  "ghost.language": ["English", "Russian"],
  "ghost.default_voice": [
    "Female · English",
    "Female · Russian",
    "Male · English",
    "Male · Russian",
  ],
  "ghost.call_language": ["Auto", "English", "Russian", "Ukrainian"],
  "ghost.stt_provider": ["local", "groq", "openai", "xai"],
  "ghost.stt_model": [
    "whisper-large-v3",
    "whisper-large-v3-turbo",
    "gpt-4o-transcribe",
    "whisper-1",
    "grok-voice-transcribe-2.0",
  ],
}

const GHOST_STRING_KEYS = new Set([
  "elevenlabs_api_key",
  "elevenlabs_voice_id",
  "groq_api_key",
  "openai_api_key",
  "xai_api_key",
  "spotify_client_id",
  "openrouter_api_key",
  "google_api_key",
])

function isGhostSettingKey(key: string): boolean {
  return (
    GHOST_TOGGLE_KEYS.has(key) || key in GHOST_ENUM_VALUES || GHOST_STRING_KEYS.has(key)
  )
}

function readRawSetting(key: string): string | undefined {
  const row = db.select().from(settings).where(eq(settings.key, key)).get()
  return row?.value || undefined
}

function writeRawSetting(key: string, value: string | null) {
  const trimmed = value?.trim()
  if (!trimmed) {
    db.delete(settings).where(eq(settings.key, key)).run()
    return
  }
  db.insert(settings)
    .values({ key, value: trimmed, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: trimmed, updatedAt: new Date() },
    })
    .run()
}

export type SecretFieldView = {
  set: boolean
  masked: string | null
}

export type GhostLanguageOption = "English" | "Russian"
export type GhostVoiceOption =
  "Female · English" | "Female · Russian" | "Male · English" | "Male · Russian"
export type CallLanguageOption = "Auto" | "English" | "Russian" | "Ukrainian"
export type SttProviderOption = "local" | "groq" | "openai" | "xai"
export type SttModelOption =
  | ""
  | "whisper-large-v3"
  | "whisper-large-v3-turbo"
  | "gpt-4o-transcribe"
  | "whisper-1"
  | "grok-voice-transcribe-2.0"

export type GhostSettings = {
  general: {
    openAtLogin: boolean
    language: GhostLanguageOption
    returnSends: boolean
    showTodoList: boolean
    autoCompact: boolean
  }
  voice: {
    elevenLabsApiKey: SecretFieldView
    defaultVoice: GhostVoiceOption
    elevenLabsVoiceId: string
    callLanguage: CallLanguageOption
    sttProvider: SttProviderOption
    sttModel: SttModelOption
    groqApiKey: SecretFieldView
    openaiApiKey: SecretFieldView
    xaiApiKey: SecretFieldView
  }
  music: {
    spotifyClientId: string
    spotifyConnected: boolean
  }
  usage: {
    openRouterApiKey: SecretFieldView
    googleApiKey: SecretFieldView
  }
}

function readToggle(key: string, fallback: boolean): boolean {
  const raw = readRawSetting(key)
  if (raw === "on") return true
  if (raw === "off") return false
  return fallback
}

function readEnum<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const raw = readRawSetting(key)
  return raw && allowed.includes(raw as T) ? (raw as T) : fallback
}

// Secrets are always masked before leaving the server
export async function getGhostSettings(): Promise<GhostSettings> {
  const elevenLabsRaw = readRawSetting("elevenlabs_api_key")
  const groqRaw = readRawSetting("groq_api_key")
  const openaiRaw = readRawSetting("openai_api_key")
  const xaiRaw = readRawSetting("xai_api_key")
  const openRouterRaw = readRawSetting("openrouter_api_key")
  const providerOpenRouter = describeSetting("provider.openrouter.apiKey")
  const googleRaw = readRawSetting("google_api_key")
  const providerGoogle = describeSetting("provider.google.apiKey")

  return {
    general: {
      openAtLogin: readToggle("ghost.open_at_login", true),
      language: readEnum("ghost.language", ["English", "Russian"] as const, "English"),
      returnSends: readToggle("ghost.return_sends", true),
      showTodoList: readToggle("ghost.show_todo_list", true),
      autoCompact: readToggle("ghost.auto_compact", true),
    },
    voice: {
      elevenLabsApiKey: {
        set: Boolean(elevenLabsRaw),
        masked: maskSecret(elevenLabsRaw),
      },
      defaultVoice: readEnum(
        "ghost.default_voice",
        [
          "Female · English",
          "Female · Russian",
          "Male · English",
          "Male · Russian",
        ] as const,
        "Female · English"
      ),
      elevenLabsVoiceId: readRawSetting("elevenlabs_voice_id") ?? "",
      callLanguage: readEnum(
        "ghost.call_language",
        ["Auto", "English", "Russian", "Ukrainian"] as const,
        "Auto"
      ),
      sttProvider: readEnum(
        "ghost.stt_provider",
        ["local", "groq", "openai", "xai"] as const,
        "local"
      ),
      sttModel: readEnum(
        "ghost.stt_model",
        [
          "",
          "whisper-large-v3",
          "whisper-large-v3-turbo",
          "gpt-4o-transcribe",
          "whisper-1",
          "grok-voice-transcribe-2.0",
        ] as const,
        ""
      ),
      groqApiKey: {
        set: Boolean(groqRaw),
        masked: maskSecret(groqRaw),
      },
      openaiApiKey: {
        set: Boolean(openaiRaw),
        masked: maskSecret(openaiRaw),
      },
      xaiApiKey: {
        set: Boolean(xaiRaw),
        masked: maskSecret(xaiRaw),
      },
    },
    music: {
      spotifyClientId: readRawSetting("spotify_client_id") ?? "",
      spotifyConnected: readToggle("ghost.spotify_connected", false),
    },
    usage: {
      openRouterApiKey: openRouterRaw
        ? { set: true, masked: maskSecret(openRouterRaw) }
        : { set: providerOpenRouter.set, masked: providerOpenRouter.value },
      googleApiKey: googleRaw
        ? { set: true, masked: maskSecret(googleRaw) }
        : { set: providerGoogle.set, masked: providerGoogle.value },
    },
  }
}

// Values are only ever written here and read on the server; the browser
// only ever sees masked versions of secrets
export async function saveSettings(values: Record<string, string | null>) {
  for (const [key, value] of Object.entries(values)) {
    if (isGhostSettingKey(key)) {
      const trimmed = value?.trim() ?? null
      if (GHOST_TOGGLE_KEYS.has(key) && trimmed && !/^(on|off)$/.test(trimmed)) {
        throw new Error(`${key} must be either on or off.`)
      }
      const allowed = GHOST_ENUM_VALUES[key]
      if (allowed && trimmed && !allowed.includes(trimmed)) {
        throw new Error(`Invalid value for ${key}.`)
      }
      writeRawSetting(key, trimmed)
      if (key === "openrouter_api_key") {
        setSetting("provider.openrouter.apiKey", trimmed)
      } else if (key === "google_api_key") {
        setSetting("provider.google.apiKey", trimmed)
      }
      continue
    }

    if (!isWritableSetting(key)) throw new Error(`Unknown setting: ${key}`)
    if (key === "model.default" && value && !parseModelSpec(value.trim())) {
      throw new Error(
        "The default model must look like provider/model, e.g. openai/gpt-6-luna."
      )
    }
    if (
      (key === "workstation.autoStop" || key === "workstation.autoDelete") &&
      value &&
      !/^\d{1,5}$/.test(value.trim())
    ) {
      throw new Error("Minutes must be a whole number.")
    }
    if (key === "workstation.cpus" && value && !/^(\d{1,2})(\.\d)?$/.test(value.trim())) {
      throw new Error("CPUs must be a number, e.g. 2 or 1.5.")
    }
    if (key === "workstation.memory" && value && !/^\d{1,3}$/.test(value.trim())) {
      throw new Error("Memory must be a whole number of GB.")
    }
    if (key === "workstation.phoneLinks" && value && !/^(on|off)$/.test(value.trim())) {
      throw new Error("Phone take-over links are either on or off.")
    }
    if (key === "telegram.notify" && value && !/^(long|all|off)$/.test(value.trim())) {
      throw new Error("Telegram notices are long, all or off.")
    }
    if (key === "notify.desktop" && value && !/^(on|off)$/.test(value.trim())) {
      throw new Error("Desktop notifications are either on or off.")
    }
    if (key === "updates.check" && value && !/^(on|off)$/.test(value.trim())) {
      throw new Error("The update check is either on or off.")
    }
    if (
      key === "usage.monthlyBudget" &&
      value &&
      !/^\d{1,6}(\.\d{1,2})?$/.test(value.trim())
    ) {
      throw new Error("The budget is a dollar amount, e.g. 20 or 7.50.")
    }
    if (key === "agent.maxSteps" && value && !/^\d{1,3}$/.test(value.trim())) {
      throw new Error("Max steps must be a whole number.")
    }
    setSetting(key, value)
    if (key === "provider.openrouter.apiKey") {
      writeRawSetting("openrouter_api_key", value)
    } else if (key === "provider.google.apiKey") {
      writeRawSetting("google_api_key", value)
    }
  }
  revalidatePath("/", "layout")
}

export async function fetchProviderModels(provider: ProviderId) {
  if (!getProviderMeta(provider)) return { ok: false as const, error: "Unknown provider" }
  try {
    return { ok: true as const, models: await discoverModels(provider) }
  } catch (error) {
    return { ok: false as const, error: reason(error) }
  }
}

// Whether a model can see images: true, false, or null when unknown
export async function checkModelSight(spec: string) {
  if (!parseModelSpec(spec)) return null
  return modelSight(spec)
}

export async function testIntegration(name: "firecrawl") {
  if (name !== "firecrawl") return { ok: false as const, error: "Unknown integration" }
  try {
    const { selfHosted, remainingCredits, planCredits } = await pingFirecrawl()
    if (selfHosted) return { ok: true as const, detail: "Connected · your own server" }
    const credits =
      remainingCredits === null
        ? ""
        : ` · ${remainingCredits.toLocaleString()}${planCredits ? ` / ${planCredits.toLocaleString()}` : ""} credits left`
    return { ok: true as const, detail: `Connected${credits}` }
  } catch (error) {
    return { ok: false as const, error: reason(error) }
  }
}

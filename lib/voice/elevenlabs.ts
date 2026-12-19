// ElevenLabs text-to-speech for live voice calls. Flash v2.5 speaks Russian
// and English with ~75ms latency. Pure helpers only (no database), so the
// floating call bar can import the goodbye detector and cost estimator too.

export const ELEVENLABS_MODEL = "eleven_flash_v2_5"
export const ELEVENLABS_OUTPUT_FORMAT = "mp3_44100_128"
// Flash v2.5: $0.11 per 1,000 characters
export const ELEVENLABS_USD_PER_CHAR = 0.00011
// Longest reply sent to ElevenLabs in one request
export const MAX_SPEECH_CHARS = 2500

export const VOICE_PRESETS = [
  "Female · English",
  "Female · Russian",
  "Male · English",
  "Male · Russian",
] as const
export type VoicePreset = (typeof VOICE_PRESETS)[number]

// ElevenLabs default voices; all of them speak both languages on Flash v2.5
export const ELEVENLABS_PRESET_VOICES: Record<VoicePreset, string> = {
  "Female · English": "21m00Tcm4TlvDq8ikWAM", // Rachel
  "Female · Russian": "EXAVITQu4vr4xnSDxMaL", // Sarah
  "Male · English": "pNInz6obpgDQGcFmaJgB", // Adam
  "Male · Russian": "onwK4e9ZLuTAKqWW03F9", // Daniel
}
export const DEFAULT_VOICE_PRESET: VoicePreset = "Female · English"

export type VoiceLanguage = "auto" | "en" | "ru" | "uk"
export const VOICE_LANGUAGES: { id: VoiceLanguage; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "en", label: "English" },
  { id: "ru", label: "Russian" },
  { id: "uk", label: "Ukrainian" },
]

// The BCP 47 tag for speech recognition and browser speech synthesis
export function speechLocale(language: VoiceLanguage, fallback = "en-US"): string {
  if (language === "ru") return "ru-RU"
  if (language === "uk") return "uk-UA"
  if (language === "en") return "en-US"
  const lower = fallback.toLowerCase()
  if (lower.startsWith("uk")) return "uk-UA"
  if (lower.startsWith("ru")) return "ru-RU"
  return "en-US"
}

export function isVoicePreset(value: unknown): value is VoicePreset {
  return typeof value === "string" && (VOICE_PRESETS as readonly string[]).includes(value)
}

const VOICE_ID = /^[A-Za-z0-9]{8,64}$/

// Request voiceId first, then the custom one from Settings, then the preset
export function resolveVoiceId({
  voice,
  voiceId,
  override,
}: {
  voice?: string | null
  voiceId?: string | null
  override?: string | null
}): string {
  for (const candidate of [voiceId, override]) {
    const trimmed = candidate?.trim()
    if (trimmed && VOICE_ID.test(trimmed)) return trimmed
  }
  return ELEVENLABS_PRESET_VOICES[isVoicePreset(voice) ? voice : DEFAULT_VOICE_PRESET]
}

export function elevenLabsStreamUrl(voiceId: string) {
  return `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=${ELEVENLABS_OUTPUT_FORMAT}`
}

// The key saved in Ghost settings wins over ELEVENLABS_API_KEY
export function resolveElevenLabsKey(
  stored: string | null | undefined,
  env: string | undefined = process.env.ELEVENLABS_API_KEY
): string | null {
  return stored?.trim() || env?.trim() || null
}

export function estimateElevenLabsCost(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0
  // Rounded to a millionth of a dollar, so 1,000 chars is exactly 0.11
  return Math.round(Math.floor(chars) * ELEVENLABS_USD_PER_CHAR * 1e6) / 1e6
}

export function formatUsd(amount: number): string {
  if (amount <= 0) return "$0.00"
  return amount < 0.01 ? `$${amount.toFixed(5)}` : `$${amount.toFixed(4)}`
}

export function formatCallDuration(totalSec: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(totalSec) ? totalSec : 0))
  const mm = String(Math.floor(total / 60)).padStart(2, "0")
  const ss = String(total % 60).padStart(2, "0")
  return `${mm}:${ss}`
}

export function voiceChatMarker(durationSec: number): string {
  return `Voice chat · ${formatCallDuration(durationSec)}`
}

/* ─────────────────────────── goodbye ──────────────────────────── */

// Unambiguous: end the call wherever they appear
const GOODBYE_ANYWHERE = [
  "bye-bye",
  "bye bye",
  "goodbye",
  "good bye",
  "до свидания",
  "заверши звонок",
  "конец звонка",
  "до побачення",
  "заверши дзвінок",
  "кінець дзвінка",
]
// Short words that also mean other things ("пока" is also "while"):
// only when they close the utterance
const GOODBYE_AT_END = ["bye", "пока"]

const BOUNDARY_BEFORE = "(?<![\\p{L}\\p{N}])"
const BOUNDARY_AFTER = "(?![\\p{L}\\p{N}])"
const escape = (phrase: string) => phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const ANYWHERE = new RegExp(
  `${BOUNDARY_BEFORE}(?:${GOODBYE_ANYWHERE.map(escape).join("|")})${BOUNDARY_AFTER}`,
  "u"
)
const AT_END = new RegExp(
  `${BOUNDARY_BEFORE}(?:${GOODBYE_AT_END.map(escape).join("|")})$`,
  "u"
)

export function isGoodbyePhrase(text: string): boolean {
  const normalized = text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!normalized) return false
  return ANYWHERE.test(normalized) || AT_END.test(normalized)
}

/* ─────────────────────────── speech ───────────────────────────── */

// Markdown read aloud sounds wrong: keep only the words
export function toSpokenText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_~]{1,3}([^*_~\n]+)[*_~]{1,3}/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}

export async function streamElevenLabsSpeech({
  text,
  voiceId,
  apiKey,
  signal,
  fetchImpl = fetch,
}: {
  text: string
  voiceId: string
  apiKey: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<Response> {
  return fetchImpl(elevenLabsStreamUrl(voiceId), {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "content-type": "application/json",
      accept: "audio/mpeg",
    },
    body: JSON.stringify({ text, model_id: ELEVENLABS_MODEL }),
    signal,
  })
}

/* ─────────────────────────── history ──────────────────────────── */

export type VoiceTurn = { role: "user" | "assistant"; text: string }

// What the call bar sends: only well-formed turns, the most recent kept
export function parseVoiceHistory(value: unknown, limit = 40): VoiceTurn[] {
  if (!Array.isArray(value)) return []
  return value
    .flatMap((entry): VoiceTurn[] => {
      const { role, text } = (entry ?? {}) as { role?: unknown; text?: unknown }
      if ((role !== "user" && role !== "assistant") || typeof text !== "string") return []
      const trimmed = text.trim().slice(0, 2000)
      return trimmed ? [{ role, text: trimmed }] : []
    })
    .slice(-limit)
}

export function historyTranscript(history: VoiceTurn[], agentName = "Bot"): string {
  return history
    .map((turn) => `${turn.role === "user" ? "User" : agentName}: ${turn.text}`)
    .join("\n")
}

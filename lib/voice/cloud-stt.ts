// Cloud speech-to-text through Groq, OpenAI, or xAI Grok APIs.
// Pure helpers only (no database or Node fs), so client settings UI and
// server route handlers can both import the provider presets and helpers.

import type { WhisperLanguage } from "@/lib/voice/whisper"

export const GROQ_STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
export const OPENAI_STT_URL = "https://api.openai.com/v1/audio/transcriptions"
export const XAI_STT_URL = "https://api.x.ai/v1/audio/transcriptions"
export const XAI_STT_WS_URL = "wss://api.grok.com/v1/stt"

export const DEFAULT_GROQ_STT_MODEL = "whisper-large-v3"
export const DEFAULT_OPENAI_STT_MODEL = "gpt-4o-transcribe"
export const DEFAULT_XAI_STT_MODEL = "grok-voice-transcribe-2.0"

export const STT_PROVIDERS = ["local", "groq", "openai", "xai"] as const
export type SttProvider = (typeof STT_PROVIDERS)[number]
export type CloudSttProvider = Exclude<SttProvider, "local">

export const GROQ_STT_MODELS = ["whisper-large-v3", "whisper-large-v3-turbo"] as const
export const OPENAI_STT_MODELS = ["gpt-4o-transcribe", "whisper-1"] as const
export const XAI_STT_MODELS = ["grok-voice-transcribe-2.0"] as const
export const STT_MODELS = [
  ...GROQ_STT_MODELS,
  ...OPENAI_STT_MODELS,
  ...XAI_STT_MODELS,
] as const

export type GroqSttModel = (typeof GROQ_STT_MODELS)[number]
export type OpenAiSttModel = (typeof OPENAI_STT_MODELS)[number]
export type XaiSttModel = (typeof XAI_STT_MODELS)[number]
export type SttModel = (typeof STT_MODELS)[number]

export const STT_PRESETS = [
  {
    label: "Local (Whisper Medium)",
    provider: "local",
    model: null,
  },
  {
    label: "Groq (whisper-large-v3)",
    provider: "groq",
    model: "whisper-large-v3",
  },
  {
    label: "Groq Turbo (whisper-large-v3-turbo)",
    provider: "groq",
    model: "whisper-large-v3-turbo",
  },
  {
    label: "OpenAI (gpt-4o-transcribe)",
    provider: "openai",
    model: "gpt-4o-transcribe",
  },
  {
    label: "Grok Streaming (grok-voice-transcribe-2.0)",
    provider: "xai",
    model: "grok-voice-transcribe-2.0",
  },
] as const

export type SttOptionLabel = (typeof STT_PRESETS)[number]["label"]

export const STT_OPTION_LABELS: readonly SttOptionLabel[] = STT_PRESETS.map(
  (preset) => preset.label
)

export type CloudSttConfig = {
  provider: CloudSttProvider
  model: SttModel
  apiKey: string
}

export function isSttProvider(value: unknown): value is SttProvider {
  return typeof value === "string" && (STT_PROVIDERS as readonly string[]).includes(value)
}

export function resolveSttModel(
  provider: CloudSttProvider,
  model?: string | null
): SttModel {
  if (provider === "groq") {
    return model && (GROQ_STT_MODELS as readonly string[]).includes(model)
      ? (model as GroqSttModel)
      : DEFAULT_GROQ_STT_MODEL
  }
  if (provider === "xai") {
    return model && (XAI_STT_MODELS as readonly string[]).includes(model)
      ? (model as XaiSttModel)
      : DEFAULT_XAI_STT_MODEL
  }
  return model && (OPENAI_STT_MODELS as readonly string[]).includes(model)
    ? (model as OpenAiSttModel)
    : DEFAULT_OPENAI_STT_MODEL
}

export function cloudSttUrl(provider: CloudSttProvider): string {
  if (provider === "groq") return GROQ_STT_URL
  if (provider === "xai") return XAI_STT_URL
  return OPENAI_STT_URL
}

function defaultCloudSttEnv(provider: CloudSttProvider): string | undefined {
  if (provider === "groq") return process.env.GROQ_API_KEY
  if (provider === "xai") return process.env.XAI_API_KEY
  return process.env.OPENAI_API_KEY
}

// Voice settings key wins over the generic provider key and environment var
export function resolveCloudSttKey(
  provider: CloudSttProvider,
  stored: string | null | undefined,
  providerStored?: string | null,
  env: string | undefined = defaultCloudSttEnv(provider)
): string | null {
  return stored?.trim() || providerStored?.trim() || env?.trim() || null
}

export function resolveCloudSttConfig({
  provider,
  model,
  groqKey,
  openaiKey,
  xaiKey,
  groqProviderKey,
  openaiProviderKey,
  xaiProviderKey,
  groqEnv,
  openaiEnv,
  xaiEnv,
}: {
  provider?: string | null
  model?: string | null
  groqKey?: string | null
  openaiKey?: string | null
  xaiKey?: string | null
  groqProviderKey?: string | null
  openaiProviderKey?: string | null
  xaiProviderKey?: string | null
  groqEnv?: string | undefined
  openaiEnv?: string | undefined
  xaiEnv?: string | undefined
}): CloudSttConfig | null {
  if (provider !== "groq" && provider !== "openai" && provider !== "xai") return null
  const apiKey =
    provider === "groq"
      ? resolveCloudSttKey("groq", groqKey, groqProviderKey, groqEnv)
      : provider === "xai"
        ? resolveCloudSttKey("xai", xaiKey, xaiProviderKey, xaiEnv)
        : resolveCloudSttKey("openai", openaiKey, openaiProviderKey, openaiEnv)
  if (!apiKey) return null
  return {
    provider,
    model: resolveSttModel(provider, model),
    apiKey,
  }
}

export function sttOptionLabel(
  provider: SttProvider,
  model?: string | null
): SttOptionLabel {
  if (provider === "groq") {
    return model === "whisper-large-v3-turbo"
      ? "Groq Turbo (whisper-large-v3-turbo)"
      : "Groq (whisper-large-v3)"
  }
  if (provider === "openai") return "OpenAI (gpt-4o-transcribe)"
  if (provider === "xai") return "Grok Streaming (grok-voice-transcribe-2.0)"
  return "Local (Whisper Medium)"
}

export function sttPresetFromLabel(label: SttOptionLabel) {
  return STT_PRESETS.find((preset) => preset.label === label) ?? STT_PRESETS[0]
}

const SILENCE_RMS_THRESHOLD = 0.0005

function isSilentAudio(pcm: Float32Array, threshold = SILENCE_RMS_THRESHOLD): boolean {
  if (pcm.length === 0) return true
  let energy = 0
  for (const sample of pcm) energy += sample * sample
  return Math.sqrt(energy / pcm.length) < threshold
}

function writeAscii(view: DataView, offset: number, value: string) {
  for (let i = 0; i < value.length; i++) {
    view.setUint8(offset + i, value.charCodeAt(i))
  }
}

// Encodes mono Float32 PCM [-1, 1] into 16-bit signed little-endian PCM bytes.
export function encodeFloat32ToInt16Pcm(pcm: Float32Array): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(pcm.length * 2)
  const view = new DataView(buffer)
  for (let i = 0; i < pcm.length; i++) {
    const sample = pcm[i]
    const clamped = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0
    const int16 =
      clamped < 0
        ? Math.max(-32768, Math.round(clamped * 32768))
        : Math.min(32767, Math.round(clamped * 32767))
    view.setInt16(i * 2, int16, true)
  }
  return new Uint8Array(buffer)
}

// Encodes 16 kHz mono Float32 PCM into a 16-bit signed linear PCM WAV buffer
// in memory (44-byte RIFF header + Int16 little-endian samples).
export function encodePcm16kToWav(
  pcm: Float32Array,
  sampleRate = 16_000
): Uint8Array<ArrayBuffer> {
  const numChannels = 1
  const bitsPerSample = 16
  const bytesPerSample = bitsPerSample / 8
  const blockAlign = numChannels * bytesPerSample
  const byteRate = sampleRate * blockAlign
  const pcmBytes = encodeFloat32ToInt16Pcm(pcm)
  const dataSize = pcmBytes.byteLength

  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  writeAscii(view, 0, "RIFF")
  view.setUint32(4, 36 + dataSize, true)
  writeAscii(view, 8, "WAVE")
  writeAscii(view, 12, "fmt ")
  view.setUint32(16, 16, true) // PCM subchunk size
  view.setUint16(20, 1, true) // PCM audio format
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitsPerSample, true)
  writeAscii(view, 36, "data")
  view.setUint32(40, dataSize, true)

  const out = new Uint8Array(buffer)
  out.set(pcmBytes, 44)
  return out
}

export async function transcribeWithCloudStt(
  pcm: Float32Array,
  {
    provider,
    model,
    apiKey,
    language = "auto",
    signal,
    fetchImpl = fetch,
  }: {
    provider: CloudSttProvider
    model?: string | null
    apiKey: string
    language?: WhisperLanguage
    signal?: AbortSignal
    fetchImpl?: typeof fetch
  }
): Promise<{
  text: string
  language: WhisperLanguage
  provider: CloudSttProvider
  model: SttModel
}> {
  const resolvedModel = resolveSttModel(provider, model)
  if (isSilentAudio(pcm)) {
    return { text: "", language, provider, model: resolvedModel }
  }

  const wav = encodePcm16kToWav(pcm)
  const form = new FormData()
  form.append("file", new Blob([wav], { type: "audio/wav" }), "audio.wav")
  form.append("model", resolvedModel)
  if (language !== "auto") {
    form.append("language", language)
  }

  const response = await fetchImpl(cloudSttUrl(provider), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
    signal,
  })

  if (!response.ok) {
    const label =
      provider === "groq" ? "Groq" : provider === "xai" ? "xAI Grok" : "OpenAI"
    const raw = await response.text().catch(() => "")
    let detail = raw.trim()
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string } | string }
      if (typeof parsed.error === "string") detail = parsed.error
      else if (parsed.error?.message) detail = parsed.error.message
    } catch {
      // Keep raw error detail
    }
    throw new Error(
      `${label} transcription failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`
    )
  }

  const payload = (await response.json().catch(() => ({}))) as { text?: unknown }
  const text =
    typeof payload.text === "string" ? payload.text.replace(/\s+/g, " ").trim() : ""

  return {
    text,
    language,
    provider,
    model: resolvedModel,
  }
}

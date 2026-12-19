import { eq } from "drizzle-orm"

import { db } from "@/db"
import { settings } from "@/db/schema"
import { resolveCloudSttConfig, transcribeWithCloudStt } from "@/lib/voice/cloud-stt"
import {
  ensureWhisperModel,
  getWhisperStatus,
  isWhisperLanguage,
  MAX_WHISPER_SAMPLES,
  transcribePcm16k,
  type WhisperLanguage,
} from "@/lib/voice/whisper"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const CALL_LANGUAGE_TO_WHISPER: Record<string, WhisperLanguage> = {
  Auto: "auto",
  English: "en",
  Russian: "ru",
  Ukrainian: "uk",
}

function readSetting(key: string): string | undefined {
  try {
    if (!db || typeof db.select !== "function") return undefined
    return db.select().from(settings).where(eq(settings.key, key)).get()?.value
  } catch {
    return undefined
  }
}

function readActiveCloudStt() {
  return resolveCloudSttConfig({
    provider: readSetting("ghost.stt_provider"),
    model: readSetting("ghost.stt_model"),
    groqKey: readSetting("groq_api_key"),
    openaiKey: readSetting("openai_api_key"),
    xaiKey: readSetting("xai_api_key"),
    groqProviderKey: readSetting("provider.groq.apiKey"),
    openaiProviderKey: readSetting("provider.openai.apiKey"),
    xaiProviderKey: readSetting("provider.xai.apiKey"),
  })
}

function defaultWhisperLanguage(): WhisperLanguage {
  const configured = readSetting("ghost.call_language")
  return (configured ? CALL_LANGUAGE_TO_WHISPER[configured] : undefined) ?? "auto"
}

// Status of the transcription backend; when Cloud STT is active and
// configured, returns ready immediately without downloading local ONNX weights.
// Otherwise returns local Whisper status, and `?ensure=1` starts downloading
// in the background.
export async function GET(request: Request) {
  const cloud = readActiveCloudStt()
  if (cloud) {
    return Response.json({
      state: "ready",
      progress: 100,
      file: null,
      model: `${cloud.provider}/${cloud.model}`,
      error: null,
      provider: cloud.provider,
      ...(cloud.provider === "xai" ? { streaming: true } : {}),
    })
  }
  const ensure = new URL(request.url).searchParams.get("ensure") === "1"
  const { state } = getWhisperStatus()
  if (ensure && (state === "idle" || state === "error")) {
    void ensureWhisperModel().catch(() => {})
  }
  return Response.json(getWhisperStatus())
}

function badRequest(error: string) {
  return Response.json({ error }, { status: 400 })
}

async function readAudio(
  request: Request
): Promise<{ pcm: Float32Array; language: WhisperLanguage } | string> {
  const type = request.headers.get("content-type") ?? ""
  if (type.includes("application/octet-stream")) {
    const language =
      new URL(request.url).searchParams.get("language") ?? defaultWhisperLanguage()
    if (!isWhisperLanguage(language)) return "language must be auto, ru, uk or en"
    const bytes = await request.arrayBuffer()
    if (bytes.byteLength % 4 !== 0) return "Audio must be 32-bit float PCM."
    return { pcm: new Float32Array(bytes), language }
  }

  const body = (await request.json().catch(() => null)) as {
    samples?: unknown
    language?: unknown
  } | null
  const language = body?.language ?? defaultWhisperLanguage()
  if (!isWhisperLanguage(language)) return "language must be auto, ru, uk or en"
  const samples = body?.samples
  if (!Array.isArray(samples)) return "Send 16 kHz PCM samples."
  if (samples.length > MAX_WHISPER_SAMPLES) return "Audio is longer than 10 minutes."
  if (!samples.every((sample) => typeof sample === "number" && Number.isFinite(sample))) {
    return "Samples must be numbers."
  }
  return { pcm: Float32Array.from(samples as number[]), language }
}

// Transcribes 16 kHz mono PCM: a raw Float32Array body
// (application/octet-stream, ?language=auto|ru|uk|en) or JSON { samples, language }.
// Uses Cloud STT (Groq / OpenAI) when selected and configured; otherwise uses
// local Whisper medium.
export async function POST(request: Request) {
  const audio = await readAudio(request)
  if (typeof audio === "string") return badRequest(audio)
  if (audio.pcm.length === 0) return badRequest("No audio was sent.")
  if (audio.pcm.length > MAX_WHISPER_SAMPLES) {
    return badRequest("Audio is longer than 10 minutes.")
  }
  const cloud = readActiveCloudStt()
  try {
    if (cloud) {
      return Response.json(
        await transcribeWithCloudStt(audio.pcm, {
          provider: cloud.provider,
          model: cloud.model,
          apiKey: cloud.apiKey,
          language: audio.language,
          signal: request.signal,
        })
      )
    }
    return Response.json(await transcribePcm16k(audio.pcm, { language: audio.language }))
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Transcription failed.",
        status: cloud
          ? {
              state: "error",
              progress: 100,
              file: null,
              model: `${cloud.provider}/${cloud.model}`,
              error: error instanceof Error ? error.message : "Transcription failed.",
              provider: cloud.provider,
            }
          : getWhisperStatus(),
      },
      { status: 500 }
    )
  }
}

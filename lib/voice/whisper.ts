import path from "node:path"

import { DATA_DIR } from "@/db"

// Local speech-to-text: Whisper medium (ONNX) through transformers.js on
// the CPU. Downloaded once into the data folder, then everything stays on
// the computer. Needs no ffmpeg or Python: callers send 16 kHz mono PCM.

export const WHISPER_MODEL_ID = "onnx-community/whisper-medium"
export const WHISPER_CACHE_DIR = path.join(DATA_DIR, "models", "whisper")
export const WHISPER_SAMPLE_RATE = 16_000
// Ten minutes of 16 kHz audio
export const MAX_WHISPER_SAMPLES = 10 * 60 * WHISPER_SAMPLE_RATE

export type WhisperLanguage = "auto" | "ru" | "en"

export type WhisperStatus = {
  state: "idle" | "downloading" | "ready" | "error"
  progress: number
  file: string | null
  model: string
  error: string | null
}

const LANGUAGE_NAMES: Record<WhisperLanguage, string | undefined> = {
  auto: undefined,
  ru: "russian",
  en: "english",
}

export function isWhisperLanguage(value: unknown): value is WhisperLanguage {
  return value === "auto" || value === "ru" || value === "en"
}

// Whisper's own name for the language; undefined lets it detect Russian or
// English by itself
export function whisperLanguageParam(lang: WhisperLanguage): string | undefined {
  return LANGUAGE_NAMES[lang]
}

type Transcriber = (
  audio: Float32Array,
  options: Record<string, unknown>
) => Promise<{ text: string } | { text: string }[]>

type ProgressInfo = {
  status: string
  file?: string
  progress?: number
}

type WhisperSingleton = {
  status: WhisperStatus
  loading: Promise<Transcriber> | null
  transcriber: Transcriber | null
}

const scope = globalThis as typeof globalThis & { __ghostWhisper?: WhisperSingleton }

function singleton(): WhisperSingleton {
  scope.__ghostWhisper ??= {
    status: {
      state: "idle",
      progress: 0,
      file: null,
      model: WHISPER_MODEL_ID,
      error: null,
    },
    loading: null,
    transcriber: null,
  }
  return scope.__ghostWhisper
}

export function getWhisperStatus(): WhisperStatus {
  return { ...singleton().status }
}

function onProgress(info: ProgressInfo) {
  const { status } = singleton()
  if (status.state !== "downloading") return
  if (info.file) status.file = info.file
  // Prefer the total across files; a single file's progress otherwise
  if (
    (info.status === "progress_total" || info.status === "progress") &&
    typeof info.progress === "number" &&
    Number.isFinite(info.progress)
  ) {
    status.progress = Math.max(0, Math.min(100, Math.round(info.progress)))
  }
}

// Downloads (first time) and loads the model once; concurrent callers share
// the same promise. A failure leaves state "error" so the next call retries.
export function ensureWhisperModel(): Promise<Transcriber> {
  const whisper = singleton()
  if (whisper.transcriber) return Promise.resolve(whisper.transcriber)
  if (whisper.loading) return whisper.loading

  whisper.status = {
    state: "downloading",
    progress: 0,
    file: null,
    model: WHISPER_MODEL_ID,
    error: null,
  }
  whisper.loading = (async () => {
    try {
      const { env, pipeline } = await import("@huggingface/transformers")
      env.cacheDir = WHISPER_CACHE_DIR
      env.allowLocalModels = true
      env.allowRemoteModels = true
      const create = pipeline as unknown as (
        task: string,
        model: string,
        options: Record<string, unknown>
      ) => Promise<Transcriber>
      const transcriber = await create("automatic-speech-recognition", WHISPER_MODEL_ID, {
        dtype: { encoder_model: "q8", decoder_model_merged: "q4" },
        device: "cpu",
        progress_callback: onProgress,
      })
      whisper.transcriber = transcriber
      whisper.status = { ...whisper.status, state: "ready", progress: 100, error: null }
      return transcriber
    } catch (error) {
      whisper.status = {
        ...whisper.status,
        state: "error",
        error: `Couldn't load Whisper medium: ${error instanceof Error ? error.message : String(error)}`,
      }
      throw error
    } finally {
      whisper.loading = null
    }
  })()
  return whisper.loading
}

export async function transcribePcm16k(
  pcm: Float32Array,
  options?: { language?: WhisperLanguage }
): Promise<{ text: string; language: WhisperLanguage }> {
  const transcriber = await ensureWhisperModel()
  const lang = whisperLanguageParam(options?.language ?? "auto")
  const output = await transcriber(pcm, {
    task: "transcribe",
    ...(lang ? { language: lang } : {}),
    chunk_length_s: 30,
    stride_length_s: 5,
  })
  const text = (Array.isArray(output) ? output.map((part) => part.text).join(" ") : output.text)
    .replace(/\s+/g, " ")
    .trim()
  return { text, language: options?.language ?? "auto" }
}

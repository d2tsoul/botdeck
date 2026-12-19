import fs from "node:fs"
import path from "node:path"

import { DATA_DIR } from "@/db"

// Local speech-to-text: Whisper medium (ONNX) through transformers.js on
// the CPU. Downloaded once into the data folder, then everything stays on
// the computer. Needs no ffmpeg or Python: callers send 16 kHz mono PCM.

export const WHISPER_MODEL_ID = "Xenova/whisper-medium"
export const WHISPER_CACHE_DIR = path.join(DATA_DIR, "models", "whisper")
export const WHISPER_SAMPLE_RATE = 16_000
// Ten minutes of 16 kHz audio
export const MAX_WHISPER_SAMPLES = 10 * 60 * WHISPER_SAMPLE_RATE

export type WhisperLanguage = "auto" | "ru" | "uk" | "en"

export type WhisperStatus = {
  state: "idle" | "downloading" | "loading" | "ready" | "error"
  progress: number
  file: string | null
  model: string
  error: string | null
  provider?: "local" | "groq" | "openai" | "xai"
  streaming?: boolean
}

const LANGUAGE_NAMES: Record<WhisperLanguage, string | undefined> = {
  auto: undefined,
  ru: "russian",
  uk: "ukrainian",
  en: "english",
}

export function isWhisperLanguage(value: unknown): value is WhisperLanguage {
  return value === "auto" || value === "ru" || value === "uk" || value === "en"
}

// Whisper's own name for the language; undefined lets it detect Ukrainian,
// Russian or English by itself
export function whisperLanguageParam(lang: WhisperLanguage): string | undefined {
  return LANGUAGE_NAMES[lang]
}

type Transcriber = (
  audio: Float32Array,
  options: Record<string, unknown>
) => Promise<{ text: string } | { text: string }[]>

// Optional pieces of a real transformers.js pipeline, used for language
// detection; test mocks are plain functions without them
type WhisperPipelineParts = {
  processor?: (audio: Float32Array) => Promise<{ input_features?: unknown }>
  model?: {
    generation_config?: {
      decoder_start_token_id?: number
      lang_to_id?: Record<string, number>
    }
    generate?: (options: Record<string, unknown>) => Promise<unknown>
  }
}

// The quantized ONNX files the pipeline loads (q8 encoder, q4 decoder)
export const WHISPER_ONNX_FILES = [
  "encoder_model_quantized.onnx",
  "decoder_model_merged_q4.onnx",
] as const

// True when the model was already downloaded, so loading it is only a
// read from disk
export function isWhisperCached(): boolean {
  return WHISPER_ONNX_FILES.every((file) =>
    fs.existsSync(path.join(WHISPER_CACHE_DIR, WHISPER_MODEL_ID, "onnx", file))
  )
}

// Digital silence (RMS energy below the threshold); Whisper hallucinates
// words like " you" on it
export function isSilentPcm(pcm: Float32Array, threshold = 0.0005): boolean {
  if (pcm.length === 0) return true
  let energy = 0
  for (const sample of pcm) energy += sample * sample
  return Math.sqrt(energy / pcm.length) < threshold
}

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
    state: isWhisperCached() ? "loading" : "downloading",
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

function firstTokenId(value: unknown): number | null {
  if (typeof value === "number" || typeof value === "bigint") return Number(value)
  if (Array.isArray(value))
    return value.length ? firstTokenId(value[value.length - 1]) : null
  if (value && typeof value === "object") {
    const tensor = value as { data?: ArrayLike<number | bigint>; tolist?: () => unknown }
    if (tensor.data && tensor.data.length)
      return Number(tensor.data[tensor.data.length - 1])
    if (typeof tensor.tolist === "function") return firstTokenId(tensor.tolist())
  }
  return null
}

// transformers.js v4 treats a missing language as English, which garbles
// Russian. Runs Whisper's one-token language detection on the first 30 s and
// returns "ru" or "en" (or another code Whisper knows); null when the pipeline
// doesn't expose a processor/model or detection fails.
export async function detectWhisperLanguage(
  transcriber: Transcriber,
  pcm: Float32Array
): Promise<string | null> {
  try {
    const { processor, model } = transcriber as Transcriber & WhisperPipelineParts
    const config = model?.generation_config
    const startId = config?.decoder_start_token_id
    const langToId = config?.lang_to_id
    if (typeof processor !== "function" || typeof model?.generate !== "function")
      return null
    if (typeof startId !== "number" || !langToId) return null
    const { Tensor } = await import("@huggingface/transformers")
    const { input_features } = await processor(pcm.slice(0, WHISPER_SAMPLE_RATE * 30))
    const output = await model.generate({
      inputs: input_features,
      decoder_input_ids: new Tensor(
        "int64",
        BigInt64Array.from([BigInt(startId)]),
        [1, 1]
      ),
      max_new_tokens: 1,
      return_dict_in_generate: false,
    })
    const tokenId = firstTokenId(output)
    if (tokenId === null) return null
    const token = Object.keys(langToId).find((key) => langToId[key] === tokenId)
    const match = token?.match(/^<\|([a-z]{2,3}(?:-[a-z]+)?)\|>$/i)
    return match ? match[1].toLowerCase() : null
  } catch {
    return null
  }
}

export async function transcribePcm16k(
  pcm: Float32Array,
  options?: { language?: WhisperLanguage }
): Promise<{ text: string; language: WhisperLanguage }> {
  if (isSilentPcm(pcm)) return { text: "", language: options?.language ?? "auto" }
  const transcriber = await ensureWhisperModel()
  const lang =
    whisperLanguageParam(options?.language ?? "auto") ??
    (await detectWhisperLanguage(transcriber, pcm)) ??
    undefined
  const output = await transcriber(pcm, {
    task: "transcribe",
    ...(lang ? { language: lang } : {}),
    chunk_length_s: 30,
    stride_length_s: 5,
  })
  const text = (
    Array.isArray(output) ? output.map((part) => part.text).join(" ") : output.text
  )
    .replace(/\s+/g, " ")
    .trim()
  return { text, language: options?.language ?? "auto" }
}

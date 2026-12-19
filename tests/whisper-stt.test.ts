import fs from "node:fs"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const transformers = vi.hoisted(() => ({ pipeline: vi.fn() }))

vi.mock("@/db", () => ({ DATA_DIR: "/tmp/ghost-whisper-test", DB_PATH: ":memory:" }))
// Never download the real model in tests
vi.mock("@huggingface/transformers", () => ({
  env: {},
  pipeline: transformers.pipeline,
  Tensor: class {
    constructor(
      public type: string,
      public data: unknown,
      public dims: number[]
    ) {}
  },
}))

import { GET, POST } from "@/app/api/voice/whisper/route"
import { resampleTo16k } from "@/components/thread/dictation"
import {
  detectWhisperLanguage,
  isSilentPcm,
  isWhisperLanguage,
  transcribePcm16k,
  WHISPER_CACHE_DIR,
  WHISPER_MODEL_ID,
  WHISPER_ONNX_FILES,
  whisperLanguageParam,
} from "@/lib/voice/whisper"

const speech = (length = 16_000) =>
  Float32Array.from(
    { length },
    (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / 16_000)
  )

const LANG_TO_ID = { "<|en|>": 50259, "<|ru|>": 50263, "<|uk|>": 50280 }

// A pipeline shaped like transformers.js': callable, with processor + model
function realisticPipeline(predictedId: number, text = "Привет") {
  const transcriber = vi.fn().mockResolvedValue({ text })
  return Object.assign(transcriber, {
    processor: vi.fn().mockResolvedValue({ input_features: "features" }),
    model: {
      generation_config: { decoder_start_token_id: 50258, lang_to_id: LANG_TO_ID },
      generate: vi.fn().mockResolvedValue([[50258, predictedId]]),
    },
  })
}

beforeEach(() => {
  delete (globalThis as { __ghostWhisper?: unknown }).__ghostWhisper
  transformers.pipeline.mockReset()
})

describe("whisperLanguageParam", () => {
  it("maps ru, uk and en to Whisper language names", () => {
    expect(whisperLanguageParam("ru")).toBe("russian")
    expect(whisperLanguageParam("uk")).toBe("ukrainian")
    expect(whisperLanguageParam("en")).toBe("english")
  })

  it("validates auto, ru, uk and en as Whisper languages", () => {
    expect(isWhisperLanguage("auto")).toBe(true)
    expect(isWhisperLanguage("ru")).toBe(true)
    expect(isWhisperLanguage("uk")).toBe(true)
    expect(isWhisperLanguage("en")).toBe(true)
    expect(isWhisperLanguage("de")).toBe(false)
    expect(isWhisperLanguage(null)).toBe(false)
  })

  it("leaves auto undefined so Whisper detects the language", () => {
    expect(whisperLanguageParam("auto")).toBeUndefined()
  })
})

describe("isSilentPcm", () => {
  it("treats digital silence and empty audio as silent", () => {
    expect(isSilentPcm(new Float32Array(16_000))).toBe(true)
    expect(isSilentPcm(Float32Array.from({ length: 100 }, () => 0.0001))).toBe(true)
    expect(isSilentPcm(new Float32Array(0))).toBe(true)
  })

  it("treats a speech-level sine wave as sound", () => {
    expect(isSilentPcm(speech())).toBe(false)
  })
})

describe("transcribePcm16k", () => {
  it("returns empty text on silence without calling Whisper", async () => {
    const transcriber = vi.fn().mockResolvedValue({ text: " you" })
    transformers.pipeline.mockResolvedValue(transcriber)
    expect(await transcribePcm16k(new Float32Array(16_000), { language: "ru" })).toEqual({
      text: "",
      language: "ru",
    })
    expect(await transcribePcm16k(new Float32Array(16_000))).toEqual({
      text: "",
      language: "auto",
    })
    expect(transformers.pipeline).not.toHaveBeenCalled()
    expect(transcriber).not.toHaveBeenCalled()
  })

  it("detects Russian with auto and passes language ru to Whisper", async () => {
    const transcriber = realisticPipeline(LANG_TO_ID["<|ru|>"])
    transformers.pipeline.mockResolvedValue(transcriber)
    const pcm = speech(16_000 * 40)
    expect(await transcribePcm16k(pcm, { language: "auto" })).toEqual({
      text: "Привет",
      language: "auto",
    })
    // Detection only looks at the first 30 s
    expect(transcriber.processor.mock.calls[0][0]).toHaveLength(16_000 * 30)
    expect(transcriber.model.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        inputs: "features",
        max_new_tokens: 1,
        decoder_input_ids: expect.objectContaining({ type: "int64", dims: [1, 1] }),
      })
    )
    expect(transcriber).toHaveBeenCalledWith(
      pcm,
      expect.objectContaining({ task: "transcribe", language: "ru", chunk_length_s: 30 })
    )
  })

  it("omits the language when the pipeline can't detect it", async () => {
    const transcriber = vi.fn().mockResolvedValue({ text: "hello" })
    transformers.pipeline.mockResolvedValue(transcriber)
    expect(await transcribePcm16k(speech())).toEqual({ text: "hello", language: "auto" })
    expect(transcriber.mock.calls[0][1]).not.toHaveProperty("language")
  })
})

describe("detectWhisperLanguage", () => {
  it("maps the predicted token to en, ru or uk", async () => {
    expect(await detectWhisperLanguage(realisticPipeline(50259), speech())).toBe("en")
    expect(await detectWhisperLanguage(realisticPipeline(50263), speech())).toBe("ru")
    expect(await detectWhisperLanguage(realisticPipeline(50280), speech())).toBe("uk")
  })

  it("returns null for plain mocks, unknown tokens and failures", async () => {
    expect(await detectWhisperLanguage(vi.fn(), speech())).toBeNull()
    expect(await detectWhisperLanguage(realisticPipeline(1), speech())).toBeNull()
    const failing = realisticPipeline(50263)
    failing.model.generate.mockRejectedValue(new Error("boom"))
    expect(await detectWhisperLanguage(failing, speech())).toBeNull()
  })
})

describe("resampleTo16k", () => {
  it("downsamples 48 kHz to a third of the length", () => {
    const input = Float32Array.from({ length: 48 }, (_, i) => i)
    const output = resampleTo16k(input, 48_000)
    expect(output).toHaveLength(16)
    expect(Array.from(output)).toEqual(Array.from({ length: 16 }, (_, i) => i * 3))
  })

  it("interpolates between samples at 44.1 kHz", () => {
    const input = Float32Array.from({ length: 441 }, (_, i) => i)
    const output = resampleTo16k(input, 44_100)
    expect(output).toHaveLength(160)
    expect(output[1]).toBeCloseTo(2.75625, 4)
  })

  it("passes 16 kHz audio through unchanged", () => {
    const input = Float32Array.from([0.1, -0.2, 0.3])
    const output = resampleTo16k(input, 16_000)
    expect(Array.from(output)).toEqual(Array.from(input))
    expect(output).not.toBe(input)
  })

  it("returns empty output for empty input", () => {
    expect(resampleTo16k(new Float32Array(0), 48_000)).toHaveLength(0)
  })
})

describe("GET /api/voice/whisper", () => {
  it("returns the model status", async () => {
    const response = await GET(new Request("http://localhost/api/voice/whisper"))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      state: "idle",
      progress: 0,
      file: null,
      model: "Xenova/whisper-medium",
      error: null,
    })
    expect(transformers.pipeline).not.toHaveBeenCalled()
  })

  it("starts the download in the background with ?ensure=1", async () => {
    transformers.pipeline.mockReturnValue(new Promise(() => {}))
    const response = await GET(new Request("http://localhost/api/voice/whisper?ensure=1"))
    const status = (await response.json()) as { state: string; model: string }
    expect(status).toMatchObject({ state: "downloading", model: WHISPER_MODEL_ID })
    await vi.waitFor(() => expect(transformers.pipeline).toHaveBeenCalledTimes(1))
    expect(transformers.pipeline).toHaveBeenCalledWith(
      "automatic-speech-recognition",
      WHISPER_MODEL_ID,
      expect.objectContaining({
        device: "cpu",
        dtype: { encoder_model: "q8", decoder_model_merged: "q4" },
      })
    )
    expect(WHISPER_CACHE_DIR).toBe("/tmp/ghost-whisper-test/models/whisper")
  })
})

describe("GET /api/voice/whisper?ensure=1 with a cached model", () => {
  const onnxDir = path.join(WHISPER_CACHE_DIR, WHISPER_MODEL_ID, "onnx")
  afterEach(() => fs.rmSync(WHISPER_CACHE_DIR, { recursive: true, force: true }))

  it("reports loading (not downloading) when the ONNX files are on disk", async () => {
    fs.mkdirSync(onnxDir, { recursive: true })
    for (const file of WHISPER_ONNX_FILES) fs.writeFileSync(path.join(onnxDir, file), "")
    transformers.pipeline.mockReturnValue(new Promise(() => {}))
    const response = await GET(new Request("http://localhost/api/voice/whisper?ensure=1"))
    expect(await response.json()).toMatchObject({ state: "loading" })
  })

  it("reports downloading when they aren't", async () => {
    fs.rmSync(WHISPER_CACHE_DIR, { recursive: true, force: true })
    transformers.pipeline.mockReturnValue(new Promise(() => {}))
    const response = await GET(new Request("http://localhost/api/voice/whisper?ensure=1"))
    expect(await response.json()).toMatchObject({ state: "downloading" })
  })
})

describe("POST /api/voice/whisper", () => {
  const post = (body: BodyInit, type: string, query = "") =>
    POST(
      new Request(`http://localhost/api/voice/whisper${query}`, {
        method: "POST",
        headers: { "content-type": type },
        body,
      })
    )

  it("rejects an empty binary body", async () => {
    const response = await post(new Uint8Array(0), "application/octet-stream")
    expect(response.status).toBe(400)
  })

  it("rejects a binary body that isn't float32 PCM", async () => {
    const response = await post(new Uint8Array(3), "application/octet-stream")
    expect(response.status).toBe(400)
  })

  it("rejects an unknown language", async () => {
    const pcm = new Float32Array(16)
    const response = await post(pcm.buffer, "application/octet-stream", "?language=de")
    expect(response.status).toBe(400)
  })

  it("rejects empty, missing or non-numeric JSON samples", async () => {
    for (const body of ["{}", '{"samples":[]}', '{"samples":["a"]}', "not json"]) {
      const response = await post(body, "application/json")
      expect(response.status).toBe(400)
    }
  })

  it("transcribes valid PCM with the chosen language", async () => {
    const transcriber = vi.fn().mockResolvedValue({ text: "  Привет, мир  " })
    transformers.pipeline.mockResolvedValue(transcriber)
    const response = await post(
      JSON.stringify({ samples: [0, 0.1, -0.1], language: "ru" }),
      "application/json"
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ text: "Привет, мир", language: "ru" })
    expect(transcriber).toHaveBeenCalledWith(
      expect.any(Float32Array),
      expect.objectContaining({ task: "transcribe", language: "russian" })
    )
  })

  it("transcribes valid PCM with Ukrainian (uk)", async () => {
    const transcriber = vi.fn().mockResolvedValue({ text: "  Привіт, світе  " })
    transformers.pipeline.mockResolvedValue(transcriber)
    const pcm = speech(160)
    const response = await post(pcm.buffer, "application/octet-stream", "?language=uk")
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ text: "Привіт, світе", language: "uk" })
    expect(transcriber).toHaveBeenCalledWith(
      expect.any(Float32Array),
      expect.objectContaining({ task: "transcribe", language: "ukrainian" })
    )
  })
})

import { beforeEach, describe, expect, it, vi } from "vitest"

const transformers = vi.hoisted(() => ({ pipeline: vi.fn() }))

vi.mock("@/db", () => ({ DATA_DIR: "/tmp/ghost-whisper-test", DB_PATH: ":memory:" }))
// Never download the real model in tests
vi.mock("@huggingface/transformers", () => ({
  env: {},
  pipeline: transformers.pipeline,
}))

import { GET, POST } from "@/app/api/voice/whisper/route"
import { resampleTo16k } from "@/components/thread/dictation"
import {
  WHISPER_CACHE_DIR,
  WHISPER_MODEL_ID,
  whisperLanguageParam,
} from "@/lib/voice/whisper"

beforeEach(() => {
  delete (globalThis as { __ghostWhisper?: unknown }).__ghostWhisper
  transformers.pipeline.mockReset()
})

describe("whisperLanguageParam", () => {
  it("maps ru and en to Whisper language names", () => {
    expect(whisperLanguageParam("ru")).toBe("russian")
    expect(whisperLanguageParam("en")).toBe("english")
  })

  it("leaves auto undefined so Whisper detects the language", () => {
    expect(whisperLanguageParam("auto")).toBeUndefined()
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
      model: "onnx-community/whisper-medium",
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
})

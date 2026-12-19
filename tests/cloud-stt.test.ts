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

const state = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
  pipeline: vi.fn(),
}))

vi.mock("@/db", () => ({
  get db() {
    return state.conn!.db
  },
  get sqlite() {
    return state.conn!.sqlite
  },
  DATA_DIR: "/tmp/ghost-cloud-stt-test",
  DB_PATH: ":memory:",
}))

vi.mock("@huggingface/transformers", () => ({
  env: {},
  pipeline: state.pipeline,
  Tensor: class {
    constructor(
      public type: string,
      public data: unknown,
      public dims: number[]
    ) {}
  },
}))

const { GET, POST } = await import("@/app/api/voice/whisper/route")
const {
  encodePcm16kToWav,
  GROQ_STT_URL,
  OPENAI_STT_URL,
  XAI_STT_URL,
  resolveCloudSttConfig,
  resolveSttModel,
  sttOptionLabel,
  sttPresetFromLabel,
  transcribeWithCloudStt,
} = await import("@/lib/voice/cloud-stt")

const speech = (length = 1600) =>
  Float32Array.from(
    { length },
    (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / 16_000)
  )

beforeEach(() => {
  delete (globalThis as { __ghostWhisper?: unknown }).__ghostWhisper
  state.conn = openTestDb()
  state.pipeline.mockReset()
  vi.stubEnv("GROQ_API_KEY", "")
  vi.stubEnv("OPENAI_API_KEY", "")
  vi.stubEnv("XAI_API_KEY", "")
})

afterEach(() => {
  state.conn?.sqlite.close()
  state.conn = null
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("encodePcm16kToWav", () => {
  it("writes a valid 44-byte RIFF/WAVE header and 16-bit signed LE PCM samples", () => {
    const pcm = Float32Array.from([0, 1, -1, 0.5, -0.5, 1.8, -1.8, Number.NaN])
    const wav = encodePcm16kToWav(pcm)

    expect(wav.byteLength).toBe(44 + pcm.length * 2)
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    const ascii = (start: number, len: number) =>
      String.fromCharCode(...wav.slice(start, start + len))

    expect(ascii(0, 4)).toBe("RIFF")
    expect(view.getUint32(4, true)).toBe(36 + pcm.length * 2)
    expect(ascii(8, 4)).toBe("WAVE")
    expect(ascii(12, 4)).toBe("fmt ")
    expect(view.getUint32(16, true)).toBe(16) // PCM subchunk size
    expect(view.getUint16(20, true)).toBe(1) // AudioFormat = PCM
    expect(view.getUint16(22, true)).toBe(1) // Mono
    expect(view.getUint32(24, true)).toBe(16_000) // SampleRate
    expect(view.getUint32(28, true)).toBe(32_000) // ByteRate
    expect(view.getUint16(32, true)).toBe(2) // BlockAlign
    expect(view.getUint16(34, true)).toBe(16) // BitsPerSample
    expect(ascii(36, 4)).toBe("data")
    expect(view.getUint32(40, true)).toBe(pcm.length * 2)

    const samples = Array.from({ length: pcm.length }, (_, i) =>
      view.getInt16(44 + i * 2, true)
    )
    expect(samples).toEqual([0, 32767, -32768, 16384, -16384, 32767, -32768, 0])
  })
})

describe("Cloud STT configuration helpers", () => {
  it("resolves default and supported models per provider", () => {
    expect(resolveSttModel("groq")).toBe("whisper-large-v3")
    expect(resolveSttModel("groq", "whisper-large-v3-turbo")).toBe(
      "whisper-large-v3-turbo"
    )
    expect(resolveSttModel("groq", "gpt-4o-transcribe")).toBe("whisper-large-v3")
    expect(resolveSttModel("openai")).toBe("gpt-4o-transcribe")
    expect(resolveSttModel("openai", "whisper-1")).toBe("whisper-1")
    expect(resolveSttModel("openai", "whisper-large-v3")).toBe("gpt-4o-transcribe")
    expect(resolveSttModel("xai")).toBe("grok-voice-transcribe-2.0")
    expect(resolveSttModel("xai", "grok-voice-transcribe-2.0")).toBe(
      "grok-voice-transcribe-2.0"
    )
    expect(resolveSttModel("xai", "whisper-1")).toBe("grok-voice-transcribe-2.0")
  })

  it("maps UI preset labels to provider and model and back", () => {
    expect(sttOptionLabel("local")).toBe("Local (Whisper Medium)")
    expect(sttOptionLabel("groq", "whisper-large-v3")).toBe("Groq (whisper-large-v3)")
    expect(sttOptionLabel("groq", "whisper-large-v3-turbo")).toBe(
      "Groq Turbo (whisper-large-v3-turbo)"
    )
    expect(sttOptionLabel("openai", "gpt-4o-transcribe")).toBe(
      "OpenAI (gpt-4o-transcribe)"
    )
    expect(sttOptionLabel("xai", "grok-voice-transcribe-2.0")).toBe(
      "Grok Streaming (grok-voice-transcribe-2.0)"
    )
    expect(sttPresetFromLabel("Groq Turbo (whisper-large-v3-turbo)")).toEqual({
      label: "Groq Turbo (whisper-large-v3-turbo)",
      provider: "groq",
      model: "whisper-large-v3-turbo",
    })
    expect(sttPresetFromLabel("Grok Streaming (grok-voice-transcribe-2.0)")).toEqual({
      label: "Grok Streaming (grok-voice-transcribe-2.0)",
      provider: "xai",
      model: "grok-voice-transcribe-2.0",
    })
  })

  it("returns null when local is selected or cloud API key is missing", () => {
    expect(resolveCloudSttConfig({ provider: "local", groqKey: "gsk_123" })).toBeNull()
    expect(resolveCloudSttConfig({ provider: "groq", groqEnv: "" })).toBeNull()
    expect(resolveCloudSttConfig({ provider: "openai", openaiEnv: "" })).toBeNull()
    expect(resolveCloudSttConfig({ provider: "xai", xaiEnv: "" })).toBeNull()
    expect(
      resolveCloudSttConfig({
        provider: "xai",
        xaiEnv: "xai_env_fallback",
      })
    ).toEqual({
      provider: "xai",
      model: "grok-voice-transcribe-2.0",
      apiKey: "xai_env_fallback",
    })
    expect(
      resolveCloudSttConfig({
        provider: "groq",
        model: "whisper-large-v3-turbo",
        groqKey: "gsk_saved",
        groqEnv: "gsk_env",
      })
    ).toEqual({
      provider: "groq",
      model: "whisper-large-v3-turbo",
      apiKey: "gsk_saved",
    })
  })
})

describe("transcribeWithCloudStt", () => {
  it("sends multipart WAV and language=uk to Groq", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "  Привіт, світе!  " }))
    )
    const result = await transcribeWithCloudStt(speech(), {
      provider: "groq",
      model: "whisper-large-v3-turbo",
      apiKey: "gsk_test",
      language: "uk",
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result).toEqual({
      text: "Привіт, світе!",
      language: "uk",
      provider: "groq",
      model: "whisper-large-v3-turbo",
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(GROQ_STT_URL)
    expect(init.method).toBe("POST")
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer gsk_test")
    expect(init.body).toBeInstanceOf(FormData)
    const form = init.body as FormData
    expect(form.get("model")).toBe("whisper-large-v3-turbo")
    expect(form.get("language")).toBe("uk")
    const file = form.get("file") as File
    expect(file.name).toBe("audio.wav")
    const header = new Uint8Array(await file.arrayBuffer()).slice(0, 4)
    expect(String.fromCharCode(...header)).toBe("RIFF")
  })

  it("omits language when auto and sends OpenAI whisper-1 or gpt-4o-transcribe", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "Hello from OpenAI" }))
    )
    const result = await transcribeWithCloudStt(speech(), {
      provider: "openai",
      model: "whisper-1",
      apiKey: "sk-test",
      language: "auto",
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result).toEqual({
      text: "Hello from OpenAI",
      language: "auto",
      provider: "openai",
      model: "whisper-1",
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(OPENAI_STT_URL)
    const form = init.body as FormData
    expect(form.get("model")).toBe("whisper-1")
    expect(form.get("language")).toBeNull()
  })

  it("sends batch transcription to xAI Grok endpoint with grok-voice-transcribe-2.0", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "  Hello from Grok  " }))
    )
    const result = await transcribeWithCloudStt(speech(), {
      provider: "xai",
      apiKey: "xai-batch-key",
      language: "en",
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result).toEqual({
      text: "Hello from Grok",
      language: "en",
      provider: "xai",
      model: "grok-voice-transcribe-2.0",
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(XAI_STT_URL)
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer xai-batch-key"
    )
    const form = init.body as FormData
    expect(form.get("model")).toBe("grok-voice-transcribe-2.0")
    expect(form.get("language")).toBe("en")
  })

  it("returns empty text on silence without calling the cloud endpoint", async () => {
    const fetchMock = vi.fn()
    const result = await transcribeWithCloudStt(new Float32Array(1600), {
      provider: "groq",
      apiKey: "gsk_test",
      language: "uk",
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(result).toEqual({
      text: "",
      language: "uk",
      provider: "groq",
      model: "whisper-large-v3",
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("/api/voice/whisper with Cloud STT and fallback", () => {
  const postAudio = (pcm: Float32Array, query = "") =>
    POST(
      new Request(`http://localhost/api/voice/whisper${query}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Blob([pcm.buffer as ArrayBuffer]),
      })
    )

  it("returns ready on GET ?ensure=1 without downloading local Whisper when Groq is active", async () => {
    state
      .conn!.db.insert(schema.settings)
      .values([
        { key: "ghost.stt_provider", value: "groq" },
        { key: "ghost.stt_model", value: "whisper-large-v3" },
        { key: "groq_api_key", value: "gsk_live_key" },
      ])
      .run()

    const response = await GET(new Request("http://localhost/api/voice/whisper?ensure=1"))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      state: "ready",
      progress: 100,
      file: null,
      model: "groq/whisper-large-v3",
      error: null,
      provider: "groq",
    })
    expect(state.pipeline).not.toHaveBeenCalled()
  })

  it("routes POST to Groq and uses saved Ukrainian call language when language is omitted", async () => {
    state
      .conn!.db.insert(schema.settings)
      .values([
        { key: "ghost.stt_provider", value: "groq" },
        { key: "groq_api_key", value: "gsk_live_key" },
        { key: "ghost.call_language", value: "Ukrainian" },
      ])
      .run()

    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "Добрий день" }))
    )
    vi.stubGlobal("fetch", fetchMock)

    const response = await postAudio(speech())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      text: "Добрий день",
      language: "uk",
      provider: "groq",
      model: "whisper-large-v3",
    })
    expect(state.pipeline).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(GROQ_STT_URL)
    const form = init.body as FormData
    expect(form.get("model")).toBe("whisper-large-v3")
    expect(form.get("language")).toBe("uk")
  })

  it("routes POST to OpenAI gpt-4o-transcribe without loading local Whisper", async () => {
    state
      .conn!.db.insert(schema.settings)
      .values([
        { key: "ghost.stt_provider", value: "openai" },
        { key: "ghost.stt_model", value: "gpt-4o-transcribe" },
        { key: "openai_api_key", value: "sk-openai-live" },
      ])
      .run()

    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "Слава Україні" }))
    )
    vi.stubGlobal("fetch", fetchMock)

    const response = await postAudio(speech(), "?language=uk")
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      text: "Слава Україні",
      language: "uk",
      provider: "openai",
      model: "gpt-4o-transcribe",
    })
    expect(state.pipeline).not.toHaveBeenCalled()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(OPENAI_STT_URL)
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer sk-openai-live"
    )
  })

  it("falls back to local Whisper when cloud provider is selected without an API key", async () => {
    state
      .conn!.db.insert(schema.settings)
      .values([
        { key: "ghost.stt_provider", value: "groq" },
        { key: "ghost.stt_model", value: "whisper-large-v3" },
      ])
      .run()

    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const transcriber = vi.fn().mockResolvedValue({ text: "Локальний текст" })
    state.pipeline.mockResolvedValue(transcriber)

    const response = await postAudio(speech(), "?language=uk")
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ text: "Локальний текст", language: "uk" })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(state.pipeline).toHaveBeenCalledTimes(1)
    expect(transcriber).toHaveBeenCalledWith(
      expect.any(Float32Array),
      expect.objectContaining({ task: "transcribe", language: "ukrainian" })
    )
  })

  it("uses local Whisper when provider is local even if cloud env keys are set", async () => {
    vi.stubEnv("GROQ_API_KEY", "gsk_env_key")
    vi.stubEnv("OPENAI_API_KEY", "sk_env_key")
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const transcriber = vi.fn().mockResolvedValue({ text: "local only" })
    state.pipeline.mockResolvedValue(transcriber)

    const response = await postAudio(speech(), "?language=en")
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ text: "local only", language: "en" })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(state.pipeline).toHaveBeenCalledTimes(1)
  })

  it("surfaces Cloud STT API errors without downloading local Whisper", async () => {
    state
      .conn!.db.insert(schema.settings)
      .values([
        { key: "ghost.stt_provider", value: "groq" },
        { key: "groq_api_key", value: "gsk_bad" },
      ])
      .run()

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { message: "Invalid API Key" } }), {
            status: 401,
          })
      )
    )

    const response = await postAudio(speech(), "?language=uk")
    expect(response.status).toBe(500)
    const body = (await response.json()) as {
      error: string
      status: { provider: string }
    }
    expect(body.error).toContain("Groq transcription failed (401): Invalid API Key")
    expect(body.status.provider).toBe("groq")
    expect(state.pipeline).not.toHaveBeenCalled()
  })

  it("returns ready with streaming:true on GET and routes batch POST to xAI Grok", async () => {
    state
      .conn!.db.insert(schema.settings)
      .values([
        { key: "ghost.stt_provider", value: "xai" },
        { key: "ghost.stt_model", value: "grok-voice-transcribe-2.0" },
        { key: "xai_api_key", value: "xai-live-secret" },
      ])
      .run()

    const statusRes = await GET(
      new Request("http://localhost/api/voice/whisper?ensure=1")
    )
    expect(statusRes.status).toBe(200)
    expect(await statusRes.json()).toEqual({
      state: "ready",
      progress: 100,
      file: null,
      model: "xai/grok-voice-transcribe-2.0",
      error: null,
      provider: "xai",
      streaming: true,
    })

    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "Voice call reply" }))
    )
    vi.stubGlobal("fetch", fetchMock)

    const postRes = await postAudio(speech(), "?language=en")
    expect(postRes.status).toBe(200)
    expect(await postRes.json()).toEqual({
      text: "Voice call reply",
      language: "en",
      provider: "xai",
      model: "grok-voice-transcribe-2.0",
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(XAI_STT_URL)
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer xai-live-secret"
    )
    expect(state.pipeline).not.toHaveBeenCalled()
  })
})

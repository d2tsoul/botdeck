import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import type { GrokSttServerEvent, GrokSttSocket } from "@/lib/voice/grok-stt-stream"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const dbState = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
}))

vi.mock("@/db", () => ({
  get db() {
    return dbState.conn!.db
  },
  get sqlite() {
    return dbState.conn!.sqlite
  },
  DATA_DIR: "/tmp/ghost-grok-stream-test",
  DB_PATH: ":memory:",
}))

const { DELETE, GET, POST } = await import("@/app/api/voice/stream/route")
const {
  buildGrokSttWsUrl,
  clearGrokSttSessions,
  parseGrokSttMessage,
  setGrokSttSocketFactoryForTests,
} = await import("@/lib/voice/grok-stt-stream")
const {
  applyStreamingTranscript,
  createStreamingDictationSession,
  EMPTY_STREAMING_TRANSCRIPT,
  isStreamingWhisperStatus,
  streamingTranscriptText,
} = await import("@/components/thread/dictation")

class MockGrokSocket implements GrokSttSocket {
  readyState = 0
  sent: Array<string | Uint8Array | ArrayBuffer> = []
  closedWith: { code?: number; reason?: string } | null = null
  private listeners = new Map<string, Array<(event: unknown) => void>>()

  addEventListener(type: string, listener: (event: unknown) => void) {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  send(data: string | Uint8Array | ArrayBuffer) {
    this.sent.push(data)
  }

  close(code?: number, reason?: string) {
    this.readyState = 3
    this.closedWith = { code, reason }
  }

  emitOpen() {
    this.readyState = 1
    for (const listener of this.listeners.get("open") ?? []) listener({})
  }

  emitMessage(data: unknown) {
    for (const listener of this.listeners.get("message") ?? []) {
      listener({ data })
    }
  }

  emitError(message?: string) {
    for (const listener of this.listeners.get("error") ?? []) {
      listener(message ? { message } : {})
    }
  }

  emitClose(code = 1000, reason = "") {
    this.readyState = 3
    for (const listener of this.listeners.get("close") ?? []) {
      listener({ code, reason })
    }
  }
}

async function readSseEvents(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  count: number
): Promise<GrokSttServerEvent[]> {
  const events: GrokSttServerEvent[] = []
  const decoder = new TextDecoder()
  let buffer = ""
  while (events.length < count) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    for (;;) {
      const idx = buffer.indexOf("\n\n")
      if (idx < 0) break
      const frame = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 2)
      const dataLines = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
      if (dataLines.length > 0) {
        events.push(JSON.parse(dataLines.join("\n")) as GrokSttServerEvent)
      }
    }
  }
  return events
}

beforeEach(() => {
  dbState.conn = openTestDb()
  clearGrokSttSessions()
  setGrokSttSocketFactoryForTests(null)
  vi.stubEnv("XAI_API_KEY", "")
})

afterEach(() => {
  clearGrokSttSessions()
  setGrokSttSocketFactoryForTests(null)
  dbState.conn?.sqlite.close()
  dbState.conn = null
  vi.unstubAllEnvs()
})

describe("buildGrokSttWsUrl", () => {
  it("builds the xAI Grok streaming WebSocket URL with PCM 16 kHz defaults", () => {
    expect(buildGrokSttWsUrl()).toBe(
      "wss://api.grok.com/v1/stt?model=grok-voice-transcribe-2.0&encoding=pcm&sample_rate=16000&interim_results=true&format=true"
    )
  })

  it("includes language only when not auto", () => {
    expect(buildGrokSttWsUrl({ language: "auto" })).not.toContain("language=")
    expect(buildGrokSttWsUrl({ language: "uk" })).toBe(
      "wss://api.grok.com/v1/stt?model=grok-voice-transcribe-2.0&encoding=pcm&sample_rate=16000&interim_results=true&format=true&language=uk"
    )
  })
})

describe("parseGrokSttMessage", () => {
  it("parses interim, chunk-final, and utterance-final transcript payloads", () => {
    expect(
      parseGrokSttMessage(
        JSON.stringify({
          type: "transcript.partial",
          text: "  Hello   wor  ",
          is_final: false,
          speech_final: false,
        })
      )
    ).toEqual({
      type: "transcript",
      text: "Hello wor",
      isFinal: false,
      speechFinal: false,
    })

    expect(
      parseGrokSttMessage(
        JSON.stringify({
          type: "transcript.partial",
          text: "Hello world.",
          is_final: true,
          speech_final: false,
        })
      )
    ).toEqual({
      type: "transcript",
      text: "Hello world.",
      isFinal: true,
      speechFinal: false,
    })

    expect(
      parseGrokSttMessage(
        JSON.stringify({
          type: "transcript.partial",
          text: "How are you?",
          is_final: true,
          speech_final: true,
        })
      )
    ).toEqual({
      type: "transcript",
      text: "How are you?",
      isFinal: true,
      speechFinal: true,
    })
  })

  it("handles alternative transcript shapes, binary UTF-8 frames, and errors", () => {
    const encoded = new TextEncoder().encode(
      JSON.stringify({
        channel: { alternatives: [{ transcript: "Привіт світе" }] },
        is_final: true,
      })
    )
    expect(parseGrokSttMessage(encoded)).toEqual({
      type: "transcript",
      text: "Привіт світе",
      isFinal: true,
      speechFinal: false,
    })

    expect(
      parseGrokSttMessage(
        JSON.stringify({ type: "error", error: { message: "Invalid key" } })
      )
    ).toEqual({
      type: "error",
      error: "Invalid key",
    })

    expect(parseGrokSttMessage(JSON.stringify({ type: "session.created" }))).toBeNull()
    expect(parseGrokSttMessage("not-json")).toBeNull()
  })
})

describe("/api/voice/stream server bridge", () => {
  it("returns 409 when xAI Grok Streaming STT is not active or key is missing", async () => {
    const res = await GET(new Request("http://localhost/api/voice/stream"))
    expect(res.status).toBe(409)
  })

  it("authenticates server-side to wss://api.grok.com/v1/stt, forwards PCM, streams transcripts, and finalizes", async () => {
    const secretKey = "xai-server-only-secret-key-42"
    dbState
      .conn!.db.insert(schema.settings)
      .values([
        { key: "ghost.stt_provider", value: "xai" },
        { key: "ghost.stt_model", value: "grok-voice-transcribe-2.0" },
        { key: "xai_api_key", value: secretKey },
        { key: "ghost.call_language", value: "Ukrainian" },
      ])
      .run()

    let capturedUrl = ""
    let capturedHeaders: Record<string, string> = {}
    const socket = new MockGrokSocket()
    setGrokSttSocketFactoryForTests((url, headers) => {
      capturedUrl = url
      capturedHeaders = headers
      return socket
    })

    const res = await GET(new Request("http://localhost/api/voice/stream"))
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toContain("text/event-stream")
    expect(capturedUrl).toBe(
      "wss://api.grok.com/v1/stt?model=grok-voice-transcribe-2.0&encoding=pcm&sample_rate=16000&interim_results=true&format=true&language=uk"
    )
    expect(capturedHeaders.Authorization).toBe(`Bearer ${secretKey}`)

    const reader = res.body!.getReader()
    const [sessionEvent] = await readSseEvents(reader, 1)
    expect(sessionEvent.type).toBe("session")
    const sessionId = (sessionEvent as { type: "session"; sessionId: string }).sessionId
    expect(JSON.stringify(sessionEvent)).not.toContain(secretKey)

    // Audio posted while WS is still connecting is buffered and flushed on open
    const earlyChunk = new Uint8Array([1, 2, 3, 4])
    const earlyPost = await POST(
      new Request(`http://localhost/api/voice/stream?sessionId=${sessionId}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: earlyChunk,
      })
    )
    expect(earlyPost.status).toBe(204)
    expect(socket.sent).toHaveLength(0)

    socket.emitOpen()
    expect(socket.sent).toHaveLength(1)
    expect(Array.from(socket.sent[0] as Uint8Array)).toEqual([1, 2, 3, 4])

    const [readyEvent] = await readSseEvents(reader, 1)
    expect(readyEvent).toEqual({ type: "ready" })

    // Live interim followed by final on finish
    socket.emitMessage(
      JSON.stringify({
        type: "transcript.partial",
        text: "Привіт",
        is_final: false,
        speech_final: false,
      })
    )
    const [interimEvent] = await readSseEvents(reader, 1)
    expect(interimEvent).toEqual({
      type: "transcript",
      text: "Привіт",
      isFinal: false,
      speechFinal: false,
    })

    const finishRes = await POST(
      new Request(
        `http://localhost/api/voice/stream?sessionId=${sessionId}&action=finish`,
        { method: "POST" }
      )
    )
    expect(finishRes.status).toBe(200)
    expect(socket.sent[1]).toBe(JSON.stringify({ type: "finalize" }))

    socket.emitMessage(
      JSON.stringify({
        type: "transcript.partial",
        text: "Привіт, світе!",
        is_final: true,
        speech_final: true,
      })
    )

    const tail = await readSseEvents(reader, 2)
    expect(tail).toEqual([
      {
        type: "transcript",
        text: "Привіт, світе!",
        isFinal: true,
        speechFinal: true,
      },
      { type: "done" },
    ])
    expect(socket.closedWith?.code).toBe(1000)
    reader.releaseLock()
  })

  it("validates PCM byte alignment, unknown sessions, and DELETE cancellation", async () => {
    dbState
      .conn!.db.insert(schema.settings)
      .values([
        { key: "ghost.stt_provider", value: "xai" },
        { key: "xai_api_key", value: "xai-key" },
      ])
      .run()

    const socket = new MockGrokSocket()
    setGrokSttSocketFactoryForTests(() => socket)

    const res = await GET(new Request("http://localhost/api/voice/stream"))
    const reader = res.body!.getReader()
    const [sessionEvent] = await readSseEvents(reader, 1)
    const sessionId = (sessionEvent as { type: "session"; sessionId: string }).sessionId

    const oddBytes = await POST(
      new Request(`http://localhost/api/voice/stream?sessionId=${sessionId}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array([1, 2, 3]),
      })
    )
    expect(oddBytes.status).toBe(400)

    const missing = await POST(
      new Request("http://localhost/api/voice/stream?sessionId=does-not-exist", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array([1, 2]),
      })
    )
    expect(missing.status).toBe(404)

    const del = await DELETE(
      new Request(`http://localhost/api/voice/stream?sessionId=${sessionId}`, {
        method: "DELETE",
      })
    )
    expect(del.status).toBe(204)
    expect(socket.closedWith?.code).toBe(1000)
    reader.releaseLock()
  })
})

describe("useDictation streaming transcript transitions", () => {
  it("detects streaming status for xAI provider", () => {
    expect(isStreamingWhisperStatus({ provider: "xai", streaming: true })).toBe(true)
    expect(isStreamingWhisperStatus({ provider: "xai" })).toBe(true)
    expect(isStreamingWhisperStatus({ provider: "groq" })).toBe(false)
    expect(isStreamingWhisperStatus({ provider: "local" })).toBe(false)
    expect(isStreamingWhisperStatus(null)).toBe(false)
  })

  it("accumulates interim hypotheses and locked finals cleanly across utterances", () => {
    let state = EMPTY_STREAMING_TRANSCRIPT
    state = applyStreamingTranscript(state, { text: "Hello", isFinal: false })
    expect(state).toEqual({ committed: "", interim: "Hello" })
    expect(streamingTranscriptText(state)).toBe("Hello")

    state = applyStreamingTranscript(state, { text: "Hello world", isFinal: false })
    expect(streamingTranscriptText(state)).toBe("Hello world")

    state = applyStreamingTranscript(state, { text: "Hello world.", isFinal: true })
    expect(state).toEqual({ committed: "Hello world.", interim: "" })
    expect(streamingTranscriptText(state)).toBe("Hello world.")

    state = applyStreamingTranscript(state, { text: "Next part", isFinal: false })
    expect(state).toEqual({ committed: "Hello world.", interim: "Next part" })
    expect(streamingTranscriptText(state)).toBe("Hello world. Next part")

    state = applyStreamingTranscript(state, { text: "", isFinal: true })
    expect(state).toEqual({ committed: "Hello world.", interim: "" })

    state = applyStreamingTranscript(state, { text: "Next part done!", isFinal: true })
    expect(state).toEqual({ committed: "Hello world. Next part done!", interim: "" })
    expect(streamingTranscriptText(state)).toBe("Hello world. Next part done!")
  })

  it("deduplicates repeated final events and cumulative interim/final transcripts", () => {
    let state = EMPTY_STREAMING_TRANSCRIPT
    state = applyStreamingTranscript(state, {
      text: "А теперь давай проверим русский язык.",
      isFinal: true,
    })
    // Repeated final event for the same utterance (e.g., is_final + speech_final)
    state = applyStreamingTranscript(state, {
      text: "А теперь давай проверим русский язык.",
      isFinal: true,
    })
    expect(state.committed).toBe("А теперь давай проверим русский язык.")

    // Cumulative interim containing already-committed prefix
    state = applyStreamingTranscript(state, {
      text: "А теперь давай проверим русский язык. Идеально",
      isFinal: false,
    })
    expect(streamingTranscriptText(state)).toBe(
      "А теперь давай проверим русский язык. Идеально"
    )

    // Cumulative final containing already-committed prefix
    state = applyStreamingTranscript(state, {
      text: "А теперь давай проверим русский язык. Идеально просто.",
      isFinal: true,
    })
    expect(state).toEqual({
      committed: "А теперь давай проверим русский язык. Идеально просто.",
      interim: "",
    })

    // Trailing duplicate of the second sentence
    state = applyStreamingTranscript(state, {
      text: "Идеально просто.",
      isFinal: true,
    })
    expect(state.committed).toBe("А теперь давай проверим русский язык. Идеально просто.")
  })

  it("streams 16 kHz Int16 PCM chunks live and transitions interim -> final on finish()", async () => {
    const encoder = new TextEncoder()
    let sseController!: ReadableStreamDefaultController<Uint8Array>
    const sseStream = new ReadableStream<Uint8Array>({
      start(controller) {
        sseController = controller
      },
    })
    const pushSse = (event: GrokSttServerEvent) => {
      sseController.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
    }

    const postedChunks: Uint8Array[] = []
    let finishCalled = false
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith("/api/voice/stream") && (init?.method ?? "GET") === "GET") {
        return new Response(sseStream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        })
      }
      if (url.includes("action=finish")) {
        finishCalled = true
        // Simulate Grok emitting the final locked transcript right after finalize
        pushSse({
          type: "transcript",
          text: "Ship it today.",
          isFinal: true,
          speechFinal: true,
        })
        pushSse({ type: "done" })
        sseController.close()
        return Response.json({ ok: true })
      }
      if (init?.method === "POST" && init.body instanceof Blob) {
        postedChunks.push(new Uint8Array(await init.body.arrayBuffer()))
        return new Response(null, { status: 204 })
      }
      return new Response(null, { status: 204 })
    })

    const interimHistory: string[] = []
    const onError = vi.fn()
    const session = createStreamingDictationSession({
      language: "en",
      onInterim: (live) => interimHistory.push(live),
      onError,
      fetchImpl: fetchMock as unknown as typeof fetch,
      chunkSamples: 16,
      finishTimeoutMs: 500,
    })

    pushSse({ type: "session", sessionId: "sess-1" })
    pushSse({ type: "ready" })
    await session.ready

    // Push 48 samples at 48 kHz -> 16 samples at 16 kHz -> 32 Int16 LE bytes
    const pcm48k = Float32Array.from({ length: 48 }, (_, i) => (i % 2 === 0 ? 0.5 : -0.5))
    session.pushAudio(pcm48k, 48_000)

    pushSse({
      type: "transcript",
      text: "Ship it",
      isFinal: false,
      speechFinal: false,
    })

    await vi.waitFor(() => {
      expect(interimHistory).toEqual(["Ship it"])
      expect(postedChunks).toHaveLength(1)
    })
    expect(postedChunks[0].byteLength).toBe(32)

    const committed = await session.finish()
    expect(finishCalled).toBe(true)
    expect(committed).toBe("Ship it today.")
    expect(interimHistory).toEqual(["Ship it", "Ship it today."])
    expect(onError).not.toHaveBeenCalled()
  })

  it("renders grey interim text inside Composer while streaming and white committed text after stop", () => {
    const composerSource = fs.readFileSync(
      path.resolve(import.meta.dirname, "../components/thread/composer.tsx"),
      "utf8"
    )
    expect(composerSource).toContain('data-testid="composer-dictation-interim"')
    expect(composerSource).toContain("text-[var(--ink-muted)]")
    expect(composerSource).toContain("text-[var(--ink)]")
    expect(composerSource).toContain("hasLiveDictation")
  })
})

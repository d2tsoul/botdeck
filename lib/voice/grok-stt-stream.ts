// Server-side streaming bridge for xAI Grok WebSocket STT (wss://api.grok.com/v1/stt).
// Keeps the xAI API key strictly on the server: browsers talk to /api/voice/stream
// over localhost SSE + binary PCM chunk POSTs while this module maintains the
// authenticated upstream WebSocket to xAI.

import crypto from "node:crypto"

import { DEFAULT_XAI_STT_MODEL, XAI_STT_WS_URL } from "@/lib/voice/cloud-stt"
import type { WhisperLanguage } from "@/lib/voice/whisper"

export const GROK_STT_SAMPLE_RATE = 16_000
const WS_CONNECTING = 0
const WS_OPEN = 1
const MAX_PENDING_AUDIO_CHUNKS = 256
const DEFAULT_IDLE_TIMEOUT_MS = 60_000
const DEFAULT_MAX_SESSION_MS = 10 * 60_000
const DEFAULT_FINISH_TIMEOUT_MS = 1_200
const DEFAULT_FINISH_GRACE_MS = 120

export type GrokSttTranscriptEvent = {
  type: "transcript"
  text: string
  isFinal: boolean
  speechFinal: boolean
}

export type GrokSttErrorEvent = {
  type: "error"
  error: string
}

export type GrokSttServerEvent =
  | { type: "session"; sessionId: string }
  | { type: "ready" }
  | GrokSttTranscriptEvent
  | GrokSttErrorEvent
  | { type: "done" }

export type GrokSttParsedMessage = GrokSttTranscriptEvent | GrokSttErrorEvent

export type GrokSttSocket = {
  readonly readyState: number
  send(data: string | Uint8Array | ArrayBuffer): void
  close(code?: number, reason?: string): void
  addEventListener(type: string, listener: (event: unknown) => void): void
}

export type GrokSttSocketFactory = (
  url: string,
  headers: Record<string, string>
) => GrokSttSocket

export function buildGrokSttWsUrl({
  model = DEFAULT_XAI_STT_MODEL,
  language = "auto",
  sampleRate = GROK_STT_SAMPLE_RATE,
}: {
  model?: string | null
  language?: WhisperLanguage
  sampleRate?: number
} = {}): string {
  const url = new URL(XAI_STT_WS_URL)
  url.searchParams.set("model", model?.trim() || DEFAULT_XAI_STT_MODEL)
  url.searchParams.set("encoding", "pcm")
  url.searchParams.set("sample_rate", String(sampleRate))
  url.searchParams.set("interim_results", "true")
  url.searchParams.set("format", "true")
  if (language && language !== "auto") {
    url.searchParams.set("language", language)
  }
  return url.toString()
}

function decodeWsMessageData(raw: unknown): string | null {
  if (typeof raw === "string") return raw
  if (raw instanceof Uint8Array) return new TextDecoder().decode(raw)
  if (raw instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(raw))
  return null
}

function extractTranscriptText(payload: Record<string, unknown>): string | null {
  if (typeof payload.text === "string") return payload.text
  if (typeof payload.transcript === "string") return payload.transcript
  const channel = payload.channel as {
    alternatives?: Array<{ transcript?: unknown }>
  } | null
  if (typeof channel?.alternatives?.[0]?.transcript === "string") {
    return channel.alternatives[0].transcript
  }
  const results = payload.results as
    Array<{ alternatives?: Array<{ transcript?: unknown }> }> | undefined
  if (typeof results?.[0]?.alternatives?.[0]?.transcript === "string") {
    return results[0].alternatives[0].transcript
  }
  return null
}

export function parseGrokSttMessage(raw: unknown): GrokSttParsedMessage | null {
  const str = decodeWsMessageData(raw)
  if (!str) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(str)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
  const payload = parsed as Record<string, unknown>

  if (payload.type === "error" || payload.error !== undefined) {
    let detail = "Grok streaming transcription failed."
    if (typeof payload.error === "string" && payload.error.trim()) {
      detail = payload.error.trim()
    } else if (
      payload.error &&
      typeof payload.error === "object" &&
      typeof (payload.error as { message?: unknown }).message === "string"
    ) {
      detail = ((payload.error as { message: string }).message || detail).trim()
    } else if (typeof payload.message === "string" && payload.message.trim()) {
      detail = payload.message.trim()
    }
    return { type: "error", error: detail.slice(0, 240) }
  }

  const rawText = extractTranscriptText(payload)
  if (rawText === null) return null

  const speechFinal = Boolean(payload.speech_final ?? payload.speechFinal)
  const isFinal = Boolean(
    payload.is_final ??
    payload.isFinal ??
    speechFinal ??
    payload.type === "transcript.final"
  )

  return {
    type: "transcript",
    text: rawText.replace(/\s+/g, " ").trim(),
    isFinal,
    speechFinal,
  }
}

function defaultSocketFactory(
  url: string,
  headers: Record<string, string>
): GrokSttSocket {
  const Ctor = globalThis.WebSocket as unknown as
    | (new (url: string, options?: { headers?: Record<string, string> }) => GrokSttSocket)
    | undefined
  if (typeof Ctor !== "function") {
    throw new Error("WebSocket is not available in this Node runtime.")
  }
  return new Ctor(url, { headers })
}

export type GrokSttSession = {
  readonly id: string
  sendAudio(pcmBytes: Uint8Array): boolean
  finish(): void
  close(): void
}

type SessionStore = Map<string, GrokSttSession>

const globalScope = globalThis as typeof globalThis & {
  __ghostGrokSttSessions?: SessionStore
  __ghostGrokSttSocketFactory?: GrokSttSocketFactory
}

function sessionStore(): SessionStore {
  globalScope.__ghostGrokSttSessions ??= new Map()
  return globalScope.__ghostGrokSttSessions
}

// Allows tests to substitute a mock WebSocket factory without monkey-patching global WebSocket.
export function setGrokSttSocketFactoryForTests(
  factory: GrokSttSocketFactory | null
): void {
  if (factory) globalScope.__ghostGrokSttSocketFactory = factory
  else delete globalScope.__ghostGrokSttSocketFactory
}

export function getGrokSttSession(sessionId: string): GrokSttSession | undefined {
  return sessionStore().get(sessionId)
}

export function clearGrokSttSessions(): void {
  for (const session of sessionStore().values()) {
    session.close()
  }
  sessionStore().clear()
}

export function createGrokSttSession({
  apiKey,
  model = DEFAULT_XAI_STT_MODEL,
  language = "auto",
  onEvent,
  onClose,
  socketFactory,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  maxSessionMs = DEFAULT_MAX_SESSION_MS,
  finishTimeoutMs = DEFAULT_FINISH_TIMEOUT_MS,
  finishGraceMs = DEFAULT_FINISH_GRACE_MS,
}: {
  apiKey: string
  model?: string | null
  language?: WhisperLanguage
  onEvent: (event: GrokSttServerEvent) => void
  onClose?: () => void
  socketFactory?: GrokSttSocketFactory
  idleTimeoutMs?: number
  maxSessionMs?: number
  finishTimeoutMs?: number
  finishGraceMs?: number
}): GrokSttSession {
  const id = crypto.randomUUID()
  const wsUrl = buildGrokSttWsUrl({ model, language })
  const factory =
    socketFactory ?? globalScope.__ghostGrokSttSocketFactory ?? defaultSocketFactory

  let closed = false
  let doneEmitted = false
  let finishRequested = false
  let audioSentCount = 0
  let awaitingFinalAfterAudio = false
  const pendingAudio: Uint8Array[] = []
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let maxTimer: ReturnType<typeof setTimeout> | null = null
  let finishTimer: ReturnType<typeof setTimeout> | null = null
  let ws: GrokSttSocket | null = null

  const clearTimers = () => {
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
    if (maxTimer) {
      clearTimeout(maxTimer)
      maxTimer = null
    }
    if (finishTimer) {
      clearTimeout(finishTimer)
      finishTimer = null
    }
  }

  const emit = (event: GrokSttServerEvent) => {
    if (closed) return
    if (event.type === "done") {
      if (doneEmitted) return
      doneEmitted = true
    }
    onEvent(event)
  }

  const cleanup = () => {
    if (closed) return
    closed = true
    clearTimers()
    pendingAudio.length = 0
    sessionStore().delete(id)
    if (ws && (ws.readyState === WS_CONNECTING || ws.readyState === WS_OPEN)) {
      try {
        ws.close(1000)
      } catch {}
    }
    onClose?.()
  }

  const completeAndClose = () => {
    emit({ type: "done" })
    cleanup()
  }

  const scheduleFinishClose = (delayMs: number) => {
    if (finishTimer) clearTimeout(finishTimer)
    finishTimer = setTimeout(completeAndClose, delayMs)
  }

  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      emit({ type: "error", error: "Streaming dictation timed out." })
      cleanup()
    }, idleTimeoutMs)
  }

  const flushPendingAudio = () => {
    if (!ws || ws.readyState !== WS_OPEN) return
    while (pendingAudio.length > 0) {
      const chunk = pendingAudio.shift()!
      try {
        ws.send(chunk)
      } catch {
        emit({ type: "error", error: "Failed to stream audio to xAI Grok." })
        cleanup()
        return
      }
    }
  }

  const sendFinalizeFrame = () => {
    if (closed) return
    if (audioSentCount === 0) {
      completeAndClose()
      return
    }
    if (!ws || ws.readyState !== WS_OPEN) {
      completeAndClose()
      return
    }
    flushPendingAudio()
    try {
      ws.send(JSON.stringify({ type: "finalize" }))
    } catch {
      completeAndClose()
      return
    }
    scheduleFinishClose(awaitingFinalAfterAudio ? finishTimeoutMs : finishGraceMs)
  }

  const session: GrokSttSession = {
    id,
    sendAudio(pcmBytes: Uint8Array) {
      if (closed || finishRequested) return false
      if (pcmBytes.byteLength === 0) return true
      audioSentCount++
      awaitingFinalAfterAudio = true
      resetIdleTimer()
      if (ws && ws.readyState === WS_OPEN) {
        try {
          ws.send(pcmBytes)
          return true
        } catch {
          emit({ type: "error", error: "Failed to stream audio to xAI Grok." })
          cleanup()
          return false
        }
      }
      if (pendingAudio.length >= MAX_PENDING_AUDIO_CHUNKS) {
        pendingAudio.shift()
      }
      pendingAudio.push(pcmBytes)
      return true
    },
    finish() {
      if (closed || finishRequested) return
      finishRequested = true
      if (ws && ws.readyState === WS_OPEN) {
        sendFinalizeFrame()
      } else if (ws && ws.readyState === WS_CONNECTING) {
        // Wait briefly for connection open; if it never opens, finish cleanly
        scheduleFinishClose(finishTimeoutMs)
      } else {
        completeAndClose()
      }
    },
    close: cleanup,
  }

  sessionStore().set(id, session)
  emit({ type: "session", sessionId: id })
  resetIdleTimer()
  maxTimer = setTimeout(() => {
    emit({ type: "error", error: "Dictation reached the 10-minute limit." })
    cleanup()
  }, maxSessionMs)

  try {
    ws = factory(wsUrl, {
      Authorization: `Bearer ${apiKey}`,
    })
  } catch (error) {
    emit({
      type: "error",
      error:
        error instanceof Error
          ? error.message
          : "Couldn't open Grok streaming connection.",
    })
    cleanup()
    return session
  }

  ws.addEventListener("open", () => {
    if (closed) return
    resetIdleTimer()
    flushPendingAudio()
    emit({ type: "ready" })
    if (finishRequested) {
      sendFinalizeFrame()
    }
  })

  ws.addEventListener("message", (event) => {
    if (closed) return
    resetIdleTimer()
    const data =
      event && typeof event === "object" && "data" in event
        ? (event as { data: unknown }).data
        : event
    const parsed = parseGrokSttMessage(data)
    if (!parsed) return
    if (parsed.type === "error") {
      emit(parsed)
      cleanup()
      return
    }
    if (parsed.isFinal) {
      awaitingFinalAfterAudio = false
    }
    emit(parsed)
    if (finishRequested && parsed.isFinal) {
      scheduleFinishClose(finishGraceMs)
    }
  })

  ws.addEventListener("error", (event) => {
    if (closed) return
    const rawMessage =
      event && typeof event === "object" && "message" in event
        ? String((event as { message: unknown }).message ?? "")
        : ""
    const safeMessage =
      rawMessage && !rawMessage.includes(apiKey)
        ? `Grok streaming error: ${rawMessage.slice(0, 180)}`
        : "Couldn't connect to xAI Grok streaming transcription."
    emit({ type: "error", error: safeMessage })
    cleanup()
  })

  ws.addEventListener("close", (event) => {
    if (closed) return
    const code =
      event && typeof event === "object" && "code" in event
        ? Number((event as { code: unknown }).code)
        : 1000
    const reason =
      event && typeof event === "object" && "reason" in event
        ? String((event as { reason: unknown }).reason ?? "").trim()
        : ""
    if (finishRequested || code === 1000 || code === 1005) {
      completeAndClose()
      return
    }
    const safeReason =
      reason && !reason.includes(apiKey) ? `: ${reason.slice(0, 160)}` : ""
    emit({
      type: "error",
      error: `Grok streaming connection closed (${code})${safeReason}`,
    })
    cleanup()
  })

  return session
}

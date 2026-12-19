"use client"

import * as React from "react"

import { encodeFloat32ToInt16Pcm } from "@/lib/voice/cloud-stt"
import type { GrokSttServerEvent } from "@/lib/voice/grok-stt-stream"
import type { WhisperLanguage, WhisperStatus } from "@/lib/voice/whisper"

// Voice typing through Ghost's transcription backend (local Whisper medium,
// batch Cloud STT, or xAI Grok Streaming WebSocket STT): the microphone is
// recorded with WebAudio, resampled to 16 kHz mono PCM and sent either in
// real time to /api/voice/stream or on stop to /api/voice/whisper. No
// browser speech service is involved, so it works the same in Electron, and
// in Ukrainian, Russian and English.

const WHISPER_RATE = 16_000
const STATUS_POLL_MS = 2_000
// ~200 ms of 16 kHz mono PCM per chunk for low-latency streaming over localhost
const STREAM_CHUNK_SAMPLES = 3_200
const STREAM_FINISH_TIMEOUT_MS = 2_500

// Linear-interpolation resampling of mono PCM to the 16 kHz Whisper expects
export function resampleTo16k(
  samples: Float32Array,
  inputSampleRate: number
): Float32Array {
  if (samples.length === 0 || !(inputSampleRate > 0)) return new Float32Array(0)
  if (inputSampleRate === WHISPER_RATE) return samples.slice()
  const ratio = inputSampleRate / WHISPER_RATE
  const length = Math.max(1, Math.round(samples.length / ratio))
  const output = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const position = i * ratio
    const index = Math.floor(position)
    const next = Math.min(index + 1, samples.length - 1)
    const fraction = position - index
    const current = samples[Math.min(index, samples.length - 1)]
    output[i] = current + (samples[next] - current) * fraction
  }
  return output
}

function concat(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const output = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return output
}

export type StreamingTranscriptState = {
  committed: string
  interim: string
}

export const EMPTY_STREAMING_TRANSCRIPT: StreamingTranscriptState = {
  committed: "",
  interim: "",
}

export function appendTranscriptSegment(current: string, next: string): string {
  const piece = next.replace(/\s+/g, " ").trim()
  if (!piece) return current
  if (!current) return piece
  if (/^[,.;:!?)]/.test(piece)) return `${current}${piece}`
  return /\s$/.test(current) ? `${current}${piece}` : `${current} ${piece}`
}

function stripCommittedPrefix(committed: string, incoming: string): string {
  if (!committed || !incoming) return incoming
  if (incoming === committed) return ""
  if (incoming.startsWith(committed)) {
    const rest = incoming.slice(committed.length).trimStart()
    return rest
  }
  return incoming
}

function endsWithSegment(committed: string, segment: string): boolean {
  if (!committed || !segment) return false
  if (committed === segment) return true
  return (
    committed.endsWith(` ${segment}`) ||
    (committed.endsWith(segment) &&
      (committed.length === segment.length ||
        /[\s.,!?;:)]/.test(committed[committed.length - segment.length - 1] ?? "")))
  )
}

export function applyStreamingTranscript(
  state: StreamingTranscriptState,
  event: { text: string; isFinal: boolean }
): StreamingTranscriptState {
  const cleaned = event.text.replace(/\s+/g, " ").trim()
  if (event.isFinal) {
    if (!cleaned) return { committed: state.committed, interim: "" }
    if (endsWithSegment(state.committed, cleaned)) {
      return { committed: state.committed, interim: "" }
    }
    if (state.committed && cleaned.startsWith(state.committed)) {
      return { committed: cleaned, interim: "" }
    }
    return {
      committed: appendTranscriptSegment(state.committed, cleaned),
      interim: "",
    }
  }
  return {
    committed: state.committed,
    interim: stripCommittedPrefix(state.committed, cleaned),
  }
}

export function streamingTranscriptText(state: StreamingTranscriptState): string {
  return appendTranscriptSegment(state.committed, state.interim)
}

export function isStreamingWhisperStatus(
  status?: Pick<WhisperStatus, "provider" | "streaming"> | null
): boolean {
  return Boolean(status && (status.streaming || status.provider === "xai"))
}

export function voiceReadyLabel(status?: Pick<WhisperStatus, "progress"> | null) {
  return `Getting voice ready… ${status?.progress ?? 0}%`
}

export async function fetchWhisperStatus(
  ensure = false,
  signal?: AbortSignal
): Promise<WhisperStatus | null> {
  const url = `/api/voice/whisper${ensure ? "?ensure=1" : ""}`
  try {
    const response = signal ? await fetch(url, { signal }) : await fetch(url)
    return response.ok ? ((await response.json()) as WhisperStatus) : null
  } catch {
    return null
  }
}

function waitForPoll(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve(false)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve(true)
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

// Ensures the local Whisper model is ready on first use. Resolves right away
// with one ?ensure=1 call when the model is already cached (loading/ready);
// otherwise reports download progress and polls until loading, ready, error,
// or abort.
export async function prepareWhisper({
  onProgress,
  signal,
  pollMs = STATUS_POLL_MS,
}: {
  onProgress?: (status: WhisperStatus) => void
  signal?: AbortSignal
  pollMs?: number
} = {}): Promise<WhisperStatus | null> {
  if (signal?.aborted) return null
  let status = await fetchWhisperStatus(true, signal)
  for (;;) {
    if (signal?.aborted) return null
    if (!status) throw new Error("Couldn't check local voice status.")
    if (status.state === "ready" || status.state === "loading") return status
    if (status.state === "error") {
      throw new Error(status.error ?? "Couldn't load Whisper medium.")
    }
    onProgress?.(status)
    const waited = await waitForPoll(pollMs, signal)
    if (!waited) return null
    status = await fetchWhisperStatus(false, signal)
  }
}

// Transcribes 16 kHz PCM via /api/voice/whisper (Cloud STT or local Whisper).
// Throws a readable error while the local model is still downloading instead
// of waiting for it; a model that's only loading from disk is awaited by the
// server. When language is omitted, the server uses the saved Voice Settings
// language (defaulting to auto).
export async function transcribeWithWhisper(
  pcm: Float32Array,
  language?: WhisperLanguage
): Promise<string> {
  const status = await fetchWhisperStatus()
  if (status?.state === "downloading") throw new Error(voiceReadyLabel(status))
  const query = language ? `?language=${language}` : ""
  const response = await fetch(`/api/voice/whisper${query}`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: new Blob([pcm.buffer as ArrayBuffer]),
  })
  const result = (await response.json().catch(() => ({}))) as {
    text?: string
    error?: string
  }
  if (!response.ok) throw new Error(result.error ?? "Whisper couldn't transcribe that.")
  return result.text?.trim() ?? ""
}

export type StreamingDictationSession = {
  ready: Promise<void>
  pushAudio(samples: Float32Array, inputSampleRate: number): void
  finish(): Promise<string>
  cancel(): void
  getState(): StreamingTranscriptState
}

// Opens a live dictation session against /api/voice/stream (SSE events back,
// 16 kHz Int16 LE PCM chunks posted in order) and tracks interim + final text.
export function createStreamingDictationSession({
  language,
  onInterim,
  onError,
  fetchImpl = fetch,
  chunkSamples = STREAM_CHUNK_SAMPLES,
  finishTimeoutMs = STREAM_FINISH_TIMEOUT_MS,
}: {
  language?: WhisperLanguage
  onInterim: (liveText: string, state: StreamingTranscriptState) => void
  onError: (message: string) => void
  fetchImpl?: typeof fetch
  chunkSamples?: number
  finishTimeoutMs?: number
}): StreamingDictationSession {
  const abort = new AbortController()
  let transcript: StreamingTranscriptState = EMPTY_STREAMING_TRANSCRIPT
  let sessionId: string | null = null
  let cancelled = false
  let finishing = false
  let streamEnded = false
  let hadError = false
  let buffered: Float32Array[] = []
  let bufferedCount = 0
  let sendQueue: Promise<void> = Promise.resolve()

  let resolveReady!: () => void
  let rejectReady!: (error: Error) => void
  let readySettled = false
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = () => {
      if (readySettled) return
      readySettled = true
      resolve()
    }
    rejectReady = (error) => {
      if (readySettled) return
      readySettled = true
      reject(error)
    }
  })

  let resolveDone!: () => void
  const done = new Promise<void>((resolve) => {
    resolveDone = () => {
      streamEnded = true
      resolve()
    }
  })

  const reportError = (message: string) => {
    if (cancelled || hadError) return
    hadError = true
    if (!readySettled) {
      rejectReady(new Error(message))
    } else {
      onError(message)
    }
    resolveDone()
  }

  const handleServerEvent = (event: GrokSttServerEvent) => {
    if (cancelled) return
    if (event.type === "session") {
      sessionId = event.sessionId
      resolveReady()
      return
    }
    if (event.type === "transcript") {
      transcript = applyStreamingTranscript(transcript, {
        text: event.text,
        isFinal: event.isFinal,
      })
      onInterim(streamingTranscriptText(transcript), transcript)
      return
    }
    if (event.type === "error") {
      reportError(event.error)
      return
    }
    if (event.type === "done") {
      resolveDone()
    }
  }

  const startStream = async () => {
    const query = language ? `?language=${encodeURIComponent(language)}` : ""
    let response: Response
    try {
      response = await fetchImpl(`/api/voice/stream${query}`, {
        method: "GET",
        headers: { Accept: "text/event-stream" },
        signal: abort.signal,
      })
    } catch (error) {
      if (cancelled) {
        resolveReady()
        resolveDone()
        return
      }
      reportError(
        error instanceof Error
          ? error.message
          : "Couldn't open Grok streaming transcription."
      )
      return
    }

    if (!response.ok || !response.body) {
      const body = (await response.json().catch(() => ({}))) as { error?: string }
      reportError(body.error ?? "Couldn't start Grok streaming transcription.")
      return
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ""

    try {
      for (;;) {
        const { done: eof, value } = await reader.read()
        if (eof) break
        pending += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n")
        for (;;) {
          const splitAt = pending.indexOf("\n\n")
          if (splitAt < 0) break
          const frame = pending.slice(0, splitAt)
          pending = pending.slice(splitAt + 2)
          const dataLines = frame
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
          if (dataLines.length === 0) continue
          try {
            const parsed = JSON.parse(dataLines.join("\n")) as GrokSttServerEvent
            handleServerEvent(parsed)
          } catch {
            // Ignore malformed SSE payload
          }
        }
      }
    } catch (error) {
      if (!cancelled && !finishing && !streamEnded) {
        reportError(
          error instanceof Error ? error.message : "Streaming dictation connection lost."
        )
      }
    } finally {
      reader.releaseLock()
      if (!readySettled && !cancelled) {
        rejectReady(new Error("Streaming dictation closed before starting."))
      }
      resolveDone()
    }
  }

  void startStream()

  const enqueueChunk = (pcm16k: Float32Array) => {
    if (pcm16k.length === 0 || cancelled || hadError) return
    const bytes = encodeFloat32ToInt16Pcm(pcm16k)
    sendQueue = sendQueue.then(async () => {
      if (cancelled || hadError || streamEnded) return
      try {
        await ready
      } catch {
        return
      }
      if (!sessionId || cancelled || hadError || streamEnded) return
      try {
        await fetchImpl(`/api/voice/stream?sessionId=${encodeURIComponent(sessionId)}`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: new Blob([bytes]),
        })
      } catch {
        // Stream errors surface via SSE
      }
    })
  }

  const flushBuffered = () => {
    if (buffered.length === 0) return
    const merged = concat(buffered)
    buffered = []
    bufferedCount = 0
    enqueueChunk(merged)
  }

  return {
    ready,
    pushAudio(samples: Float32Array, inputSampleRate: number) {
      if (cancelled || finishing || hadError || streamEnded) return
      const resampled = resampleTo16k(samples, inputSampleRate)
      if (resampled.length === 0) return
      buffered.push(resampled)
      bufferedCount += resampled.length
      if (bufferedCount >= chunkSamples) {
        flushBuffered()
      }
    },
    async finish(): Promise<string> {
      if (cancelled) return ""
      finishing = true
      flushBuffered()
      await sendQueue
      if (sessionId && !streamEnded && !hadError) {
        try {
          await fetchImpl(
            `/api/voice/stream?sessionId=${encodeURIComponent(sessionId)}&action=finish`,
            { method: "POST" }
          )
        } catch {
          // Proceed with what we have
        }
        await Promise.race([
          done,
          new Promise<void>((resolve) => setTimeout(resolve, finishTimeoutMs)),
        ])
      }
      abort.abort()
      return streamingTranscriptText(transcript)
    },
    cancel() {
      if (cancelled) return
      cancelled = true
      buffered = []
      bufferedCount = 0
      abort.abort()
      resolveReady()
      resolveDone()
      if (sessionId) {
        const id = sessionId
        sessionId = null
        void fetchImpl(`/api/voice/stream?sessionId=${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => {})
      }
    },
    getState() {
      return transcript
    },
  }
}

export function audioContextClass(): typeof AudioContext | null {
  if (typeof window === "undefined") return null
  return (
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext ??
    null
  )
}

// Raw PCM chunks from a microphone stream, at the context's sample rate
export function capturePcm(
  context: AudioContext,
  stream: MediaStream,
  onChunk: (chunk: Float32Array) => void
) {
  const source = context.createMediaStreamSource(stream)
  const processor = context.createScriptProcessor(4096, 1, 1)
  // The processor only runs while connected to the output; keep it silent
  const silent = context.createGain()
  silent.gain.value = 0
  processor.onaudioprocess = (event) =>
    onChunk(event.inputBuffer.getChannelData(0).slice())
  source.connect(processor)
  processor.connect(silent)
  silent.connect(context.destination)
  return () => {
    processor.onaudioprocess = null
    source.disconnect()
    processor.disconnect()
    silent.disconnect()
  }
}

const SPEECH_RMS = 0.015
const UTTERANCE_SILENCE_MS = 1_300
const MIN_SPEECH_MS = 250
const MAX_UTTERANCE_MS = 30_000

// Utterances from an open microphone: speech is detected by loudness and an
// utterance ends after ~1.3 s of silence. Each arrives as 16 kHz PCM.
export function recordUtterances(
  context: AudioContext,
  stream: MediaStream,
  onUtterance: (pcm: Float32Array) => void,
  shouldIgnore: () => boolean = () => false
) {
  const rate = context.sampleRate
  let chunks: Float32Array[] = []
  let preRoll: Float32Array[] = []
  let speechMs = 0
  let silenceMs = 0
  let lengthMs = 0

  const reset = () => {
    chunks = []
    speechMs = 0
    silenceMs = 0
    lengthMs = 0
  }
  const flush = () => {
    const enough = speechMs >= MIN_SPEECH_MS
    const pcm = concat(chunks)
    reset()
    if (enough) onUtterance(resampleTo16k(pcm, rate))
  }

  const stop = capturePcm(context, stream, (chunk) => {
    if (shouldIgnore()) {
      reset()
      preRoll = []
      return
    }
    const ms = (chunk.length / rate) * 1000
    let energy = 0
    for (const sample of chunk) energy += sample * sample
    const loud = Math.sqrt(energy / Math.max(1, chunk.length)) > SPEECH_RMS

    if (!chunks.length) {
      if (!loud) {
        // Keep a little audio from before the first word
        preRoll = [...preRoll.slice(-1), chunk]
        return
      }
      chunks = [...preRoll]
      preRoll = []
    }
    chunks.push(chunk)
    lengthMs += ms
    if (loud) {
      speechMs += ms
      silenceMs = 0
    } else silenceMs += ms
    if (silenceMs >= UTTERANCE_SILENCE_MS || lengthMs >= MAX_UTTERANCE_MS) flush()
  })
  return () => {
    stop()
    reset()
  }
}

export type DictationState =
  "unsupported" | "idle" | "preparing" | "starting" | "listening" | "transcribing"

type Recording = {
  context: AudioContext
  stream: MediaStream
  chunks: Float32Array[]
  stopCapture: () => void
  streaming: StreamingDictationSession | null
}

export function useDictation({
  onText,
  onProblem,
  language,
}: {
  // Final committed text on stop, and live interim text while streaming
  onText: (final: string, interim: string) => void
  onProblem: (message: string) => void
  language?: WhisperLanguage
}) {
  const [state, setState] = React.useState<DictationState>("idle")
  const [whisperStatus, setWhisperStatus] = React.useState<WhisperStatus | null>(null)
  const [interimText, setInterimText] = React.useState("")
  const recording = React.useRef<Recording | null>(null)
  const prepareAbort = React.useRef<AbortController | null>(null)
  const startId = React.useRef(0)
  const handlers = React.useRef({ onText, onProblem, language })
  React.useEffect(() => {
    handlers.current = { onText, onProblem, language }
  }, [onText, onProblem, language])

  const release = React.useCallback(() => {
    const current = recording.current
    recording.current = null
    if (!current) return null
    current.stopCapture()
    current.stream.getTracks().forEach((track) => track.stop())
    void current.context.close().catch(() => {})
    return current
  }, [])

  // Check browser audio support on mount; never download the voice model until used
  React.useEffect(() => {
    if (!audioContextClass() || !navigator.mediaDevices?.getUserMedia) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setState("unsupported")
    }
  }, [])

  const start = React.useCallback(async () => {
    const AudioCtx = audioContextClass()
    if (!AudioCtx || recording.current || prepareAbort.current) return
    const id = ++startId.current
    const abort = new AbortController()
    prepareAbort.current = abort
    let ready: WhisperStatus | null = null
    try {
      ready = await prepareWhisper({
        signal: abort.signal,
        onProgress: (status) => {
          if (id !== startId.current) return
          setWhisperStatus(status)
          setState("preparing")
        },
      })
      if (prepareAbort.current === abort) prepareAbort.current = null
      if (!ready || id !== startId.current) return
      setWhisperStatus(ready)
    } catch (error) {
      if (prepareAbort.current === abort) prepareAbort.current = null
      if (id !== startId.current) return
      setState("idle")
      handlers.current.onProblem(
        error instanceof Error ? error.message : "Couldn't load Whisper medium."
      )
      return
    }
    setState("starting")
    setInterimText("")
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (error) {
      if (id === startId.current) setState("idle")
      const name = error instanceof DOMException ? error.name : ""
      handlers.current.onProblem(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone access is blocked for Ghost."
          : name === "NotFoundError"
            ? "No microphone was found."
            : "The microphone couldn't be opened."
      )
      return
    }
    // Stopped or unmounted while the permission prompt was open
    if (id !== startId.current) return stream.getTracks().forEach((t) => t.stop())
    const context = new AudioCtx()
    // Chromium/Electron can create it suspended; then no audio frames arrive
    if (context.state === "suspended") await context.resume().catch(() => {})
    if (id !== startId.current) {
      stream.getTracks().forEach((t) => t.stop())
      void context.close().catch(() => {})
      return
    }

    if (isStreamingWhisperStatus(ready)) {
      const streaming = createStreamingDictationSession({
        language: handlers.current.language,
        onInterim: (live) => {
          if (id !== startId.current) return
          setInterimText(live)
          handlers.current.onText("", live)
        },
        onError: (message) => {
          if (id !== startId.current) return
          startId.current++
          release()?.streaming?.cancel()
          setInterimText("")
          setState("idle")
          handlers.current.onProblem(message)
        },
      })
      try {
        await streaming.ready
      } catch (error) {
        streaming.cancel()
        stream.getTracks().forEach((t) => t.stop())
        void context.close().catch(() => {})
        if (id === startId.current) {
          setInterimText("")
          setState("idle")
          handlers.current.onProblem(
            error instanceof Error
              ? error.message
              : "Couldn't start Grok streaming dictation."
          )
        }
        return
      }
      if (id !== startId.current) {
        streaming.cancel()
        stream.getTracks().forEach((t) => t.stop())
        void context.close().catch(() => {})
        return
      }
      const stopCapture = capturePcm(context, stream, (chunk) =>
        streaming.pushAudio(chunk, context.sampleRate)
      )
      recording.current = {
        context,
        stream,
        chunks: [],
        stopCapture,
        streaming,
      }
      setState("listening")
      return
    }

    const chunks: Float32Array[] = []
    const stopCapture = capturePcm(context, stream, (chunk) => chunks.push(chunk))
    recording.current = { context, stream, chunks, stopCapture, streaming: null }
    setState("listening")
  }, [release])

  // Discards the recording or stops waiting for the voice model
  const cancel = React.useCallback(() => {
    startId.current++
    prepareAbort.current?.abort()
    prepareAbort.current = null
    const current = release()
    current?.streaming?.cancel()
    setInterimText("")
    setState((currentState) => (currentState === "unsupported" ? currentState : "idle"))
  }, [release])

  // Never keep the microphone open after unmounting
  React.useEffect(() => cancel, [cancel])

  // Stops recording and transcribes (or flushes the live stream)
  const stop = React.useCallback(async () => {
    const current = release()
    if (!current) return cancel()
    if (current.streaming) {
      setState("transcribing")
      try {
        const finalText = await current.streaming.finish()
        setInterimText("")
        handlers.current.onText(finalText, "")
      } catch (error) {
        setInterimText("")
        handlers.current.onProblem(
          error instanceof Error ? error.message : "Grok couldn't finish dictation."
        )
      } finally {
        setState("idle")
      }
      return
    }
    const pcm = resampleTo16k(concat(current.chunks), current.context.sampleRate)
    if (pcm.length === 0) return setState("idle")
    setState("transcribing")
    try {
      const text = await transcribeWithWhisper(pcm, handlers.current.language)
      if (text) handlers.current.onText(text, "")
    } catch (error) {
      handlers.current.onProblem(
        error instanceof Error ? error.message : "Whisper couldn't transcribe that."
      )
    } finally {
      setState("idle")
    }
  }, [release, cancel])

  return { state, whisperStatus, interimText, start, stop, cancel }
}

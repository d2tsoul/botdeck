"use client"

import * as React from "react"

import type { WhisperLanguage, WhisperStatus } from "@/lib/voice/whisper"

// Voice typing through Ghost's transcription backend (local Whisper medium
// or configured Cloud STT): the microphone is recorded with WebAudio,
// resampled to 16 kHz mono PCM and transcribed by /api/voice/whisper. No
// browser speech service is involved, so it works the same in Electron, and
// in Ukrainian, Russian and English.

const WHISPER_RATE = 16_000
const STATUS_POLL_MS = 2_000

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
}

export function useDictation({
  onText,
  onProblem,
  language,
}: {
  // The transcribed text, and the words still being heard (always empty:
  // Whisper answers once recording stops)
  onText: (final: string, interim: string) => void
  onProblem: (message: string) => void
  language?: WhisperLanguage
}) {
  const [state, setState] = React.useState<DictationState>("idle")
  const [whisperStatus, setWhisperStatus] = React.useState<WhisperStatus | null>(null)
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
    try {
      const ready = await prepareWhisper({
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
    const chunks: Float32Array[] = []
    const stopCapture = capturePcm(context, stream, (chunk) => chunks.push(chunk))
    recording.current = { context, stream, chunks, stopCapture }
    setState("listening")
  }, [])

  // Discards the recording or stops waiting for the voice model
  const cancel = React.useCallback(() => {
    startId.current++
    prepareAbort.current?.abort()
    prepareAbort.current = null
    release()
    setState((current) => (current === "unsupported" ? current : "idle"))
  }, [release])

  // Never keep the microphone open after unmounting
  React.useEffect(() => cancel, [cancel])

  // Stops recording and transcribes what was said
  const stop = React.useCallback(async () => {
    const current = release()
    if (!current) return cancel()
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

  return { state, whisperStatus, start, stop, cancel }
}

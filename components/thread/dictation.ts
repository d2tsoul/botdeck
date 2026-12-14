"use client"

import * as React from "react"

import type { WhisperLanguage, WhisperStatus } from "@/lib/voice/whisper"

// Voice typing through Ghost's own Whisper medium, running on this computer:
// the microphone is recorded with WebAudio, resampled to 16 kHz mono PCM and
// transcribed by /api/voice/whisper. No browser speech service is involved,
// so it works the same in Electron, and in Russian as well as English.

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

export function whisperDownloadMessage(status: Pick<WhisperStatus, "progress">) {
  return `Downloading Whisper medium (${status.progress}%) — try again in a moment.`
}

export async function fetchWhisperStatus(ensure = false): Promise<WhisperStatus | null> {
  try {
    const response = await fetch(`/api/voice/whisper${ensure ? "?ensure=1" : ""}`)
    return response.ok ? ((await response.json()) as WhisperStatus) : null
  } catch {
    return null
  }
}

// Transcribes 16 kHz PCM locally. Throws a readable error while the model is
// still downloading instead of waiting for it; a model that's only loading
// from disk is awaited by the server.
export async function transcribeWithWhisper(
  pcm: Float32Array,
  language: WhisperLanguage = "auto"
): Promise<string> {
  const status = await fetchWhisperStatus()
  if (status?.state === "downloading") throw new Error(whisperDownloadMessage(status))
  const response = await fetch(`/api/voice/whisper?language=${language}`, {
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
  "unsupported" | "idle" | "starting" | "listening" | "transcribing"

type Recording = {
  context: AudioContext
  stream: MediaStream
  chunks: Float32Array[]
  stopCapture: () => void
}

export function useDictation({
  onText,
  onProblem,
}: {
  // The transcribed text, and the words still being heard (always empty:
  // Whisper answers once recording stops)
  onText: (final: string, interim: string) => void
  onProblem: (message: string) => void
}) {
  const [state, setState] = React.useState<DictationState>("idle")
  const [whisperStatus, setWhisperStatus] = React.useState<WhisperStatus | null>(null)
  const recording = React.useRef<Recording | null>(null)
  const startId = React.useRef(0)
  const handlers = React.useRef({ onText, onProblem })
  React.useEffect(() => {
    handlers.current = { onText, onProblem }
  }, [onText, onProblem])

  const release = React.useCallback(() => {
    const current = recording.current
    recording.current = null
    if (!current) return null
    current.stopCapture()
    current.stream.getTracks().forEach((track) => track.stop())
    void current.context.close().catch(() => {})
    return current
  }, [])

  // Start downloading Whisper medium on first launch
  React.useEffect(() => {
    let disposed = false
    if (!audioContextClass() || !navigator.mediaDevices?.getUserMedia) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setState("unsupported")
    } else {
      void fetchWhisperStatus(true).then((status) => {
        if (!disposed && status) setWhisperStatus(status)
      })
    }
    return () => {
      disposed = true
    }
  }, [])

  // Follow the download (or the load from disk) until it's done
  React.useEffect(() => {
    if (whisperStatus?.state !== "downloading" && whisperStatus?.state !== "loading")
      return
    let disposed = false
    const timer = setTimeout(() => {
      void fetchWhisperStatus().then((status) => {
        if (!disposed && status) setWhisperStatus(status)
      })
    }, STATUS_POLL_MS)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [whisperStatus])

  const start = React.useCallback(async () => {
    const AudioCtx = audioContextClass()
    if (!AudioCtx || recording.current) return
    if (whisperStatus?.state === "downloading") {
      handlers.current.onProblem(whisperDownloadMessage(whisperStatus))
      return
    }
    if (whisperStatus?.state === "error") {
      // Try the download again; recording can go ahead meanwhile
      void fetchWhisperStatus(true).then((status) => status && setWhisperStatus(status))
    }
    const id = ++startId.current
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
  }, [whisperStatus])

  // Discards the recording
  const cancel = React.useCallback(() => {
    startId.current++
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
      const text = await transcribeWithWhisper(pcm, "auto")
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

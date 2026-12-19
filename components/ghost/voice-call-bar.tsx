"use client"

import * as React from "react"
import {
  MessageSquareTextIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  SendIcon,
  Settings2Icon,
} from "lucide-react"

import {
  prepareWhisper,
  recordUtterances,
  transcribeWithWhisper,
  voiceReadyLabel,
} from "@/components/thread/dictation"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  DEFAULT_VOICE_PRESET,
  formatCallDuration,
  formatUsd,
  isGoodbyePhrase,
  isVoicePreset,
  speechLocale,
  VOICE_LANGUAGES,
  VOICE_PRESETS,
  type VoiceLanguage,
  type VoicePreset,
  type VoiceTurn,
} from "@/lib/voice/elevenlabs"
import { cn } from "@/lib/utils"

/* ─────────────────────────── visuals ──────────────────────────── */

export type VoiceCallState = "speaking" | "listening" | "muted"

export const LEVEL_BAR_COUNT = 16

const BAR_STYLE: Record<VoiceCallState, { color: string; min: number; max: number }> = {
  speaking: { color: "var(--foreground)", min: 8, max: 30 },
  listening: { color: "var(--muted-foreground)", min: 4, max: 14 },
  muted: { color: "var(--border)", min: 4, max: 4 },
}

// Bar heights in px for a state, from 0..1 levels (missing levels sit at rest)
export function levelBarHeights(state: VoiceCallState, levels: readonly number[] = []) {
  const { min, max } = BAR_STYLE[state]
  return Array.from({ length: LEVEL_BAR_COUNT }, (_, i) => {
    const level = Math.min(1, Math.max(0, levels[i] ?? 0))
    return Math.round(min + (max - min) * level)
  })
}

// A smooth wave for when no analyser is available (browser speech synthesis)
export function animatedLevels(time: number, state: VoiceCallState): number[] {
  if (state === "muted") return []
  const speed = state === "speaking" ? 0.008 : 0.004
  return Array.from({ length: LEVEL_BAR_COUNT }, (_, i) => {
    const wave = Math.sin(time * speed + i * 0.7) * 0.5 + 0.5
    const ripple = Math.sin(time * speed * 1.9 + i * 1.3) * 0.5 + 0.5
    // Listening idles as a gentle 4–10px wave (#9A9AA0), never flat dots
    return state === "speaking"
      ? 0.25 + 0.75 * wave * ripple
      : 0.6 * wave * (0.5 + 0.5 * ripple)
  })
}

function frequencyLevels(analyser: AnalyserNode, data: Uint8Array<ArrayBuffer>) {
  analyser.getByteFrequencyData(data)
  // Speech lives in the lower bins: spread them over the bars
  const usable = Math.max(LEVEL_BAR_COUNT, Math.floor(data.length * 0.6))
  const step = usable / LEVEL_BAR_COUNT
  return Array.from({ length: LEVEL_BAR_COUNT }, (_, i) => {
    let sum = 0
    const from = Math.floor(i * step)
    const to = Math.max(from + 1, Math.floor((i + 1) * step))
    for (let j = from; j < to; j++) sum += data[j]
    return Math.min(1, sum / (to - from) / 200)
  })
}

const ROUND =
  "grid size-10 shrink-0 cursor-pointer place-items-center rounded-full transition-colors"

function Orb({ muted, label }: { muted: boolean; label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "relative size-10 flex-none rounded-full bg-[radial-gradient(circle_at_34%_28%,var(--foreground)_0%,var(--muted-foreground)_100%)] shadow-sm transition-opacity",
        muted && "opacity-50"
      )}
    >
      <span
        aria-hidden="true"
        className="absolute top-[9px] left-[21px] h-[9px] w-[5px] -rotate-[24deg] rounded-full bg-background/80"
      />
      <span
        aria-hidden="true"
        className="absolute top-[13px] left-[28px] h-[7px] w-[4px] -rotate-[24deg] rounded-full bg-background/80"
      />
    </span>
  )
}

export type VoiceCallBarViewProps = {
  state: VoiceCallState
  agentName?: string
  levels?: readonly number[]
  settingsOpen?: boolean
  chatOpen?: boolean
  onToggleSettings?: () => void
  onToggleChat?: () => void
  onSettingsOpenChange?: (open: boolean) => void
  onChatOpenChange?: (open: boolean) => void
  settingsContent?: React.ReactNode
  chatContent?: React.ReactNode
  onToggleMute?: () => void
  onEnd?: () => void
  ending?: boolean
  children?: React.ReactNode
}

// The pill itself: orb, 16 level bars and four round buttons
export function VoiceCallBarView({
  state,
  agentName = "Bot",
  levels,
  settingsOpen = false,
  chatOpen = false,
  onToggleSettings,
  onToggleChat,
  onSettingsOpenChange,
  onChatOpenChange,
  settingsContent,
  chatContent,
  onToggleMute,
  onEnd,
  ending = false,
  children,
}: VoiceCallBarViewProps) {
  const muted = state === "muted"
  const { color } = BAR_STYLE[state]
  const status =
    state === "speaking"
      ? `${agentName} is speaking`
      : state === "listening"
        ? "Listening"
        : "You are muted"
  return (
    <div className="fixed top-3 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2">
      <section
        aria-label={`Voice call with ${agentName}`}
        data-state={state}
        className="inline-flex h-16 items-center gap-2 rounded-full border border-border bg-popover px-3 text-popover-foreground shadow-lg"
      >
        <Orb muted={muted} label={agentName} />
        <span
          role="status"
          aria-label={status}
          className="mr-5 ml-1.5 flex h-8 items-center gap-[3px]"
        >
          {levelBarHeights(state, levels).map((height, i) => (
            <span
              key={i}
              aria-hidden="true"
              data-bar=""
              className="w-1 rounded-[2px] transition-[height] duration-75"
              style={{ height, background: color }}
            />
          ))}
        </span>
        <Popover
          open={settingsOpen}
          onOpenChange={(next) => {
            if (onSettingsOpenChange) onSettingsOpenChange(next)
            else onToggleSettings?.()
          }}
        >
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label="Call settings"
                title="Call settings"
                className={cn(
                  ROUND,
                  "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              />
            }
          >
            <Settings2Icon className="size-[18px]" />
          </PopoverTrigger>
          {settingsContent && (
            <PopoverContent
              side="bottom"
              sideOffset={8}
              aria-label="Call settings"
              className="flex w-[300px] flex-col gap-3 rounded-2xl border border-border bg-popover p-4 text-[13px] text-popover-foreground shadow-lg ring-0"
            >
              {settingsContent}
            </PopoverContent>
          )}
        </Popover>
        <Popover
          open={chatOpen}
          onOpenChange={(next) => {
            if (onChatOpenChange) onChatOpenChange(next)
            else onToggleChat?.()
          }}
        >
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={chatOpen ? "Hide chat" : "Show chat"}
                title={chatOpen ? "Hide chat" : "Show chat"}
                className={cn(
                  ROUND,
                  "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              />
            }
          >
            <MessageSquareTextIcon className="size-[18px]" />
          </PopoverTrigger>
          {chatContent && (
            <PopoverContent
              side="bottom"
              sideOffset={8}
              aria-label="Call transcript"
              className="flex max-h-[360px] w-[360px] flex-col gap-2 rounded-2xl border border-border bg-popover p-3 text-[13px] text-popover-foreground shadow-lg ring-0"
            >
              {chatContent}
            </PopoverContent>
          )}
        </Popover>
        <button
          type="button"
          aria-label={muted ? "Unmute" : "Mute"}
          title={muted ? "Unmute" : "Mute"}
          aria-pressed={muted}
          onClick={onToggleMute}
          className={cn(
            ROUND,
            "text-foreground",
            muted ? "bg-accent ring-1 ring-ring" : "bg-secondary hover:bg-accent"
          )}
        >
          {muted ? (
            <MicOffIcon className="size-[18px]" />
          ) : (
            <MicIcon className="size-[18px]" />
          )}
        </button>
        <button
          type="button"
          aria-label="End call"
          title="End call"
          disabled={ending}
          onClick={onEnd}
          className={cn(
            ROUND,
            "bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          )}
        >
          <PhoneOffIcon className="size-[18px]" />
        </button>
      </section>
      {children}
    </div>
  )
}

/* ─────────────────────────── the call ─────────────────────────── */

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } }
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start: () => void
  stop: () => void
  abort: () => void
  onresult:
    | ((event: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void)
    | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
}
type RecognitionClass = new () => Recognition

function recognitionClass(): RecognitionClass | null {
  if (typeof window === "undefined") return null
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionClass
    webkitSpeechRecognition?: RecognitionClass
  }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

// Speech pause that ends the user's turn
const PAUSE_MS = 900

export type VoiceCallResult = { brief: string; marker: string } | null

export type VoiceCallBarProps = {
  agentId: string
  threadId: string
  agentName?: string
  defaultVoice?: string
  defaultLanguage?: VoiceLanguage
  onClose: (result: VoiceCallResult, error?: string) => void
}

type Phase = "listening" | "thinking" | "speaking"
type Entry = VoiceTurn & { id: number }

export function VoiceCallBar({
  agentId,
  threadId,
  agentName = "Bot",
  defaultVoice,
  defaultLanguage = "auto",
  onClose,
}: VoiceCallBarProps) {
  const [phase, setPhase] = React.useState<Phase>("listening")
  const [muted, setMuted] = React.useState(false)
  const [levels, setLevels] = React.useState<number[]>([])
  const [panel, setPanel] = React.useState<"settings" | "chat" | null>(null)
  const [voice, setVoice] = React.useState<VoicePreset>(
    isVoicePreset(defaultVoice) ? defaultVoice : DEFAULT_VOICE_PRESET
  )
  const [language, setLanguage] = React.useState<VoiceLanguage>(defaultLanguage)
  const [entries, setEntries] = React.useState<Entry[]>([])
  const [interim, setInterim] = React.useState("")
  const [draft, setDraft] = React.useState("")
  const [notice, setNotice] = React.useState<string | null>(null)
  const [elapsed, setElapsed] = React.useState(0)
  const [usage, setUsage] = React.useState({ chars: 0, costUsd: 0 })
  const [ending, setEnding] = React.useState(false)

  const state: VoiceCallState = muted
    ? "muted"
    : phase === "speaking"
      ? "speaking"
      : "listening"

  // Live values for audio callbacks, which outlive renders
  const live = React.useRef({
    startedAt: 0,
    entries: [] as Entry[],
    usage: { chars: 0, costUsd: 0 },
    muted: false,
    phase: "listening" as Phase,
    ended: false,
    nextId: 1,
    voice,
    language,
  })
  React.useEffect(() => {
    Object.assign(live.current, { entries, usage, muted, phase, voice, language })
  }, [entries, usage, muted, phase, voice, language])

  const audio = React.useRef<{
    context: AudioContext | null
    micStream: MediaStream | null
    micAnalyser: AnalyserNode | null
    outAnalyser: AnalyserNode | null
    player: HTMLAudioElement | null
    playerUrl: string | null
    recognition: Recognition | null
    // Local Whisper instead of the browser's recognition (Electron)
    whisper: boolean
    whisperReady: boolean
    whisperAbort: AbortController | null
    stopWhisper: (() => void) | null
    pauseTimer: ReturnType<typeof setTimeout> | null
    pending: string
    request: AbortController | null
  }>({
    context: null,
    micStream: null,
    micAnalyser: null,
    outAnalyser: null,
    player: null,
    playerUrl: null,
    recognition: null,
    whisper: false,
    whisperReady: false,
    whisperAbort: null,
    stopWhisper: null,
    pauseTimer: null,
    pending: "",
    request: null,
  })

  // The latest onClose, so a new parent callback never restarts the call
  const onCloseRef = React.useRef(onClose)
  React.useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  const addEntry = React.useCallback((role: VoiceTurn["role"], text: string) => {
    const entry = { id: live.current.nextId++, role, text }
    live.current.entries = [...live.current.entries, entry]
    setEntries(live.current.entries)
  }, [])

  // Stops whatever the bot is saying (or about to say)
  const interrupt = React.useCallback(() => {
    const a = audio.current
    a.request?.abort()
    a.request = null
    if (a.player) {
      a.player.pause()
      a.player.removeAttribute("src")
    }
    if (a.playerUrl) URL.revokeObjectURL(a.playerUrl)
    a.playerUrl = null
    if (typeof window !== "undefined") window.speechSynthesis?.cancel()
    if (live.current.phase !== "listening") setPhase("listening")
  }, [])

  const speak = React.useCallback(async (text: string, signal: AbortSignal) => {
    const { voice: preset, language: lang } = live.current
    const response = await fetch("/api/voice/speak", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, voice: preset }),
      signal,
    })
    const finished = () => {
      if (!signal.aborted && !live.current.ended) setPhase("listening")
    }
    const type = response.headers.get("content-type") ?? ""
    if (response.ok && type.includes("audio")) {
      const chars = Number(response.headers.get("X-Voice-Characters")) || text.length
      const cost = Number(response.headers.get("X-Voice-Cost-Usd")) || 0
      setUsage((u) => ({ chars: u.chars + chars, costUsd: u.costUsd + cost }))
      const url = URL.createObjectURL(await response.blob())
      if (signal.aborted) return URL.revokeObjectURL(url)
      const a = audio.current
      if (!a.player) {
        a.player = new Audio()
        if (a.context) {
          const source = a.context.createMediaElementSource(a.player)
          a.outAnalyser = a.context.createAnalyser()
          a.outAnalyser.fftSize = 64
          source.connect(a.outAnalyser)
          a.outAnalyser.connect(a.context.destination)
        }
      }
      a.playerUrl = url
      a.player.src = url
      a.player.onended = finished
      setPhase("speaking")
      // Strict autoplay policies (Safari) can leave the context suspended, which
      // would silence the media-element source routed through it.
      if (a.context?.state === "suspended") await a.context.resume().catch(() => {})
      await a.player.play().catch(finished)
      return
    }
    // No ElevenLabs key (or it failed): the browser's own voice
    const fallback = (await response.json().catch(() => ({}))) as {
      hint?: string
      error?: string
      characters?: number
    }
    setUsage((u) => ({ ...u, chars: u.chars + (fallback.characters ?? text.length) }))
    setNotice(fallback.error ?? fallback.hint ?? null)
    if (signal.aborted || typeof window === "undefined" || !window.speechSynthesis) {
      return finished()
    }
    const utterance = new SpeechSynthesisUtterance(text)
    const detected = /[іїєґ]/i.test(text)
      ? "uk"
      : /[а-яё]/i.test(text)
        ? "ru"
        : navigator.language
    utterance.lang = speechLocale(lang, detected)
    utterance.onend = finished
    utterance.onerror = finished
    setPhase("speaking")
    window.speechSynthesis.speak(utterance)
  }, [])

  const endCall = React.useCallback(async () => {
    if (live.current.ended) return
    live.current.ended = true
    setEnding(true)
    interrupt()
    const a = audio.current
    if (a.pauseTimer) clearTimeout(a.pauseTimer)
    a.recognition?.abort()
    a.recognition = null
    a.whisperAbort?.abort()
    a.whisperAbort = null
    a.whisperReady = false
    a.stopWhisper?.()
    a.stopWhisper = null
    a.micStream?.getTracks().forEach((track) => track.stop())
    void a.context?.close().catch(() => {})
    a.context = null
    const onClose = onCloseRef.current
    const { startedAt, entries: said, usage: spent } = live.current
    try {
      const response = await fetch("/api/voice/brief", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId,
          threadId,
          history: said.map(({ role, text }) => ({ role, text })),
          durationSec: Math.round((Date.now() - startedAt) / 1000),
          totalChars: spent.chars,
          totalCostUsd: spent.costUsd,
        }),
      })
      const result = (await response.json().catch(() => ({}))) as {
        brief?: string
        marker?: string
        error?: string
      }
      if (!response.ok || !result.brief || !result.marker) {
        onClose(null, result.error ?? "The call brief could not be saved.")
      } else onClose({ brief: result.brief, marker: result.marker })
    } catch (error) {
      onClose(null, error instanceof Error ? error.message : String(error))
    }
  }, [agentId, threadId, interrupt])

  const submit = React.useCallback(
    async (raw: string) => {
      const text = raw.trim()
      if (!text || live.current.ended) return
      const history = live.current.entries.map(({ role, text: said }) => ({
        role,
        text: said,
      }))
      addEntry("user", text)
      if (isGoodbyePhrase(text)) return void endCall()
      interrupt()
      const request = new AbortController()
      audio.current.request = request
      setPhase("thinking")
      try {
        const response = await fetch("/api/voice/turn", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            agentId,
            threadId,
            text,
            history,
            language: live.current.language,
          }),
          signal: request.signal,
        })
        const result = (await response.json()) as { reply?: string; error?: string }
        if (!response.ok || !result.reply) throw new Error(result.error ?? "No reply.")
        if (request.signal.aborted || live.current.ended) return
        addEntry("assistant", result.reply)
        await speak(result.reply, request.signal)
      } catch (error) {
        if (request.signal.aborted) return
        setNotice(error instanceof Error ? error.message : String(error))
        setPhase("listening")
      }
    },
    [agentId, threadId, addEntry, endCall, interrupt, speak]
  )
  const submitRef = React.useRef(submit)
  React.useEffect(() => {
    submitRef.current = submit
  }, [submit])

  // Microphone, analysers and speech recognition, for the life of the call
  React.useEffect(() => {
    const a = audio.current
    let frame = 0
    let disposed = false
    live.current.startedAt = Date.now()

    const AudioCtx =
      typeof window === "undefined"
        ? null
        : (window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext ??
          null)
    if (AudioCtx) {
      a.context = new AudioCtx()
      // Created suspended without a user gesture: no frames would arrive
      if (a.context.state === "suspended") void a.context.resume().catch(() => {})
    }

    // One utterance heard by local Whisper: transcribe, then take the turn
    const onUtterance = (pcm: Float32Array) => {
      setInterim("Transcribing…")
      transcribeWithWhisper(pcm, live.current.language)
        .then((text) => {
          setInterim("")
          if (text && !disposed && !live.current.ended) void submitRef.current(text)
        })
        .catch((error: unknown) => {
          setInterim("")
          if (!disposed) setNotice(error instanceof Error ? error.message : String(error))
        })
    }
    // Starts once Whisper is ready and the microphone is open. The
    // bot's own voice is ignored so it can't answer itself.
    const attachWhisper = () => {
      if (
        disposed ||
        !a.whisper ||
        !a.whisperReady ||
        a.stopWhisper ||
        !a.context ||
        !a.micStream
      )
        return
      if (a.context.state === "suspended") void a.context.resume().catch(() => {})
      a.stopWhisper = recordUtterances(
        a.context,
        a.micStream,
        onUtterance,
        () => live.current.muted || live.current.phase === "speaking"
      )
    }
    // The browser can't recognise speech here (Electron has no speech
    // service): listen with Ghost's local Whisper medium instead
    const switchToWhisper = () => {
      if (disposed || a.whisper) return
      a.whisper = true
      const recognition = a.recognition
      a.recognition = null
      recognition?.abort()
      if (!a.context) {
        setNotice("This browser can't record audio: type in Show chat instead.")
        return
      }
      const abort = new AbortController()
      a.whisperAbort = abort
      void prepareWhisper({
        signal: abort.signal,
        onProgress: (status) => {
          if (!disposed && !live.current.ended) setNotice(voiceReadyLabel(status))
        },
      })
        .then((ready) => {
          if (a.whisperAbort === abort) a.whisperAbort = null
          if (!ready || disposed || live.current.ended) return
          a.whisperReady = true
          setNotice((current) =>
            current?.startsWith("Getting voice ready") ? null : current
          )
          attachWhisper()
        })
        .catch((error: unknown) => {
          if (a.whisperAbort === abort) a.whisperAbort = null
          if (!disposed && !live.current.ended) {
            setNotice(error instanceof Error ? error.message : String(error))
          }
        })
    }

    if (a.context && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          if (disposed || !a.context) return stream.getTracks().forEach((t) => t.stop())
          a.micStream = stream
          a.micAnalyser = a.context.createAnalyser()
          a.micAnalyser.fftSize = 64
          a.context.createMediaStreamSource(stream).connect(a.micAnalyser)
          attachWhisper()
        })
        .catch(() => setNotice("No microphone: type in Show chat instead."))
    }

    const Recognition = recognitionClass()
    if (Recognition) {
      const recognition = new Recognition()
      recognition.continuous = true
      recognition.interimResults = true
      recognition.lang = speechLocale(live.current.language, navigator.language)
      recognition.onresult = (event) => {
        let heard = ""
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i]
          if (result.isFinal) a.pending += ` ${result[0].transcript}`
          else heard += result[0].transcript
        }
        setInterim(heard)
        // Speaking over the bot cuts it off
        if (live.current.phase === "speaking" && (heard || a.pending).trim()) interrupt()
        if (a.pauseTimer) clearTimeout(a.pauseTimer)
        a.pauseTimer = setTimeout(() => {
          const text = a.pending.trim()
          a.pending = ""
          setInterim("")
          if (text) void submitRef.current(text)
        }, PAUSE_MS)
      }
      recognition.onerror = (event) => {
        if (event.error === "network" || event.error === "service-not-allowed")
          switchToWhisper()
        else if (event.error === "not-allowed") {
          setNotice("Microphone access is blocked: type in Show chat instead.")
        }
      }
      recognition.onend = () => {
        // Chrome stops after a while of silence: keep listening for the call
        if (!disposed && !live.current.ended && !live.current.muted && a.recognition) {
          try {
            recognition.start()
          } catch {}
        }
      }
      a.recognition = recognition
      try {
        recognition.start()
      } catch {
        switchToWhisper()
      }
    } else switchToWhisper()

    let data: Uint8Array<ArrayBuffer> | null = null
    const tick = (time: number) => {
      const { phase: now, muted: silent } = live.current
      const shown: VoiceCallState = silent
        ? "muted"
        : now === "speaking"
          ? "speaking"
          : "listening"
      const analyser = shown === "speaking" ? a.outAnalyser : a.micAnalyser
      const playing = shown === "speaking" && a.player && !a.player.paused
      if (shown === "muted") setLevels([])
      else if (analyser && (shown === "listening" || playing)) {
        data ??= new Uint8Array(analyser.frequencyBinCount)
        if (data.length !== analyser.frequencyBinCount) {
          data = new Uint8Array(analyser.frequencyBinCount)
        }
        setLevels(frequencyLevels(analyser, data))
      } else setLevels(animatedLevels(time, shown))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)

    const clock = setInterval(
      () => setElapsed(Math.round((Date.now() - live.current.startedAt) / 1000)),
      1000
    )

    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      clearInterval(clock)
      if (a.pauseTimer) clearTimeout(a.pauseTimer)
      a.recognition?.abort()
      a.recognition = null
      a.whisperAbort?.abort()
      a.whisperAbort = null
      a.stopWhisper?.()
      a.stopWhisper = null
      a.whisper = false
      a.whisperReady = false
      a.request?.abort()
      a.player?.pause()
      if (a.playerUrl) URL.revokeObjectURL(a.playerUrl)
      window.speechSynthesis?.cancel()
      a.micStream?.getTracks().forEach((track) => track.stop())
      void a.context?.close().catch(() => {})
      a.context = null
    }
  }, [interrupt])

  // Language change: restart recognition in the new language
  React.useEffect(() => {
    const recognition = audio.current.recognition
    if (!recognition) return
    const lang = speechLocale(language, navigator.language)
    if (recognition.lang === lang) return
    recognition.lang = lang
    recognition.abort() // onend restarts it
  }, [language])

  const toggleMute = () => {
    const next = !muted
    live.current.muted = next
    setMuted(next)
    const a = audio.current
    a.micStream?.getAudioTracks().forEach((track) => (track.enabled = !next))
    if (next) {
      interrupt()
      a.recognition?.abort()
    } else {
      try {
        a.recognition?.start()
      } catch {}
    }
  }

  const sendDraft = (event: React.FormEvent) => {
    event.preventDefault()
    const text = draft
    setDraft("")
    void submit(text)
  }

  return (
    <VoiceCallBarView
      state={state}
      agentName={agentName}
      levels={levels}
      settingsOpen={panel === "settings"}
      chatOpen={panel === "chat"}
      onSettingsOpenChange={(open) =>
        setPanel((current) =>
          open ? "settings" : current === "settings" ? null : current
        )
      }
      onChatOpenChange={(open) =>
        setPanel((current) => (open ? "chat" : current === "chat" ? null : current))
      }
      onToggleMute={toggleMute}
      onEnd={() => void endCall()}
      ending={ending}
      settingsContent={
        <>
          <label className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Voice</span>
            <Select
              value={voice}
              items={VOICE_PRESETS.map((preset) => ({ value: preset, label: preset }))}
              onValueChange={(next) => {
                if (next !== null) setVoice(next as VoicePreset)
              }}
            >
              <SelectTrigger
                aria-label="Voice"
                className="h-8 rounded-lg border border-input bg-background px-2.5 text-[13px] text-foreground"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {VOICE_PRESETS.map((preset) => (
                  <SelectItem key={preset} value={preset}>
                    {preset}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Language</span>
            <Select
              value={language}
              items={VOICE_LANGUAGES.map((option) => ({
                value: option.id,
                label: option.label,
              }))}
              onValueChange={(next) => {
                if (next !== null) setLanguage(next as VoiceLanguage)
              }}
            >
              <SelectTrigger
                aria-label="Language"
                className="h-8 rounded-lg border border-input bg-background px-2.5 text-[13px] text-foreground"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {VOICE_LANGUAGES.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-border pt-3 tabular-nums">
            <dt className="text-muted-foreground">Elapsed</dt>
            <dd>{formatCallDuration(elapsed)}</dd>
            <dt className="text-muted-foreground">Characters spoken</dt>
            <dd>{usage.chars.toLocaleString("en-US")}</dd>
            <dt className="text-muted-foreground">ElevenLabs cost</dt>
            <dd>{formatUsd(usage.costUsd)}</dd>
          </dl>
        </>
      }
      chatContent={
        <>
          <ol className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
            {entries.length === 0 && !interim && (
              <li className="text-muted-foreground">Say something, or type below.</li>
            )}
            {entries.map((entry) => (
              <li
                key={entry.id}
                className={cn(
                  "max-w-[85%] rounded-2xl px-3 py-1.5",
                  entry.role === "user"
                    ? "self-end bg-secondary text-secondary-foreground"
                    : "self-start bg-transparent text-muted-foreground"
                )}
              >
                {entry.text}
              </li>
            ))}
            {interim && (
              <li className="max-w-[85%] self-end px-3 py-1.5 text-muted-foreground italic">
                {interim}
              </li>
            )}
            {phase === "thinking" && (
              <li className="self-start px-3 text-muted-foreground">
                {agentName} is thinking…
              </li>
            )}
          </ol>
          {notice && <p className="px-1 text-[12px] text-muted-foreground">{notice}</p>}
          <form onSubmit={sendDraft} className="flex items-center gap-2">
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Type instead of speaking…"
              aria-label="Type a message for the call"
              className="h-9 min-w-0 flex-1 rounded-full border border-input bg-background px-3 text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
            <button
              type="submit"
              aria-label="Send to the call"
              disabled={!draft.trim()}
              className="grid size-9 cursor-pointer place-items-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
            >
              <SendIcon className="size-4" />
            </button>
          </form>
        </>
      }
    />
  )
}

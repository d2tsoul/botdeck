"use client"

import * as React from "react"
import Link from "next/link"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"

import { setCached, useCachedFetch } from "@/lib/client-cache"
import type { SpotifyPlaybackState } from "@/lib/spotify"
import { cn } from "@/lib/utils"

// Ghost NowPlaying (docs/ghost-library.md, Part 1 "NowPlaying" + Part 4 Bencho
// "Now playing"), recoloured to Ghost tokens: #1F1F23 raised card, 18px radius,
// #303034 rail with an #F2F2F3 fill, one light Play/Pause key.

export const NOW_PLAYING_POLL_MS = 3000
export const SPOTIFY_STATE_KEY = "/api/spotify/state"
const EASE = [0.22, 1, 0.36, 1] as const

type PlayerAction = "play" | "pause" | "next" | "previous"

// Rejects on a bad response so the cache keeps the last good state
async function fetchSpotifyState(): Promise<SpotifyPlaybackState> {
  const res = await fetch(SPOTIFY_STATE_KEY, { cache: "no-store" })
  if (!res.ok) throw new Error(`Spotify state ${res.status}`)
  return (await res.json()) as SpotifyPlaybackState
}

export function progressPercent(progressMs: number, durationMs: number): number {
  if (!durationMs || durationMs <= 0) return 0
  return Math.min(100, Math.max(0, (progressMs / durationMs) * 100))
}

function MusicNote() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  )
}

function KeyIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}

const ART_CLASS =
  "flex size-10 flex-none items-center justify-center overflow-hidden rounded-[8px] bg-[var(--fill-active,#303034)] text-[var(--ink-muted,#9A9AA0)]"
const CARD_CLASS =
  "flex w-full max-w-[208px] flex-col gap-3 rounded-[18px] bg-[var(--raised,#1F1F23)] p-2.5 font-['Helvetica_Neue',Helvetica,Arial,sans-serif] text-[13px] text-[var(--ink,#F2F2F3)]"
const KEY_CLASS =
  "flex size-8 items-center justify-center rounded-full text-[var(--ink-2,#C8C8CC)] transition-colors hover:text-[var(--ink,#F2F2F3)] disabled:opacity-50"

const RAIL_CLASS = "h-[3px] rounded-full bg-[var(--fill-active,#303034)]"
const PLAY_CLASS =
  "flex size-9 items-center justify-center rounded-full bg-[var(--ink,#F2F2F3)] text-[var(--on-ink,#0E0E10)] disabled:opacity-70"

// Memoized and backed by the shared client cache: navigating between routes
// shows the last known track instantly instead of flashing the empty card
export const NowPlaying = React.memo(function NowPlaying({
  className,
}: {
  className?: string
}) {
  const reduce = useReducedMotion() ?? false
  const { data, refresh } = useCachedFetch(SPOTIFY_STATE_KEY, fetchSpotifyState, {
    staleTimeMs: NOW_PLAYING_POLL_MS,
  })
  const state = data ?? null
  const [pending, setPending] = React.useState(false)
  // Local clock so the rail moves smoothly between polls, re-synced on each new state
  const serverProgressMs = state?.track?.progressMs ?? 0
  const [progressMs, setProgressMs] = React.useState(serverProgressMs)
  const [syncedProgressMs, setSyncedProgressMs] = React.useState(serverProgressMs)
  if (syncedProgressMs !== serverProgressMs) {
    setSyncedProgressMs(serverProgressMs)
    setProgressMs(serverProgressMs)
  }

  const connected = !!state?.connected

  // Poll while connected and the tab is visible (the cache handles the initial load)

  React.useEffect(() => {
    if (!connected) return
    let timer: ReturnType<typeof setInterval> | null = null
    const start = () => {
      if (timer || document.hidden) return
      timer = setInterval(() => void refresh(), NOW_PLAYING_POLL_MS)
    }
    const stop = () => {
      if (timer) clearInterval(timer)
      timer = null
    }
    const onVisibility = () => {
      if (document.hidden) stop()
      else {
        void refresh()
        start()
      }
    }
    start()
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      stop()
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [connected, refresh])

  const isPlaying = !!state?.isPlaying
  const durationMs = state?.track?.durationMs ?? 0
  React.useEffect(() => {
    if (!isPlaying || !durationMs) return
    const tick = setInterval(
      () => setProgressMs((ms) => Math.min(durationMs, ms + 1000)),
      1000
    )
    return () => clearInterval(tick)
  }, [isPlaying, durationMs])

  const control = async (action: PlayerAction) => {
    setPending(true)
    if (action === "play" || action === "pause") {
      if (state) setCached(SPOTIFY_STATE_KEY, { ...state, isPlaying: action === "play" })
    }
    try {
      await fetch("/api/spotify/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
    } finally {
      setPending(false)
      void refresh()
    }
  }

  // Not connected yet: the same full card silhouette, with Play leading to
  // Settings → Music to connect Spotify
  if (!connected) {
    return (
      <section aria-label="Now playing" className={cn(CARD_CLASS, className)}>
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className={ART_CLASS}>
            <MusicNote />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium">Spotify</span>
            <span className="truncate text-[12px] text-[var(--ink-muted,#9A9AA0)]">
              Connect in Settings
            </span>
          </span>
        </div>
        <div aria-hidden="true" className={RAIL_CLASS} />
        <div className="flex items-center justify-center gap-3">
          <button type="button" aria-label="Previous" className={KEY_CLASS} disabled>
            <KeyIcon>
              <path d="M19 20 9 12l10-8z" />
              <path d="M5 19V5" />
            </KeyIcon>
          </button>
          <Link
            href="/settings?section=music"
            aria-label="Play"
            title="Connect Spotify in Settings"
            className={PLAY_CLASS}
          >
            <KeyIcon>
              <path d="M6.5 4 20 12 6.5 20z" />
            </KeyIcon>
          </Link>
          <button type="button" aria-label="Next" className={KEY_CLASS} disabled>
            <KeyIcon>
              <path d="M5 4l10 8-10 8z" />
              <path d="M19 5v14" />
            </KeyIcon>
          </button>
        </div>
      </section>
    )
  }

  const track = state?.track ?? null
  const trackKey = track ? `${track.title}·${track.artist}` : "idle"
  const at = track ? progressPercent(progressMs, track.durationMs) : 0
  const transition = { duration: reduce ? 0 : 0.28, ease: EASE }

  return (
    <section aria-label="Now playing" className={cn(CARD_CLASS, className)}>
      <div className="flex items-center gap-2.5">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={trackKey}
            aria-hidden="true"
            className={ART_CLASS}
            initial={reduce ? false : { opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduce ? undefined : { opacity: 0, scale: 0.9 }}
            transition={transition}
          >
            {track?.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- remote Spotify CDN art
              <img src={track.coverUrl} alt="" className="size-full object-cover" />
            ) : (
              <MusicNote />
            )}
          </motion.span>
        </AnimatePresence>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={trackKey}
            className="flex min-w-0 flex-col"
            initial={reduce ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -4 }}
            transition={transition}
          >
            <span className="truncate font-medium">
              {track?.title ?? "Nothing playing"}
            </span>
            <span className="truncate text-[12px] text-[var(--ink-muted,#9A9AA0)]">
              {track ? track.artist || track.album : "Spotify"}
            </span>
          </motion.span>
        </AnimatePresence>
      </div>

      <div
        aria-hidden="true"
        className={RAIL_CLASS}
        style={{ "--at": `${at}%` } as React.CSSProperties}
      >
        <motion.i
          className="block h-full rounded-full bg-[var(--ink,#F2F2F3)]"
          animate={{ width: `${at}%` }}
          transition={{ duration: reduce ? 0 : 0.9, ease: "linear" }}
        />
      </div>

      <div className="flex items-center justify-center gap-3">
        <button
          type="button"
          aria-label="Previous"
          className={KEY_CLASS}
          disabled={pending}
          onClick={() => void control("previous")}
        >
          <KeyIcon>
            <path d="M19 20 9 12l10-8z" />
            <path d="M5 19V5" />
          </KeyIcon>
        </button>
        <motion.button
          type="button"
          aria-label={isPlaying ? "Pause" : "Play"}
          className={PLAY_CLASS}
          disabled={pending}
          whileTap={reduce ? undefined : { scale: 0.92 }}
          onClick={() => void control(isPlaying ? "pause" : "play")}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={isPlaying ? "pause" : "play"}
              className="flex"
              initial={reduce ? false : { opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduce ? undefined : { opacity: 0, scale: 0.6 }}
              transition={{ duration: reduce ? 0 : 0.16, ease: EASE }}
            >
              <KeyIcon>
                {isPlaying ? (
                  <>
                    <path d="M7 5v14" />
                    <path d="M17 5v14" />
                  </>
                ) : (
                  <path d="M6.5 4 20 12 6.5 20z" />
                )}
              </KeyIcon>
            </motion.span>
          </AnimatePresence>
        </motion.button>
        <button
          type="button"
          aria-label="Next"
          className={KEY_CLASS}
          disabled={pending}
          onClick={() => void control("next")}
        >
          <KeyIcon>
            <path d="M5 4l10 8-10 8z" />
            <path d="M19 5v14" />
          </KeyIcon>
        </button>
      </div>
    </section>
  )
})

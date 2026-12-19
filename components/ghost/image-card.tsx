"use client"

import * as React from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"

// Ghost ImageCard (docs/ghost-library.md, Part 1 "ImageCard" + Part 4 "Generate"):
// 270×330, 20px corners. While forming the picture is soft with a % pill in the
// bottom-left corner; once it lands it is crisp and edge to edge.

export const IMAGE_CARD_SIZE = { width: 270, height: 330 } as const

// Built-in ticker while a picture forms with no known percentage:
// eases 8% → 92% over ~18s, then 100% held briefly before the blur clears
export const FORMING_TICKER = {
  from: 8,
  to: 92,
  durationMs: 18_000,
  holdMs: 350,
} as const

export function formingTicker(elapsedMs: number): number {
  const { from, to, durationMs } = FORMING_TICKER
  const t = Math.min(1, Math.max(0, elapsedMs / durationMs))
  return Math.round(from + (to - from) * (1 - (1 - t) ** 3))
}

export function clampProgress(progress: number | null | undefined): number | null {
  if (progress === null || progress === undefined || Number.isNaN(progress)) return null
  return Math.round(Math.min(100, Math.max(0, progress)))
}

export function imageCardState(progress: number | null | undefined): "forming" | "done" {
  const value = clampProgress(progress)
  return value === null || value >= 100 ? "done" : "forming"
}

export function imageCardLabel(alt: string, progress: number | null | undefined): string {
  return imageCardState(progress) === "forming"
    ? `Generating the picture, ${clampProgress(progress)}% done`
    : alt
}

export function ImageCard({
  src,
  alt = "Generated picture",
  progress = null,
  forming = false,
  className,
  onOpen,
}: {
  // Nano Banana / generate_image output, e.g. /api/media/generated/<file>.png
  src?: string | null
  alt?: string
  // 0–100 while generating; null (or 100) when finished
  progress?: number | null
  // Generating with no known percentage: runs the built-in ticker, and
  // finishes (100%, hold, unblur) when it turns false
  forming?: boolean
  className?: string
  // Click to open the finished picture in the viewer; never while forming
  onOpen?: (trigger: HTMLElement) => void
}) {
  const reduce = Boolean(useReducedMotion())
  const explicit = clampProgress(progress)
  const ticking = forming && explicit === null

  const [elapsed, setElapsed] = React.useState(0)
  const [finishing, setFinishing] = React.useState(false)
  const [wasTicking, setWasTicking] = React.useState(ticking)
  if (ticking !== wasTicking) {
    setWasTicking(ticking)
    setFinishing(!ticking)
    if (ticking) setElapsed(0)
  }

  React.useEffect(() => {
    if (!ticking) return
    const start = Date.now()
    const id = setInterval(() => setElapsed(Date.now() - start), 150)
    return () => clearInterval(id)
  }, [ticking])

  React.useEffect(() => {
    if (!finishing) return
    const id = setTimeout(() => setFinishing(false), FORMING_TICKER.holdMs)
    return () => clearTimeout(id)
  }, [finishing])

  const value = ticking ? formingTicker(elapsed) : finishing ? 100 : explicit
  const soft = ticking || finishing || imageCardState(explicit) === "forming"
  const label = soft ? `Generating the picture, ${value}% done` : alt

  const card = (
    <motion.div
      role="img"
      aria-label={label}
      data-state={soft ? "forming" : undefined}
      initial={reduce ? false : { opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      style={{ width: IMAGE_CARD_SIZE.width, height: IMAGE_CARD_SIZE.height }}
      className={[
        "relative max-w-full shrink-0 overflow-hidden rounded-[20px] bg-[var(--fill)]",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {src ? (
        <motion.img
          src={src}
          alt=""
          draggable={false}
          initial={false}
          animate={{
            filter: soft ? "blur(10px)" : "blur(0px)",
            scale: soft ? 1.06 : 1,
          }}
          transition={{ duration: reduce ? 0 : 0.6, ease: "easeOut" }}
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        // Paper backdrop with a soft organic silhouette and a shimmer sweep
        <div
          aria-hidden="true"
          data-forming-backdrop=""
          className="absolute inset-0 bg-[#E6E6E8] dark:bg-[var(--surface)]"
        >
          <motion.div
            className="absolute inset-0 bg-[radial-gradient(circle_at_30%_25%,var(--fill-active),transparent_70%)]"
            animate={reduce ? undefined : { opacity: [0.6, 1, 0.6] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.div
            className="absolute top-1/2 left-1/2 size-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--fill-active)] blur-2xl"
            animate={
              reduce ? undefined : { scale: [0.9, 1.08, 0.9], opacity: [0.5, 0.85, 0.5] }
            }
            transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.div
            className="absolute inset-y-0 -left-1/2 w-1/2 bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.35),transparent)]"
            animate={reduce ? undefined : { x: ["0%", "400%"] }}
            transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
          />
        </div>
      )}
      <AnimatePresence>
        {soft && (
          <motion.span
            key="count"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="absolute bottom-3 left-3 rounded-full bg-[var(--scrim)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink)] tabular-nums backdrop-blur-sm"
          >
            {value}%
          </motion.span>
        )}
      </AnimatePresence>
    </motion.div>
  )
  if (!onOpen || !src || soft) return card
  return (
    <button
      type="button"
      aria-label={`Open picture: ${alt}`}
      onClick={(event) => onOpen(event.currentTarget)}
      className="block max-w-full shrink-0 cursor-zoom-in rounded-[20px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
    >
      {card}
    </button>
  )
}

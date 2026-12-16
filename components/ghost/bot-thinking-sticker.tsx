"use client"

import * as React from "react"
import { motion, useReducedMotion } from "framer-motion"

import { BotAvatar } from "@/components/glyph"

// Ghost "A · Quiet" bot thinking sticker (docs/ghost-library.md): a neutral
// grey sticker card while a bot works up to its first words, and a compact
// typing pill while the reply streams. Monochrome, no blue, no emoji.

export type BotThinkingMode = "thinking" | "typing"

const EASE = [0.22, 1, 0.36, 1] as const

function Dots({ reduce }: { reduce: boolean }) {
  return (
    <span aria-hidden="true" className="inline-flex items-center gap-1">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          data-dot=""
          className="block size-[5px] rounded-full bg-[#9A9AA0]"
          animate={
            reduce
              ? undefined
              : {
                  y: [0, -3, 0],
                  backgroundColor: ["#9A9AA0", "#F2F2F3", "#9A9AA0"],
                }
          }
          transition={{
            duration: 1.1,
            repeat: Infinity,
            ease: "easeInOut",
            delay: i * 0.16,
          }}
        />
      ))}
    </span>
  )
}

// Floating monochrome ghost with eyes glancing up and rising thought bubbles
function GhostMascot({ size, reduce }: { size: number; reduce: boolean }) {
  const bubbles = [
    { cx: 40, cy: 14, r: 1.6, fill: "#F2F2F3", stroke: "none" },
    { cx: 45, cy: 9, r: 2.2, fill: "none", stroke: "#C8C8CC" },
    { cx: 51, cy: 4, r: 2.8, fill: "none", stroke: "#F2F2F3" },
  ]
  return (
    <motion.svg
      aria-hidden="true"
      data-sticker="ghost"
      viewBox="0 0 56 56"
      width={size}
      height={size}
      className="shrink-0 overflow-visible"
      fill="none"
      animate={reduce ? undefined : { y: [0, -2.5, 0] }}
      transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
    >
      <path
        d="M10 30c0-10 7.6-17 17-17s17 7 17 17v14.5c0 2-2.2 3-3.7 1.8l-2.6-2.1a2 2 0 0 0-2.5 0l-2.7 2.2a2 2 0 0 1-2.5 0l-2.7-2.2a2 2 0 0 0-2.5 0l-2.7 2.2a2 2 0 0 1-2.5 0l-2.7-2.2a2 2 0 0 0-2.5 0l-2.6 2.1C12.2 47.5 10 46.5 10 44.5Z"
        fill="#F2F2F3"
      />
      <path
        d="M14 30c0-8 5.6-13.4 13-13.4"
        stroke="#E6E6E8"
        strokeWidth={2}
        strokeLinecap="round"
      />
      <motion.g
        animate={reduce ? undefined : { y: [0, -1.2, -1.2, 0], x: [0, 0.8, 0.8, 0] }}
        transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
      >
        <ellipse cx={22} cy={29} rx={2.6} ry={3.4} fill="#0E0E10" />
        <ellipse cx={32} cy={29} rx={2.6} ry={3.4} fill="#0E0E10" />
      </motion.g>
      {bubbles.map((b, i) => (
        <motion.circle
          key={i}
          cx={b.cx}
          cy={b.cy}
          r={b.r}
          fill={b.fill}
          stroke={b.stroke}
          strokeWidth={1.2}
          initial={reduce ? false : { opacity: 0, y: 3 }}
          animate={reduce ? { opacity: 1 } : { opacity: [0, 1, 1, 0], y: [3, 0, -1, -3] }}
          transition={{
            duration: 2.4,
            repeat: Infinity,
            ease: "easeInOut",
            delay: i * 0.3,
          }}
        />
      ))}
    </motion.svg>
  )
}

// The thinking card uses the shared Ghost sticker; the typing pill shows the
// bot's own picture when it has one. glyph stays accepted so callers need no change
export function BotThinkingSticker({
  botName,
  avatarUrl,
  mode = "thinking",
}: {
  botName?: string
  glyph?: string | null
  avatarUrl?: string | null
  mode?: BotThinkingMode
}) {
  const reduce = useReducedMotion() ?? false
  const name = botName?.trim() || "Ghost"
  const picture = avatarUrl?.trim()

  if (mode === "typing") {
    return (
      <motion.div
        role="status"
        aria-live="polite"
        data-mode="typing"
        initial={reduce ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 4 }}
        transition={{ duration: 0.2, ease: EASE }}
        className="inline-flex items-center gap-2 self-start rounded-full bg-[var(--surface)] px-3 py-1.5 font-[Helvetica_Neue,Helvetica,Arial,sans-serif] text-[12px] text-[var(--ink-muted)]"
      >
        {picture ? (
          <BotAvatar name={name} avatarUrl={picture} className="shrink-0" />
        ) : (
          <GhostMascot size={32} reduce={reduce} />
        )}
        <span>{name} is typing</span>
        <Dots reduce={reduce} />
      </motion.div>
    )
  }

  return (
    <motion.div
      role="status"
      aria-live="polite"
      data-mode="thinking"
      initial={reduce ? false : { opacity: 0, y: 6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.96 }}
      transition={{ duration: 0.28, ease: EASE }}
      className="inline-flex items-center gap-3 self-start rounded-[20px] bg-[var(--surface)] px-3.5 py-2.5 font-[Helvetica_Neue,Helvetica,Arial,sans-serif]"
    >
      <GhostMascot size={56} reduce={reduce} />
      <span className="flex items-center gap-2 text-[13px] text-[#9A9AA0]">
        <span>{name} is thinking</span>
        <Dots reduce={reduce} />
      </span>
    </motion.div>
  )
}

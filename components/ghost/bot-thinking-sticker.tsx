"use client"

import * as React from "react"
import { motion, useReducedMotion } from "framer-motion"

import { BotAvatar } from "@/components/glyph"

// Ghost bot working indicator: the bot's picture and three dots, outside any
// bubble, no pill and no visible text. Monochrome, no blue, no emoji.

export type BotThinkingMode = "thinking" | "typing"

const EASE = [0.22, 1, 0.36, 1] as const

function Dots({ reduce }: { reduce: boolean }) {
  return (
    <span aria-hidden="true" className="inline-flex items-center gap-1">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          data-dot=""
          className="block size-[5px] rounded-[50%] bg-[#9A9AA0]"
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

// One look for every working state: the bot's own picture (or its letter
// tile) with three dots, sitting bare on the chat background. mode and glyph
// stay accepted so callers need no change
export function BotThinkingSticker({
  botName,
  avatarUrl,
}: {
  botName?: string
  glyph?: string | null
  avatarUrl?: string | null
  mode?: BotThinkingMode
}) {
  const reduce = useReducedMotion() ?? false
  const name = botName?.trim() || "Ghost"

  return (
    <motion.div
      role="status"
      aria-live="polite"
      aria-label={`${name} is working`}
      initial={reduce ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 4 }}
      transition={{ duration: 0.2, ease: EASE }}
      className="inline-flex items-center gap-2 self-start"
    >
      <BotAvatar name={name} avatarUrl={avatarUrl} className="size-9 shrink-0" />
      <Dots reduce={reduce} />
    </motion.div>
  )
}

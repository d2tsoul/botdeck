"use client"

import * as React from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"

// Ghost ImageCard (docs/ghost-library.md, Part 1 "ImageCard" + Part 4 "Generate"):
// 270×330, 20px corners. While forming the picture is soft with a % pill in the
// bottom-left corner; once it lands it is crisp and edge to edge.

export const IMAGE_CARD_SIZE = { width: 270, height: 330 } as const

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
  className,
}: {
  // Nano Banana / generate_image output, e.g. /api/media/generated/<file>.png
  src?: string | null
  alt?: string
  // 0–100 while generating; null (or 100) when finished
  progress?: number | null
  className?: string
}) {
  const reduce = Boolean(useReducedMotion())
  const state = imageCardState(progress)
  const forming = state === "forming"
  const value = clampProgress(progress)

  return (
    <motion.div
      role="img"
      aria-label={imageCardLabel(alt, progress)}
      data-state={forming ? "forming" : undefined}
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
            filter: forming ? "blur(10px)" : "blur(0px)",
            scale: forming ? 1.06 : 1,
          }}
          transition={{ duration: reduce ? 0 : 0.6, ease: "easeOut" }}
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <motion.div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(circle_at_30%_25%,var(--fill-active),var(--surface)_70%)]"
          animate={reduce ? undefined : { opacity: [0.6, 1, 0.6] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
        />
      )}
      <AnimatePresence>
        {forming && (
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
}

"use client"

import { memo, useEffect, useRef, useState } from "react"

import { MessageResponse } from "@/components/ai-elements/message"
import { ghostMarkdownComponents } from "@/components/ghost/markdown-cards"
import { advanceRevealLength, prefersReducedMotion } from "@/lib/streaming-reveal"
import { cn } from "@/lib/utils"

function useStreamingReveal(text: string, streaming?: boolean): string {
  const active = Boolean(streaming) && !prefersReducedMotion()
  const [reveal, setReveal] = useState(() => ({
    shown: text.length,
    prevText: text,
    wasActive: active,
  }))

  let shown = reveal.shown
  if (
    !active ||
    !reveal.wasActive ||
    text.length < reveal.prevText.length ||
    !text.startsWith(reveal.prevText)
  ) {
    shown = text.length
    if (
      reveal.shown !== shown ||
      reveal.prevText !== text ||
      reveal.wasActive !== active
    ) {
      setReveal({ shown, prevText: text, wasActive: active })
    }
  } else if (reveal.prevText !== text) {
    setReveal({ shown, prevText: text, wasActive: active })
  }

  const targetRef = useRef(text)
  const shownRef = useRef(shown)
  useEffect(() => {
    targetRef.current = text
    shownRef.current = shown
  }, [text, shown])

  const behind = active && shown < text.length
  useEffect(() => {
    if (!behind) return
    let rafId = 0
    let lastTime = performance.now()
    const tick = (now: number) => {
      const elapsed = now - lastTime
      lastTime = now
      const target = targetRef.current
      const next = advanceRevealLength(shownRef.current, target, elapsed)
      shownRef.current = next
      setReveal((cur) => (cur.shown === next ? cur : { ...cur, shown: next }))
      if (next < target.length) {
        rafId = requestAnimationFrame(tick)
      }
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [behind])

  if (!active || shown >= text.length) return text
  return text.slice(0, shown)
}

export const Markdown = memo(function Markdown({
  children,
  streaming,
  className,
}: {
  children: string
  streaming?: boolean
  className?: string
}) {
  const revealed = useStreamingReveal(children, streaming)
  return (
    <MessageResponse
      className={cn("prose-xiryn min-w-0", className)}
      components={ghostMarkdownComponents}
      controls={false}
      isAnimating={streaming}
      parseIncompleteMarkdown
    >
      {revealed}
    </MessageResponse>
  )
})

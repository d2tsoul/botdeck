"use client"

import * as React from "react"
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "framer-motion"

// Ghost SendButton (docs/ghost-library.md, Part 1 "SendButton" + Part 4 "Slingshot"):
// a 40px #303034 socket holding a 30px #F2F2F3 ball with a #0E0E10 arrow.
// Click to send, or pull the ball back (down/left) and let go to fling it.

export const SLINGSHOT_PULL_THRESHOLD = 14
const MAX_PULL = 22

// A pull fires when the ball was dragged back (down and/or left) far enough
export function slingshotShouldFire(
  dx: number,
  dy: number,
  threshold = SLINGSHOT_PULL_THRESHOLD
): boolean {
  const back = Math.max(0, dy) + Math.max(0, -dx)
  return back >= threshold
}

export function SlingshotSend({
  onSend,
  onStop,
  busy = false,
  disabled = false,
}: {
  onSend: () => void
  onStop?: () => void
  busy?: boolean
  disabled?: boolean
}) {
  const reduce = Boolean(useReducedMotion())
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const tension = useTransform([x, y], ([dx, dy]: number[]) =>
    Math.min(1, (Math.max(0, dy) + Math.max(0, -dx)) / SLINGSHOT_PULL_THRESHOLD)
  )
  const socketScale = useTransform(tension, [0, 1], [1, 0.92])
  const dragged = React.useRef(false)

  const fling = React.useCallback(() => {
    onSend()
    if (reduce) return
    // Ball leaves the socket up-right, then pops back in
    void animate(x, [x.get(), 26, 0], { duration: 0.45, ease: "easeOut" })
    void animate(y, [y.get(), -26, 0], { duration: 0.45, ease: "easeOut" })
  }, [onSend, reduce, x, y])

  if (busy) {
    return (
      <motion.button
        type="button"
        aria-label="Stop the agent"
        onClick={onStop}
        whileTap={{ scale: 0.92 }}
        className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-secondary transition-colors hover:bg-accent"
      >
        <span className="grid size-[30px] place-items-center rounded-full bg-primary">
          <span className="size-2.5 rounded-[2px] bg-primary-foreground" />
        </span>
      </motion.button>
    )
  }

  return (
    <motion.button
      type="button"
      aria-label="Send"
      disabled={disabled}
      style={{ scale: socketScale }}
      onPointerDownCapture={() => {
        dragged.current = false
      }}
      onClick={() => {
        if (dragged.current) {
          dragged.current = false
          return
        }
        fling()
      }}
      className="relative grid size-10 shrink-0 cursor-pointer touch-none place-items-center rounded-full bg-secondary transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-40"
    >
      <motion.span
        aria-hidden="true"
        drag={!disabled && !reduce}
        dragConstraints={{ left: -MAX_PULL, right: 0, top: 0, bottom: MAX_PULL }}
        dragElastic={0.15}
        dragSnapToOrigin
        dragMomentum={false}
        onDragStart={() => {
          dragged.current = true
        }}
        onDragEnd={() => {
          if (slingshotShouldFire(x.get(), y.get())) fling()
        }}
        whileTap={{ scale: 26 / 30 }}
        style={{ x, y }}
        className="grid size-[30px] cursor-grab place-items-center rounded-full bg-primary text-primary-foreground active:cursor-grabbing"
      >
        <svg viewBox="0 0 16 16" className="size-4" fill="none">
          <path
            d="M4.5 11.5l7-7M5.5 4.5h6v6"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </motion.span>
    </motion.button>
  )
}

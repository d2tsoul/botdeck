"use client"

import * as React from "react"
import { motion, useReducedMotion } from "framer-motion"

// Bencho "Search" (docs/ghost-library.md, Part 4) mapped onto Ghost tokens.
// One object, not two: a single round box whose WIDTH is the state. The lens
// sits at a fixed inset from the left edge, which centres it at the closed
// width (32px) and aligns it with the text once open, so the lens is never
// animated on its own; the box grows around it. Height and the fully round
// corner never change, so the shape stays one rule at every width. A press
// compresses the box for a beat before it expands.

export const SEARCH_CLOSED_SIZE = 32
const LENS = 14
const INSET = (SEARCH_CLOSED_SIZE - LENS) / 2
const SPRING = { type: "spring", stiffness: 520, damping: 40, mass: 0.8 } as const

export function SearchButton({
  value,
  onValueChange,
  open,
  onOpenChange,
  expandedWidth,
  placeholder = "Search",
  label = "Search",
}: {
  value: string
  onValueChange: (value: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  // Width of the open field in px; the parent measures the space it may take
  expandedWidth: number
  placeholder?: string
  label?: string
}) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  const reduceMotion = useReducedMotion()

  React.useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  const close = () => {
    onValueChange("")
    onOpenChange(false)
  }

  return (
    <motion.div
      data-slot="ghost-search"
      data-state={open ? "open" : "closed"}
      initial={false}
      animate={{
        width: open ? Math.max(expandedWidth, SEARCH_CLOSED_SIZE) : SEARCH_CLOSED_SIZE,
      }}
      whileTap={open ? undefined : { scale: 0.92 }}
      transition={reduceMotion ? { duration: 0 } : SPRING}
      className="gh-no-drag relative flex h-8 shrink-0 items-center overflow-hidden rounded-[var(--radius-full)] bg-[var(--fill)] text-[var(--ink-muted)] transition-colors focus-within:text-[var(--ink)] hover:bg-[var(--fill-strong)]"
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => (open ? inputRef.current?.focus() : onOpenChange(true))}
        className="absolute inset-y-0 left-0 grid place-items-center rounded-[var(--radius-full)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
        style={{ width: SEARCH_CLOSED_SIZE }}
      >
        <svg
          aria-hidden
          width={LENS}
          height={LENS}
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        >
          <circle cx="7.6" cy="7.6" r="5.4" />
          <path d="M11.6 11.6 15.4 15.4" />
        </svg>
      </button>
      <input
        ref={inputRef}
        type="search"
        value={value}
        tabIndex={open ? 0 : -1}
        aria-hidden={!open}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") close()
        }}
        onBlur={() => {
          if (!value.trim()) onOpenChange(false)
        }}
        className={
          open
            ? "h-full w-full min-w-0 bg-transparent pr-3 text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)] [&::-webkit-search-cancel-button]:hidden"
            : "pointer-events-none h-full w-full min-w-0 bg-transparent pr-3 text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)] [&::-webkit-search-cancel-button]:hidden"
        }
        style={{ paddingLeft: INSET + LENS + 8, opacity: open ? 1 : 0 }}
      />
    </motion.div>
  )
}

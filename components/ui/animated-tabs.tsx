"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

export interface AnimatedTabItem<T extends string> {
  id: T
  label: string
  icon?: React.ReactNode
  badge?: React.ReactNode
}

export interface AnimatedTabsProps<T extends string> {
  value: T
  onChange: (next: T) => void
  items: ReadonlyArray<AnimatedTabItem<T>>
  size?: "sm" | "md"
  className?: string
  ariaLabel?: string
}

function sanitizePx(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.round(value)
}

export function computeIndicatorStyle(
  left: number,
  width: number
): { transform: string; width: string } {
  const safeLeft = sanitizePx(left)
  const safeWidth = sanitizePx(width)
  return {
    transform: `translate3d(${safeLeft}px, 0, 0)`,
    width: `${safeWidth}px`,
  }
}

const SIZE_STYLES: Record<"sm" | "md", string> = {
  sm: "h-6 gap-1 px-2 text-[12px]",
  md: "h-7 gap-1.5 px-2.5 text-[12.5px]",
}

export function AnimatedTabs<T extends string>({
  value,
  onChange,
  items,
  size = "sm",
  className,
  ariaLabel,
}: AnimatedTabsProps<T>) {
  const tablistRef = React.useRef<HTMLDivElement | null>(null)
  const tabRefs = React.useRef<Map<T, HTMLButtonElement>>(new Map())
  const [indicator, setIndicator] = React.useState<{
    left: number
    width: number
    ready: boolean
  }>({ left: 0, width: 0, ready: false })

  const measure = React.useCallback(() => {
    const activeButton = tabRefs.current.get(value)
    if (!activeButton) {
      setIndicator((prev) => (prev.ready ? { left: 0, width: 0, ready: false } : prev))
      return
    }
    const left = activeButton.offsetLeft
    const width = activeButton.offsetWidth
    setIndicator((prev) =>
      prev.ready && prev.left === left && prev.width === width
        ? prev
        : { left, width, ready: true }
    )
  }, [value])

  React.useLayoutEffect(() => {
    measure()

    if (typeof ResizeObserver === "undefined") return
    const container = tablistRef.current
    const activeButton = tabRefs.current.get(value)
    if (!container && !activeButton) return

    const observer = new ResizeObserver(() => measure())
    if (container) observer.observe(container)
    if (activeButton) observer.observe(activeButton)
    return () => observer.disconnect()
  }, [measure, items, value])

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    if (items.length === 0) return

    let nextIndex: number | null = null
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % items.length
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + items.length) % items.length
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = items.length - 1
    }

    if (nextIndex === null) return
    event.preventDefault()
    const nextItem = items[nextIndex]
    if (!nextItem) return
    if (nextItem.id !== value) {
      onChange(nextItem.id)
    }
    tabRefs.current.get(nextItem.id)?.focus()
  }

  const hasActiveMatch = items.some((item) => item.id === value)

  return (
    <div
      ref={tablistRef}
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      className={cn(
        "relative inline-flex items-center rounded-lg border border-border bg-muted/50 p-0.5 select-none",
        className
      )}
    >
      {indicator.ready && indicator.width > 0 && (
        <span
          aria-hidden="true"
          style={computeIndicatorStyle(indicator.left, indicator.width)}
          className="pointer-events-none absolute inset-y-0.5 left-0 rounded-md bg-surface shadow-xs ring-1 ring-border/60 transition-[transform,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:bg-elevated"
        />
      )}
      {items.map((item, index) => {
        const isActive = item.id === value
        const isFocusable = isActive || (!hasActiveMatch && index === 0)
        return (
          <button
            key={item.id}
            ref={(node) => {
              if (node) {
                tabRefs.current.set(item.id, node)
              } else {
                tabRefs.current.delete(item.id)
              }
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isFocusable ? 0 : -1}
            onClick={() => {
              if (!isActive) onChange(item.id)
            }}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "relative z-10 inline-flex cursor-pointer items-center justify-center rounded-md font-medium whitespace-nowrap transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] outline-none focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100",
              SIZE_STYLES[size],
              isActive
                ? "text-foreground"
                : "text-muted-foreground hover:bg-accent/40 hover:text-foreground"
            )}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge}
          </button>
        )
      })}
    </div>
  )
}

"use client"

import * as React from "react"
import Link from "next/link"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { ChevronUpIcon } from "lucide-react"

import { toast } from "@/components/ui/toast"
import { invalidateCache, setCached, useCachedFetch } from "@/lib/client-cache"
import { cn } from "@/lib/utils"

// Ghost ContextMeter (docs/ghost-library.md, Part 1 "ContextMeter" + Part 4
// Bencho "Context meter"), mapped strictly to Ghost tokens: 296px pop card on
// #1A1A1D surface, coral #FF6B6B for chat, violet/orange/amber/green for
// files/tools/system/memory, #2B2B2E unused track, and #F2F2F3 Compact pill.

export type ContextKindId = "chat" | "files" | "tools" | "system" | "memory"

export type ContextBreakdown = Record<ContextKindId, number>

export type ContextMeterData = {
  threadId?: string | null
  limit: number
  total: number
  breakdown: ContextBreakdown
  messageCount?: number
  canCompact?: boolean
  // Claude Code reported the total and limit; only the split is a guess
  estimatedBreakdown?: boolean
}

export type ContextKindMeta = {
  id: ContextKindId
  label: string
  token: string
  hex: string
}

export const CONTEXT_KINDS: readonly ContextKindMeta[] = [
  { id: "chat", label: "Chat", token: "--chart-1", hex: "var(--chart-1)" },
  { id: "files", label: "Files", token: "--chart-2", hex: "var(--chart-2)" },
  { id: "tools", label: "Tools", token: "--chart-3", hex: "var(--chart-3)" },
  { id: "system", label: "System", token: "--chart-4", hex: "var(--chart-4)" },
  { id: "memory", label: "Memory", token: "--chart-5", hex: "var(--chart-5)" },
] as const

export const DEFAULT_CONTEXT_LIMIT = 200_000

// Past this share of the limit the meter warns, and with auto-compact on the
// chat compacts itself after the turn (AUTO_COMPACT_RATIO in lib/agent/context)
export const CONTEXT_WARNING_RATIO = 0.8

export function isContextWarning(data: { total: number; limit: number }): boolean {
  return data.limit > 0 && data.total >= CONTEXT_WARNING_RATIO * data.limit
}

const EMPTY_DATA: ContextMeterData = {
  threadId: null,
  limit: DEFAULT_CONTEXT_LIMIT,
  total: 0,
  breakdown: { chat: 0, files: 0, tools: 0, system: 0, memory: 0 },
  messageCount: 0,
  canCompact: false,
}

export function threadContextKey(threadId: string): string {
  return `/api/threads/${encodeURIComponent(threadId)}/context`
}

export function formatContextTokens(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens))
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(1)}K`
  }
  return safe.toLocaleString("en-US")
}

export function formatLimitLabel(limit: number): string {
  if (limit >= 1000) {
    const k = limit / 1000
    return `of ${Number.isInteger(k) ? k : k.toFixed(1)}K`
  }
  return `of ${limit}`
}

export function orderedContextKinds(breakdown: ContextBreakdown): ContextKindMeta[] {
  return [...CONTEXT_KINDS].sort((a, b) => breakdown[b.id] - breakdown[a.id])
}

function RollingFigure({
  text,
  up,
  reduce,
}: {
  text: string
  up: boolean
  reduce: boolean
}) {
  const chars = text.split("")
  return (
    <span className="inline-flex leading-none" aria-hidden="true">
      {chars.map((char, i) => {
        const place = chars.length - 1 - i
        if (!/[0-9]/.test(char)) {
          return (
            <span key={`s${place}`} className="leading-[1.15em]">
              {char}
            </span>
          )
        }
        return (
          <span
            key={`p${place}`}
            className="relative inline-block h-[1.15em] overflow-hidden"
          >
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span
                key={char}
                className="block leading-[1.15em]"
                initial={
                  reduce
                    ? false
                    : { y: up ? "0.18em" : "-0.18em", opacity: 0, filter: "blur(2px)" }
                }
                animate={{ y: "0em", opacity: 1, filter: "blur(0px)" }}
                exit={
                  reduce
                    ? undefined
                    : { opacity: 0, filter: "blur(2px)", transition: { duration: 0.14 } }
                }
                transition={{
                  duration: reduce ? 0 : 0.45,
                  ease: [0.34, 1.45, 0.64, 1],
                  delay: reduce ? 0 : i * 0.05,
                }}
              >
                {char}
              </motion.span>
            </AnimatePresence>
          </span>
        )
      })}
    </span>
  )
}

function segmentRadius(first: boolean, last: boolean): React.CSSProperties {
  return {
    borderTopLeftRadius: first ? 6 : 2,
    borderBottomLeftRadius: first ? 6 : 2,
    borderTopRightRadius: last ? 6 : 2,
    borderBottomRightRadius: last ? 6 : 2,
  }
}

export type ContextMeterCardProps = {
  data: ContextMeterData
  compacting?: boolean
  onCompact?: () => void
  onOpenUsage?: () => void
  onOpenPlans?: () => void
  pop?: boolean
  className?: string
}

export function ContextMeterCard({
  data,
  compacting = false,
  onCompact,
  onOpenUsage,
  onOpenPlans,
  pop = true,
  className,
}: ContextMeterCardProps) {
  const reduce = useReducedMotion() ?? false
  const [hot, setHot] = React.useState<ContextKindId | null>(null)
  const [pinned, setPinned] = React.useState<ContextKindId | null>(null)

  const order = React.useMemo(() => orderedContextKinds(data.breakdown), [data.breakdown])

  const activeKindId = hot ?? pinned
  const activeKind = activeKindId
    ? (CONTEXT_KINDS.find((k) => k.id === activeKindId) ?? null)
    : null
  const displayTokens = activeKind ? data.breakdown[activeKind.id] : data.total
  const displayText = formatContextTokens(displayTokens)

  const prevTokensRef = React.useRef(displayTokens)
  const [rollingUp, setRollingUp] = React.useState(true)
  React.useEffect(() => {
    if (displayTokens !== prevTokensRef.current) {
      setRollingUp(displayTokens > prevTokensRef.current)
      prevTokensRef.current = displayTokens
    }
  }, [displayTokens])

  const limit = Math.max(1, data.limit || DEFAULT_CONTEXT_LIMIT)
  const remaining = Math.max(0, limit - data.total)
  const canCompact = Boolean(data.threadId) && Boolean(onCompact) && !compacting

  return (
    <section
      aria-label="Context"
      data-hot={activeKindId ?? undefined}
      data-warning={isContextWarning(data) || undefined}
      onPointerLeave={() => setHot(null)}
      className={cn(
        "w-[296px] rounded-2xl border border-border bg-popover p-4 font-sans text-[13px] text-popover-foreground select-none",
        pop && "shadow-lg",
        className
      )}
    >
      {/* Header: title + primary Compact pill */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-[16px] leading-[20px] font-medium tracking-[-0.01em]">
          Context
        </h2>
        <button
          type="button"
          disabled={!canCompact}
          onClick={onCompact}
          className="inline-flex h-7 cursor-pointer items-center justify-center rounded-full bg-primary px-3 text-[13px] font-medium text-primary-foreground transition-transform hover:bg-primary/90 active:scale-95 disabled:opacity-40"
        >
          {compacting ? "Compacting…" : "Compact"}
        </button>
      </div>

      {/* Odometer total / hovered category count */}
      <div className="mt-3 mb-4 flex items-baseline gap-1.5" aria-live="polite">
        <b className="relative text-[30px] leading-[32px] font-medium tabular-nums">
          <span className="sr-only">{displayText}</span>
          <RollingFigure text={displayText} up={rollingUp} reduce={reduce} />
        </b>
        <span className="text-[13px] text-muted-foreground">
          {activeKind
            ? `${activeKind.label} · ${data.breakdown[activeKind.id].toLocaleString("en-US")} tokens`
            : formatLimitLabel(limit)}
        </span>
      </div>

      {/* 5-segment horizontal bar + unused track */}
      <div
        className="flex h-[40px] gap-[3px]"
        aria-hidden="true"
        onPointerLeave={() => setHot(null)}
      >
        {order.map((kind, idx) => {
          const val = data.breakdown[kind.id]
          const dimmed = activeKindId !== null && activeKindId !== kind.id
          return (
            <span
              key={kind.id}
              data-kind={kind.id}
              data-dim={dimmed || undefined}
              onPointerEnter={() => setHot(kind.id)}
              style={{
                flexBasis: 0,
                flexGrow: Math.max(0.001, val),
                minWidth: val > 0 ? 3 : 0,
                background: `var(${kind.token})`,
                opacity: dimmed ? 0.22 : 1,
                transition: reduce
                  ? "none"
                  : "flex-grow 820ms cubic-bezier(0.65, 0, 0.2, 1), opacity 220ms ease",
                ...segmentRadius(idx === 0, false),
              }}
            />
          )
        })}
        <span
          data-kind="unused"
          data-dim={activeKindId !== null || undefined}
          onPointerEnter={() => setHot(null)}
          style={{
            flexBasis: 0,
            flexGrow: Math.max(remaining, data.total === 0 ? limit : 0.001),
            minWidth: remaining > 0 || data.total === 0 ? 3 : 0,
            background: "var(--muted)",
            opacity: activeKindId !== null ? 0.22 : 1,
            transition: reduce
              ? "none"
              : "flex-grow 820ms cubic-bezier(0.65, 0, 0.2, 1), opacity 220ms ease",
            ...segmentRadius(false, true),
          }}
        />
      </div>

      {data.estimatedBreakdown && (
        <p className="mt-2 mb-0 text-[12px] text-muted-foreground">
          Breakdown is estimated
        </p>
      )}

      {/* Labelled interactive category chips */}
      <div className="mt-4 flex flex-wrap gap-1.5" onPointerLeave={() => setHot(null)}>
        {order.map((kind) => {
          const isOn = activeKindId === kind.id
          const tokens = data.breakdown[kind.id]
          return (
            <button
              key={kind.id}
              type="button"
              data-on={isOn || undefined}
              aria-pressed={pinned === kind.id}
              title={`${kind.label}: ${tokens.toLocaleString("en-US")} tokens`}
              onPointerEnter={() => setHot(kind.id)}
              onFocus={() => setHot(kind.id)}
              onBlur={() => setHot(null)}
              onClick={() => setPinned((prev) => (prev === kind.id ? null : kind.id))}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center gap-2 rounded-full bg-secondary px-3 text-[13px] text-secondary-foreground transition-[background-color,transform] duration-150",
                isOn && "scale-[0.975] bg-accent text-accent-foreground"
              )}
            >
              <i
                data-kind={kind.id}
                aria-hidden="true"
                className="block size-2 rounded-[2px]"
                style={{ background: `var(${kind.token})` }}
              />
              {kind.label}
            </button>
          )
        })}
      </div>

      {/* Footer links to Usage overview and Plans modal */}
      {(onOpenUsage || onOpenPlans) && (
        <div className="mt-3 flex items-center justify-between border-t border-border pt-2.5 text-[12px] text-muted-foreground">
          <Link
            href="/usage"
            onClick={onOpenUsage}
            className="rounded-md px-1.5 py-1 transition-colors hover:bg-accent hover:text-foreground"
          >
            Open usage
          </Link>
          {onOpenPlans && (
            <button
              type="button"
              onClick={onOpenPlans}
              className="cursor-pointer rounded-md px-1.5 py-1 transition-colors hover:bg-accent hover:text-foreground"
            >
              Plans
            </button>
          )}
        </div>
      )}
    </section>
  )
}

// Memoized; reads thread context through the shared client cache so reopening
// shows the last snapshot instantly while it revalidates in the background
export const ContextMeter = React.memo(function ContextMeter({
  threadId,
  onNavigate,
  onOpenPlans,
  className,
}: {
  threadId: string | null
  onNavigate?: () => void
  onOpenPlans?: () => void
  className?: string
}) {
  const reduce = useReducedMotion() ?? false
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const [hovered, setHovered] = React.useState(false)
  const [pinnedOpen, setPinnedOpen] = React.useState(false)
  const [compacting, setCompacting] = React.useState(false)

  const open = hovered || pinnedOpen
  const cacheKey = threadId ? threadContextKey(threadId) : null
  const fetchContext = React.useCallback(async (): Promise<ContextMeterData> => {
    const res = await fetch(cacheKey!, { cache: "no-store" })
    // Offline or server restarting: the cache retains the last snapshot
    if (!res.ok) throw new Error(`Context ${res.status}`)
    return { ...((await res.json()) as ContextMeterData), threadId }
  }, [cacheKey, threadId])
  // Only fetch while the popover is open; staleTime 0 revalidates on every open
  const { data } = useCachedFetch(cacheKey, fetchContext, {
    enabled: open,
    staleTimeMs: 0,
  })
  const effectiveData = data ?? EMPTY_DATA

  // Close the popover (pinned or hover-opened) on outside click, Escape or
  // window blur, so it never stays stuck open over Chat or Issues
  React.useEffect(() => {
    if (!open) return
    const close = () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
      setPinnedOpen(false)
      setHovered(false)
    }
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) close()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close()
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    window.addEventListener("blur", close)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("blur", close)
    }
  }, [open])

  React.useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    }
  }, [])

  const handlePointerEnter = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    setHovered(true)
  }

  const handlePointerLeave = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      setHovered(false)
    }, 160)
  }

  const handleCompact = async () => {
    if (!threadId || compacting) return
    setCompacting(true)
    const previousTotal = effectiveData.total
    try {
      const res = await fetch(`/api/threads/${encodeURIComponent(threadId)}/context`, {
        method: "POST",
      })
      const payload = (await res.json().catch(() => null)) as
        | (ContextMeterData & {
            compacted?: boolean
            removedCount?: number
            error?: string
          })
        | null
      if (!res.ok || !payload || payload.error) {
        throw new Error(payload?.error || "Could not compact this thread.")
      }
      // Compacting changes this thread's context: drop the old snapshot, keep the fresh one
      const key = threadContextKey(threadId)
      invalidateCache(key)
      setCached<ContextMeterData>(key, { ...payload, threadId })
      if (payload.compacted) {
        const saved = Math.max(0, previousTotal - payload.total)
        toast.add({
          type: "success",
          title: `Compacted ${payload.removedCount ?? 0} messages`,
          description:
            saved > 0
              ? `Freed ${formatContextTokens(saved)} tokens and saved a memory checkpoint.`
              : "Older messages condensed into a checkpoint.",
        })
        window.dispatchEvent(
          new CustomEvent("ghost:thread-compacted", { detail: { threadId } })
        )
      } else {
        toast.add({
          type: "info",
          title: "Nothing to compact yet",
          description: "Threads need more than 4 messages before compacting.",
        })
      }
    } catch (err) {
      toast.add({
        type: "error",
        title: "Compact failed",
        description: err instanceof Error ? err.message : "Could not compact context.",
      })
    } finally {
      setCompacting(false)
    }
  }

  return (
    <div
      ref={containerRef}
      className={cn("relative", className)}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <AnimatePresence>
        {open && (
          <motion.div
            initial={reduce ? false : { opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? undefined : { opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: reduce ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="fixed bottom-12 left-3 z-50"
          >
            <ContextMeterCard
              data={effectiveData}
              compacting={compacting}
              onCompact={() => void handleCompact()}
              onOpenUsage={() => {
                setPinnedOpen(false)
                setHovered(false)
                onNavigate?.()
              }}
              onOpenPlans={
                onOpenPlans
                  ? () => {
                      setPinnedOpen(false)
                      setHovered(false)
                      onOpenPlans()
                    }
                  : undefined
              }
            />
          </motion.div>
        )}
      </AnimatePresence>

      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setPinnedOpen((v) => !v)}
        className="inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded-full bg-secondary pr-2 pl-3 text-[12px] text-secondary-foreground transition-colors hover:bg-secondary/80"
      >
        Usage
        <ChevronUpIcon
          aria-hidden
          className={cn(
            "size-3.5 text-muted-foreground transition-transform duration-150",
            open && "rotate-180"
          )}
        />
      </button>
    </div>
  )
})

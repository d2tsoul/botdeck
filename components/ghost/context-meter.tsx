"use client"

import * as React from "react"
import Link from "next/link"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { ChevronUpIcon } from "lucide-react"

import { toast } from "@/components/ui/toast"
import { invalidateCache, setCached, useCachedFetch } from "@/lib/client-cache"
import { isEffortLevel, type EffortLevel } from "@/lib/harnesses/models"
import { cn } from "@/lib/utils"

// Ghost ContextMeter (docs/ghost-library.md, Part 1 "ContextMeter" + Part 4
// Bencho "Context meter"), mapped strictly to Ghost tokens: 296px pop card on
// #1A1A1D surface, coral #FF6B6B for chat, violet/orange/amber/green for
// files/tools/system/memory, #2B2B2E unused track, and #F2F2F3 Compact pill.

export type ContextKindId = "chat" | "files" | "tools" | "system" | "memory"

export type ContextBreakdown = Record<ContextKindId, number>

export type ContextMeterData = {
  threadId?: string | null
  agentId?: string | null
  limit: number
  total: number
  breakdown: ContextBreakdown
  messageCount?: number
  canCompact?: boolean
  // Set when this bot's runtime cannot compact yet (e.g. Antigravity)
  compactUnavailableReason?: string | null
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
  { id: "chat", label: "Chat", token: "--ctx-chat", hex: "#FF6B6B" },
  { id: "files", label: "Files", token: "--ctx-files", hex: "#D77BF2" },
  { id: "tools", label: "Tools", token: "--ctx-tools", hex: "#FF7A1A" },
  { id: "system", label: "System", token: "--ctx-system", hex: "#FFBE1A" },
  { id: "memory", label: "Memory", token: "--ctx-memory", hex: "#34C759" },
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

const compactingThreads = new Set<string>()
const compactingListeners = new Set<() => void>()

function notifyCompacting() {
  for (const listener of compactingListeners) listener()
}

function setThreadCompacting(threadId: string, active: boolean) {
  const changed = active
    ? !compactingThreads.has(threadId) && (compactingThreads.add(threadId), true)
    : compactingThreads.delete(threadId)
  if (changed) notifyCompacting()
}

function subscribeCompacting(listener: () => void) {
  compactingListeners.add(listener)
  return () => {
    compactingListeners.delete(listener)
  }
}

function useIsThreadCompacting(threadId: string | null): boolean {
  return React.useSyncExternalStore(
    subscribeCompacting,
    () => Boolean(threadId && compactingThreads.has(threadId)),
    () => false
  )
}

function readSavedEffort(
  agentId: string | null | undefined,
  threadId: string
): EffortLevel | undefined {
  try {
    const raw =
      (agentId ? localStorage.getItem(`ghost:effort:${agentId}`) : null) ??
      localStorage.getItem(`ghost:effort:${threadId}`)
    return isEffortLevel(raw) ? raw : undefined
  } catch {
    return undefined
  }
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
  const compactUnavailableReason = data.compactUnavailableReason ?? undefined
  const canCompact =
    Boolean(data.threadId) &&
    Boolean(onCompact) &&
    !compacting &&
    !compactUnavailableReason

  return (
    <section
      aria-label="Context"
      data-hot={activeKindId ?? undefined}
      data-warning={isContextWarning(data) || undefined}
      onPointerLeave={() => setHot(null)}
      className={cn(
        "gh-meter w-[296px] rounded-[20px] bg-[var(--surface,#1A1A1D)] p-4 font-['Helvetica_Neue',Helvetica,Arial,sans-serif] text-[13px] text-[var(--ink,#F2F2F3)] select-none",
        pop && "gh-meter-pop shadow-[var(--shadow-pop)]",
        className
      )}
    >
      {/* Header: title + single light primary Compact pill */}
      <div className="gh-meter-head flex items-center justify-between gap-2">
        <h2 className="gh-meter-title m-0 text-[16px] leading-[20px] font-medium tracking-[-0.01em]">
          Context
        </h2>
        <button
          type="button"
          disabled={!canCompact}
          title={compactUnavailableReason}
          onClick={onCompact}
          className="gh-btn gh-btn-primary inline-flex h-7 items-center justify-center rounded-full bg-[var(--ink,#F2F2F3)] px-3 text-[13px] font-medium text-[var(--on-ink,#0E0E10)] transition-transform active:scale-95 disabled:opacity-40"
        >
          {compacting ? "Compacting…" : "Compact"}
        </button>
      </div>

      {/* Odometer total / hovered category count */}
      <div
        className="gh-meter-total mt-3 mb-4 flex items-baseline gap-1.5"
        aria-live="polite"
      >
        <b className="relative text-[30px] leading-[32px] font-medium tabular-nums">
          <span className="sr-only">{displayText}</span>
          <RollingFigure text={displayText} up={rollingUp} reduce={reduce} />
        </b>
        <span className="text-[13px] text-[var(--ink-muted,#9A9AA0)]">
          {activeKind
            ? `${activeKind.label} · ${data.breakdown[activeKind.id].toLocaleString("en-US")} tokens`
            : formatLimitLabel(limit)}
        </span>
      </div>

      {/* 5-segment horizontal bar + unused track */}
      <div
        className="gh-meter-bar flex h-[40px] gap-[3px]"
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
                background: `var(${kind.token}, ${kind.hex})`,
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
            background: "var(--track, #2B2B2E)",
            opacity: activeKindId !== null ? 0.22 : 1,
            transition: reduce
              ? "none"
              : "flex-grow 820ms cubic-bezier(0.65, 0, 0.2, 1), opacity 220ms ease",
            ...segmentRadius(false, true),
          }}
        />
      </div>

      {data.estimatedBreakdown && (
        <p className="gh-meter-estimate mt-2 mb-0 text-[12px] text-[var(--ink-muted,#9A9AA0)]">
          Breakdown is estimated
        </p>
      )}

      {/* Labelled interactive category chips */}
      <div
        className="gh-meter-keys mt-4 flex flex-wrap gap-1.5"
        onPointerLeave={() => setHot(null)}
      >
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
                "gh-chip inline-flex h-8 items-center gap-2 rounded-full bg-[var(--fill-strong,#272729)] px-3 text-[13px] text-[var(--ink,#F2F2F3)] transition-[background-color,transform] duration-150",
                isOn && "scale-[0.975] bg-[var(--fill-active,#303034)]"
              )}
            >
              <i
                data-kind={kind.id}
                aria-hidden="true"
                className="block size-2 rounded-[2px]"
                style={{ background: `var(${kind.token}, ${kind.hex})` }}
              />
              {kind.label}
            </button>
          )
        })}
      </div>

      {/* Footer links to Usage overview and Plans modal */}
      {(onOpenUsage || onOpenPlans) && (
        <div className="mt-3 flex items-center justify-between border-t border-[var(--track,#2B2B2E)] pt-2.5 text-[12px] text-[var(--ink-muted,#9A9AA0)]">
          <Link
            href="/usage"
            onClick={onOpenUsage}
            className="rounded-[6px] px-1.5 py-1 transition-colors hover:bg-[var(--fill,#222226)] hover:text-[var(--ink,#F2F2F3)]"
          >
            Open usage
          </Link>
          {onOpenPlans && (
            <button
              type="button"
              onClick={onOpenPlans}
              className="rounded-[6px] px-1.5 py-1 transition-colors hover:bg-[var(--fill,#222226)] hover:text-[var(--ink,#F2F2F3)]"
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
  const compacting = useIsThreadCompacting(threadId)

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
    const targetThreadId = threadId
    if (!targetThreadId || compactingThreads.has(targetThreadId)) return
    setThreadCompacting(targetThreadId, true)
    const previousTotal = effectiveData.total
    try {
      const effort = readSavedEffort(effectiveData.agentId, targetThreadId)
      const res = await fetch(
        `/api/threads/${encodeURIComponent(targetThreadId)}/context`,
        {
          method: "POST",
          ...(effort
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ effort }),
              }
            : {}),
        }
      )
      const payload = (await res.json().catch(() => null)) as
        | (ContextMeterData & {
            compacted?: boolean
            removedCount?: number
            preTokens?: number
            postTokens?: number
            reason?: "no-session" | "too-few-messages"
            error?: string
          })
        | null
      if (!res.ok || !payload || payload.error) {
        throw new Error(payload?.error || "Could not compact this thread.")
      }
      // Compacting changes this thread's context: drop the old snapshot, keep the fresh one
      const key = threadContextKey(targetThreadId)
      invalidateCache(key)
      setCached<ContextMeterData>(key, { ...payload, threadId: targetThreadId })
      if (payload.compacted) {
        if (
          typeof payload.preTokens === "number" &&
          typeof payload.postTokens === "number"
        ) {
          toast.add({
            type: "success",
            title: "Session compacted",
            description: `Reduced context from ${formatContextTokens(payload.preTokens)} to ${formatContextTokens(payload.postTokens)} tokens.`,
          })
        } else {
          const saved = Math.max(0, previousTotal - payload.total)
          toast.add({
            type: "success",
            title: `Compacted ${payload.removedCount ?? 0} messages`,
            description:
              saved > 0
                ? `Freed ${formatContextTokens(saved)} tokens.`
                : "Older messages condensed into a checkpoint.",
          })
        }
        window.dispatchEvent(
          new CustomEvent("ghost:thread-compacted", {
            detail: { threadId: targetThreadId },
          })
        )
      } else if (payload.reason === "no-session") {
        toast.add({
          type: "info",
          title: "Nothing to compact yet",
          description: "Start a conversation with Claude before compacting.",
        })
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
      setThreadCompacting(targetThreadId, false)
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
        className="gh-btn gh-btn-menu h-7 gap-1 rounded-[var(--radius-full)] pr-2 pl-3"
      >
        Usage
        <ChevronUpIcon
          aria-hidden
          className={cn(
            "size-3.5 text-[var(--ink-muted)] transition-transform duration-150",
            open && "rotate-180"
          )}
        />
      </button>
    </div>
  )
})

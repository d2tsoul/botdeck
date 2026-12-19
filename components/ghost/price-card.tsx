"use client"

import * as React from "react"
import { motion, useReducedMotion } from "framer-motion"

import {
  buildSparkline,
  formatChangePercent,
  formatPriceParts,
  formatSignedChange,
  MARKET_WINDOWS,
  normalizeMarketSymbol,
  normalizeMarketWindow,
  windowSpanLabel,
  type MarketSnapshot,
  type MarketWindow,
} from "@/lib/market"
import { cn } from "@/lib/utils"

// Ghost PriceCard (docs/ghost-library.md, Part 1 "PriceCard" + Part 4 Bencho
// "Pull to refresh"), mapped strictly to Ghost tokens: it sits in a bot bubble and
// takes the bubble colour as its surface, --up (#34D17A) / --up-line (#1F9D55) / --down (#FF7A4D), zero blue.

export const PRICE_PULL_THRESHOLD = 58
const PULL_RESISTANCE = 510
const PULL_GROW_CAP = 96
const PULL_DEADZONE = 4
const RING_DOTS = 6
const PLOT_HEIGHT = 92
const PLOT_PAD_Y = 6
const DOT_SIZE = 9

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t

export function computePullOffset(rawDy: number): number {
  const safe = Math.max(0, rawDy)
  const drawn = (PULL_RESISTANCE * safe) / (PULL_RESISTANCE + safe)
  return PULL_GROW_CAP * Math.tanh(drawn / PULL_GROW_CAP)
}

export function isPullArmed(offset: number, threshold = PRICE_PULL_THRESHOLD): boolean {
  return offset >= threshold
}

function RefreshDots({
  progress,
  spinning,
  armed,
  reduce,
}: {
  progress: number
  spinning: boolean
  armed: boolean
  reduce: boolean
}) {
  const dots = Array.from({ length: RING_DOTS }, (_, i) => i)
  // Five/six droplets sit scattered at rest and draw together as you pull;
  // crossing the threshold fuses them, then opens into a spinning ring.
  const radius = spinning ? 8 : mix(14, 3.5, clamp(progress, 0, 1))
  const dotR = armed && !spinning ? 3 : 2.1

  return (
    <motion.svg
      aria-hidden="true"
      width="32"
      height="32"
      viewBox="-18 -18 36 36"
      className="text-[var(--ink-muted,#9A9AA0)]"
      animate={spinning && !reduce ? { rotate: 360 } : { rotate: progress * 120 }}
      transition={
        spinning && !reduce
          ? { duration: 0.9, ease: "linear", repeat: Infinity }
          : { duration: 0.1 }
      }
    >
      {dots.map((i) => {
        const angle = (i / RING_DOTS) * Math.PI * 2 - Math.PI / 2
        const cx = Math.cos(angle) * radius
        const cy = Math.sin(angle) * radius
        return (
          <circle
            key={i}
            cx={cx}
            cy={cy}
            r={dotR}
            fill={armed || spinning ? "var(--ink, #F2F2F3)" : "currentColor"}
            opacity={
              spinning ? 0.35 + (i / RING_DOTS) * 0.65 : clamp(progress * 1.4, 0.2, 1)
            }
          />
        )
      })}
    </motion.svg>
  )
}

export type PriceCardProps = {
  symbol: string
  initialWindow?: MarketWindow
  initialData?: MarketSnapshot | null
  className?: string
}

export function PriceCard({
  symbol,
  initialWindow = "1D",
  initialData = null,
  className,
}: PriceCardProps) {
  const reduce = useReducedMotion() ?? false
  const asset = normalizeMarketSymbol(symbol)
  const resolvedSymbol = asset?.symbol ?? symbol.toUpperCase()
  const resolvedName = asset?.name ?? resolvedSymbol

  const [windowKey, setWindowKey] = React.useState<MarketWindow>(
    normalizeMarketWindow(initialData?.window ?? initialWindow) ?? "1D"
  )
  const [data, setData] = React.useState<MarketSnapshot | null>(initialData)
  const [loading, setLoading] = React.useState<boolean>(!initialData)
  const [error, setError] = React.useState<string | null>(null)

  // Pull-to-refresh gesture state
  const [pullOffset, setPullOffset] = React.useState(0)
  const [phase, setPhase] = React.useState<"idle" | "hold" | "work">("idle")
  const grabRef = React.useRef<{ x: number; y: number; active: boolean } | null>(null)

  // Interactive scrub along the sparkline
  const [scrubIndex, setScrubIndex] = React.useState<number | null>(null)
  const plotRef = React.useRef<HTMLDivElement | null>(null)

  const fetchPrice = React.useCallback(
    async (nextWindow: MarketWindow, bypassCache = false) => {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({
          symbol: resolvedSymbol,
          window: nextWindow,
        })
        if (bypassCache) params.set("refresh", "1")
        const res = await fetch(`/api/market?${params.toString()}`, {
          cache: "no-store",
        })
        const payload = (await res.json().catch(() => null)) as
          MarketSnapshot | { error?: string } | null
        if (!res.ok || !payload || !("symbol" in payload)) {
          throw new Error(
            (payload && "error" in payload && payload.error) ||
              "Could not load market data."
          )
        }
        setData(payload)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Market data unavailable.")
      } finally {
        setLoading(false)
      }
    },
    [resolvedSymbol]
  )

  const initialFetchDone = React.useRef(false)
  React.useEffect(() => {
    if (initialData && !initialFetchDone.current) {
      initialFetchDone.current = true
      return
    }
    void fetchPrice(windowKey, false)
  }, [fetchPrice, windowKey, initialData])

  const triggerRefresh = React.useCallback(async () => {
    if (phase === "work") return
    setPhase("work")
    setPullOffset(PRICE_PULL_THRESHOLD)
    setScrubIndex(null)
    try {
      await fetchPrice(windowKey, true)
    } finally {
      setPhase("idle")
      setPullOffset(0)
    }
  }, [fetchPrice, phase, windowKey])

  const handleSelectWindow = (next: MarketWindow) => {
    if (next === windowKey && !error) return
    setScrubIndex(null)
    setWindowKey(next)
    if (next === windowKey) {
      void fetchPrice(next, true)
    }
  }

  // Pull-to-refresh pointer handlers (vertical drag down on the card)
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (phase === "work") return
    if ((e.target as HTMLElement).closest("button, [data-plot-scrub]")) return
    grabRef.current = { x: e.clientX, y: e.clientY, active: false }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const g = grabRef.current
    if (!g) return
    const dy = e.clientY - g.y
    const dx = e.clientX - g.x
    if (!g.active) {
      if (dy < -PULL_DEADZONE) {
        grabRef.current = null
        return
      }
      if (Math.abs(dx) > PULL_DEADZONE && Math.abs(dx) > Math.abs(dy)) {
        grabRef.current = null
        return
      }
      if (dy < PULL_DEADZONE) return
      g.active = true
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Ignore if pointer capture is unsupported in synthetic tests
      }
      setScrubIndex(null)
    }
    setPhase("hold")
    setPullOffset(computePullOffset(dy))
  }

  const finishPull = () => {
    const g = grabRef.current
    if (!g) return
    grabRef.current = null
    if (!g.active) return
    if (isPullArmed(pullOffset)) {
      void triggerRefresh()
    } else {
      setPhase("idle")
      setPullOffset(0)
    }
  }

  const points = React.useMemo(() => data?.points ?? [], [data?.points])
  const curve = React.useMemo(
    () => (points.length >= 2 ? buildSparkline(points, 100, 40, 4) : null),
    [points]
  )

  // Compute displayed figures (either latest or scrubbed point along the curve)
  const lastIdx = Math.max(0, points.length - 1)
  const activeIdx = scrubIndex !== null && points.length >= 2 ? scrubIndex : lastIdx
  const loIdx = Math.floor(activeIdx)
  const hiIdx = Math.min(lastIdx, Math.ceil(activeIdx))
  const activePrice =
    points.length >= 2
      ? mix(points[loIdx], points[hiIdx], activeIdx - loIdx)
      : (data?.price ?? 0)
  const basePrice = points.length >= 2 ? points[0] : activePrice
  const activeChange = points.length >= 2 ? activePrice - basePrice : (data?.change ?? 0)
  const activeChangePct =
    points.length >= 2
      ? basePrice > 0
        ? (activeChange / basePrice) * 100
        : 0
      : (data?.changePercent ?? 0)
  const isUp = activeChange >= 0

  const { whole, cents } = formatPriceParts(activePrice)
  const signedChange = formatSignedChange(activeChange, activePrice)
  const pctLabel = formatChangePercent(activeChangePct)
  const spanLabel = windowSpanLabel(windowKey)

  const scrubPoint = curve && scrubIndex !== null ? curve.at(scrubIndex) : null
  const dotTopPx = scrubPoint
    ? Number((PLOT_PAD_Y + (scrubPoint.y / 40) * PLOT_HEIGHT - DOT_SIZE / 2).toFixed(1))
    : (curve?.endDotTopPx(PLOT_HEIGHT, PLOT_PAD_Y, DOT_SIZE) ?? 46)
  const dotLeftPct = scrubPoint ? scrubPoint.x : 100

  const onPlotPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!plotRef.current || points.length < 2) return
    const rect = plotRef.current.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1)
    setScrubIndex(ratio * lastIdx)
  }

  const pullProgress = clamp(pullOffset / PRICE_PULL_THRESHOLD, 0, 1)
  const armed = isPullArmed(pullOffset)
  const showIndicator = phase !== "idle" || pullOffset > 2

  return (
    <section
      aria-label={`${data?.name ?? resolvedName} price`}
      data-up={isUp ? "true" : "false"}
      data-symbol={resolvedSymbol}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishPull}
      onPointerCancel={finishPull}
      className={cn(
        "gh-price relative w-full max-w-[360px] overflow-hidden font-['Helvetica_Neue',Helvetica,Arial,sans-serif] text-[var(--ink,#F2F2F3)] select-none [--surface:var(--fill-strong)]",
        className
      )}
    >
      {/* Pull-to-refresh droplet indicator revealed above the card body */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1 flex h-11 items-center justify-center"
        style={{
          opacity: showIndicator ? 1 : 0,
          transition: "opacity 160ms ease",
        }}
      >
        <RefreshDots
          progress={pullProgress}
          spinning={phase === "work"}
          armed={armed}
          reduce={reduce}
        />
      </div>

      <motion.div
        animate={{ y: phase === "idle" ? 0 : pullOffset }}
        transition={
          phase === "hold" || reduce
            ? { duration: 0 }
            : { type: "spring", stiffness: 360, damping: 28 }
        }
      >
        {/* Header row: asset name + subtle click-to-refresh trigger */}
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[12px] text-[var(--ink-muted,#9A9AA0)]">
            {data?.name ?? resolvedName}{" "}
            <span className="text-[var(--ink-faint,#8F8F91)]">{resolvedSymbol}</span>
          </span>
          <button
            type="button"
            aria-label={`Refresh ${data?.name ?? resolvedName} price`}
            title="Pull down or click to refresh"
            disabled={loading || phase === "work"}
            onClick={() => void triggerRefresh()}
            className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] text-[var(--ink-muted,#9A9AA0)] transition-colors hover:bg-[var(--fill-strong,#272729)] hover:text-[var(--ink,#F2F2F3)] disabled:opacity-40"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className={cn(
                "size-3 fill-none stroke-current stroke-[1.5]",
                (loading || phase === "work") && !reduce && "animate-spin"
              )}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7" />
              <path d="M13.5 2.5v2.6h-2.6" />
            </svg>
            {phase === "work" ? "Refreshing" : "Refresh"}
          </button>
        </div>

        {/* Price figure */}
        {error && !data ? (
          <div className="py-6">
            <p className="m-0 text-[length:var(--message-text)] leading-[var(--message-leading)] text-[var(--ink,#F2F2F3)]">
              Price unavailable
            </p>
            <p className="mt-1 text-[12px] text-[var(--ink-muted,#9A9AA0)]">{error}</p>
          </div>
        ) : (
          <>
            <p className="gh-price-value m-0 text-[30px] leading-none font-medium tracking-[-0.03em] tabular-nums">
              {data ? (
                <>
                  {whole}
                  {cents && (
                    <span className="text-[20px] tracking-[-0.02em] text-[var(--ink-faint,#8F8F91)]">
                      {cents}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-[var(--ink-muted,#9A9AA0)]">Loading…</span>
              )}
            </p>

            {/* Signed change figure */}
            <p
              className="gh-price-move mt-[9px] mb-0 flex items-baseline gap-2 text-[12px] tabular-nums"
              style={{
                color: isUp ? "var(--up, #34D17A)" : "var(--down, #FF7A4D)",
              }}
            >
              {data ? (
                <>
                  {signedChange} · {pctLabel}
                  <span className="text-[var(--ink-faint,#8F8F91)]">
                    {scrubIndex !== null ? "scrubbed" : spanLabel}
                  </span>
                </>
              ) : (
                <span className="text-[var(--ink-faint,#8F8F91)]">{spanLabel}</span>
              )}
            </p>

            {/* Sparkline plot */}
            <div
              ref={plotRef}
              data-plot-scrub="true"
              onPointerMove={onPlotPointerMove}
              onPointerLeave={() => setScrubIndex(null)}
              className="gh-price-plot relative mt-[22px] cursor-crosshair py-[6px]"
              style={{
                color: isUp ? "var(--up-line, #1F9D55)" : "var(--down, #FF7A4D)",
              }}
            >
              {curve ? (
                <>
                  <svg
                    role="img"
                    aria-label={`${data?.name ?? resolvedName} price ${spanLabel}`}
                    viewBox="0 0 100 40"
                    preserveAspectRatio="none"
                    className="block h-[92px] w-full overflow-visible"
                  >
                    <motion.path
                      d={curve.d}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2.1}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                      initial={reduce ? false : { opacity: 0.4 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: reduce ? 0 : 0.3 }}
                    />
                  </svg>
                  <span
                    aria-hidden="true"
                    className="gh-price-dot pointer-events-none absolute size-[9px] rounded-full bg-[var(--surface,#1A1A1D)]"
                    style={{
                      top: `${dotTopPx}px`,
                      left:
                        scrubIndex !== null
                          ? `calc(${dotLeftPct}% - ${DOT_SIZE / 2}px)`
                          : undefined,
                      right: scrubIndex === null ? `-${DOT_SIZE / 2}px` : undefined,
                      boxShadow: "0 0 0 2px currentColor",
                    }}
                  />
                </>
              ) : (
                <div className="flex h-[92px] items-center">
                  <div className="h-[2px] w-full rounded-full bg-[var(--track,#2B2B2E)]" />
                </div>
              )}
            </div>
          </>
        )}

        {/* Time window tabs: 1H / 4H / 1D */}
        <div className="gh-tabs mt-4 flex gap-1" role="group" aria-label="Time window">
          {MARKET_WINDOWS.map((tab) => {
            const active = tab === windowKey
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectWindow(tab)}
                className={cn(
                  "h-8 flex-1 rounded-full text-[12px] font-medium transition-colors",
                  active
                    ? "bg-[var(--fill-strong,#272729)] text-[var(--ink,#F2F2F3)]"
                    : "text-[var(--ink-muted,#9A9AA0)] hover:text-[var(--ink,#F2F2F3)]"
                )}
              >
                {tab}
              </button>
            )
          })}
        </div>
      </motion.div>
    </section>
  )
}

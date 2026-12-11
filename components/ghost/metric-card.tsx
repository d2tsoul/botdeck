import { cn } from "@/lib/utils"

export type MetricTrend = "up" | "down" | "flat"

export type MetricItem = {
  label: string
  value: string
  delta?: string
  trend?: MetricTrend
}

export type MetricCardData = { title?: string; items: MetricItem[] }

export const METRIC_CARD_MAX_ITEMS = 4

export const METRIC_TREND_COLOR: Record<MetricTrend, string> = {
  up: "text-[#34D17A]",
  down: "text-[#FF7A4D]",
  flat: "text-[#9A9AA0]",
}

const GRID_COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-2 sm:grid-cols-3",
  4: "grid-cols-2 sm:grid-cols-4",
}

const scalar = (value: unknown) =>
  typeof value === "string"
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : ""

// Parses a ```metric-card JSON body; null when it can't make a usable card
export function parseMetricCard(raw: string): MetricCardData | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim())
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
  const { title, items } = parsed as { title?: unknown; items?: unknown }
  if (!Array.isArray(items)) return null

  const out: MetricItem[] = []
  for (const entry of items) {
    if (!entry || typeof entry !== "object") continue
    const item = entry as Record<string, unknown>
    const label = scalar(item.label)
    const value = scalar(item.value)
    if (!label || !value) continue
    const delta = scalar(item.delta)
    const trend =
      item.trend === "up" || item.trend === "down" || item.trend === "flat"
        ? item.trend
        : undefined
    out.push({ label, value, ...(delta && { delta }), ...(trend && { trend }) })
  }
  if (out.length === 0) return null

  const cleanTitle = scalar(title)
  return {
    ...(cleanTitle && { title: cleanTitle }),
    items: out.slice(0, METRIC_CARD_MAX_ITEMS),
  }
}

// A delta without an explicit trend takes its direction from its sign
export function metricTrendOf(item: MetricItem): MetricTrend {
  if (item.trend) return item.trend
  const sign = item.delta?.trim()[0]
  if (sign === "+") return "up"
  if (sign === "-" || sign === "−") return "down"
  return "flat"
}

export function MetricCard({ title, items }: MetricCardData) {
  const shown = items.slice(0, METRIC_CARD_MAX_ITEMS)
  return (
    <section
      data-ghost-card="metric"
      className="w-full max-w-[540px] rounded-[20px] bg-[#1A1A1D] px-4 py-3.5 text-[#F2F2F3]"
    >
      {title && <div className="mb-2.5 text-[12px] text-[#9A9AA0]">{title}</div>}
      <div className={cn("grid gap-x-4 gap-y-3", GRID_COLUMNS[shown.length])}>
        {shown.map((item, i) => (
          <div key={`${item.label}-${i}`} className="min-w-0">
            <div className="truncate text-[12px] text-[#9A9AA0]">{item.label}</div>
            <div className="truncate text-[22px] font-medium tracking-[-0.02em] text-[#F2F2F3] tabular-nums">
              {item.value}
            </div>
            {item.delta && (
              <div
                className={cn(
                  "text-[12px] tabular-nums",
                  METRIC_TREND_COLOR[metricTrendOf(item)]
                )}
              >
                {item.delta}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

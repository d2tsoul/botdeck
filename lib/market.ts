// Live crypto market feed (Binance public API with CoinGecko fallback) and
// sparkline geometry for Ghost's PriceCard.

export const MARKET_WINDOWS = ["1H", "4H", "1D"] as const
export type MarketWindow = (typeof MARKET_WINDOWS)[number]

export type MarketAsset = {
  symbol: string
  name: string
  binancePair: string
  coinGeckoId: string
}

export type MarketSnapshot = {
  symbol: string
  name: string
  price: number
  change: number
  changePercent: number
  isUp: boolean
  window: MarketWindow
  points: number[]
  updatedAt: string
  source?: "binance" | "coingecko"
}

export type SparklinePoint = { x: number; y: number }

export type SparklineSegment = {
  p1: SparklinePoint
  p2: SparklinePoint
  c1: SparklinePoint
  c2: SparklinePoint
}

export type SparklineCurve = {
  d: string
  area: string
  pts: SparklinePoint[]
  at: (u: number) => SparklinePoint
  endDotTopPx: (plotHeight?: number, plotPaddingY?: number, dotSize?: number) => number
}

export const MARKET_CACHE_TTL_MS = 30_000

const ASSETS: readonly MarketAsset[] = [
  { symbol: "BTC", name: "Bitcoin", binancePair: "BTCUSDT", coinGeckoId: "bitcoin" },
  { symbol: "ETH", name: "Ethereum", binancePair: "ETHUSDT", coinGeckoId: "ethereum" },
  { symbol: "SOL", name: "Solana", binancePair: "SOLUSDT", coinGeckoId: "solana" },
  { symbol: "DOGE", name: "Dogecoin", binancePair: "DOGEUSDT", coinGeckoId: "dogecoin" },
  { symbol: "XRP", name: "XRP", binancePair: "XRPUSDT", coinGeckoId: "ripple" },
  {
    symbol: "TON",
    name: "Toncoin",
    binancePair: "TONUSDT",
    coinGeckoId: "the-open-network",
  },
  { symbol: "BNB", name: "BNB", binancePair: "BNBUSDT", coinGeckoId: "binancecoin" },
  { symbol: "ADA", name: "Cardano", binancePair: "ADAUSDT", coinGeckoId: "cardano" },
  {
    symbol: "AVAX",
    name: "Avalanche",
    binancePair: "AVAXUSDT",
    coinGeckoId: "avalanche-2",
  },
  {
    symbol: "LINK",
    name: "Chainlink",
    binancePair: "LINKUSDT",
    coinGeckoId: "chainlink",
  },
  { symbol: "DOT", name: "Polkadot", binancePair: "DOTUSDT", coinGeckoId: "polkadot" },
  { symbol: "SUI", name: "Sui", binancePair: "SUIUSDT", coinGeckoId: "sui" },
  { symbol: "LTC", name: "Litecoin", binancePair: "LTCUSDT", coinGeckoId: "litecoin" },
  {
    symbol: "POL",
    name: "Polygon",
    binancePair: "POLUSDT",
    coinGeckoId: "matic-network",
  },
  {
    symbol: "SHIB",
    name: "Shiba Inu",
    binancePair: "SHIBUSDT",
    coinGeckoId: "shiba-inu",
  },
  { symbol: "ARB", name: "Arbitrum", binancePair: "ARBUSDT", coinGeckoId: "arbitrum" },
  { symbol: "OP", name: "Optimism", binancePair: "OPUSDT", coinGeckoId: "optimism" },
  { symbol: "UNI", name: "Uniswap", binancePair: "UNIUSDT", coinGeckoId: "uniswap" },
  { symbol: "ATOM", name: "Cosmos", binancePair: "ATOMUSDT", coinGeckoId: "cosmos" },
  { symbol: "NEAR", name: "NEAR", binancePair: "NEARUSDT", coinGeckoId: "near" },
]

const ALIAS_MAP = new Map<string, MarketAsset>()
for (const asset of ASSETS) {
  ALIAS_MAP.set(asset.symbol.toLowerCase(), asset)
  ALIAS_MAP.set(asset.name.toLowerCase(), asset)
  ALIAS_MAP.set(asset.binancePair.toLowerCase(), asset)
  ALIAS_MAP.set(asset.coinGeckoId.toLowerCase(), asset)
}
// Extra common aliases
ALIAS_MAP.set("xbt", ASSETS[0])
ALIAS_MAP.set("ether", ASSETS[1])
ALIAS_MAP.set("ripple", ASSETS[4])
ALIAS_MAP.set("matic", ASSETS[13])
ALIAS_MAP.set("polygon", ASSETS[13])
ALIAS_MAP.set("ton", ASSETS[5])

export function normalizeMarketSymbol(
  raw: string | null | undefined
): MarketAsset | null {
  if (!raw) return null
  const cleaned = raw
    .trim()
    .replace(/^\$/, "")
    .replace(/[-/](usdt|usd|usdc)$/i, "")
    .trim()
    .toLowerCase()
  if (!cleaned) return null
  return ALIAS_MAP.get(cleaned) ?? null
}

export function normalizeMarketWindow(
  raw: string | null | undefined
): MarketWindow | null {
  if (!raw) return "1D"
  const upper = raw.trim().toUpperCase()
  if (upper === "1H" || upper === "4H" || upper === "1D") return upper
  return null
}

export function windowSpanLabel(window: MarketWindow): string {
  switch (window) {
    case "1H":
      return "past hour"
    case "4H":
      return "past 4 hours"
    case "1D":
      return "today"
  }
}

/* ─────────────────────────── formatting ─────────────────────────── */

function fractionDigitsFor(price: number): number {
  const abs = Math.abs(price)
  if (abs === 0) return 2
  if (abs < 0.01) return 6
  if (abs < 1) return 4
  return 2
}

export function formatMoneyNumber(
  value: number,
  digits = fractionDigitsFor(value)
): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

// Splits "$58,834.75" into { whole: "$58,834", cents: ".75" }
export function formatPriceParts(price: number): { whole: string; cents: string } {
  const formatted = formatMoneyNumber(price)
  const dot = formatted.lastIndexOf(".")
  if (dot < 0) return { whole: `$${formatted}`, cents: "" }
  return {
    whole: `$${formatted.slice(0, dot)}`,
    cents: formatted.slice(dot),
  }
}

// Always writes an explicit "+" or "−" (U+2212) sign so colour alone never carries direction.
export function formatSignedChange(change: number, referencePrice?: number): string {
  const sign = change < 0 ? "−" : "+"
  const digits = fractionDigitsFor(referencePrice ?? Math.abs(change))
  return `${sign}${formatMoneyNumber(Math.abs(change), digits)}`
}

export function formatChangePercent(changePercent: number): string {
  return `${Math.abs(changePercent).toFixed(1)}%`
}

/* ──────────────────────── sparkline math ────────────────────────── */

function catmullRomSegments(pts: SparklinePoint[]): SparklineSegment[] {
  return pts.slice(0, -1).map((p1, i) => {
    const p0 = pts[i - 1] ?? p1
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    // A sixth of the neighbour span is standard Catmull-Rom tension
    return {
      p1,
      p2,
      c1: { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 },
      c2: { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 },
    }
  })
}

export function traceSparkline(pts: SparklinePoint[]): string {
  if (pts.length === 0) return ""
  if (pts.length === 1) return `M${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`
  let d = `M${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`
  for (const g of catmullRomSegments(pts)) {
    d += ` C${g.c1.x.toFixed(2)} ${g.c1.y.toFixed(2)} ${g.c2.x.toFixed(2)} ${g.c2.y.toFixed(2)} ${g.p2.x.toFixed(2)} ${g.p2.y.toFixed(2)}`
  }
  return d
}

// Builds a smooth Catmull-Rom cubic Bezier sparkline in a 100×40 viewBox
// (with 4-unit vertical padding) plus exact point evaluation and end-dot top offset.
export function buildSparkline(
  values: readonly number[],
  width = 100,
  height = 40,
  pad = 4
): SparklineCurve {
  const safeValues =
    values.length >= 2 ? values : values.length === 1 ? [values[0], values[0]] : [0, 0]

  const lo = Math.min(...safeValues)
  const hi = Math.max(...safeValues)
  const span = hi - lo

  const pts: SparklinePoint[] = safeValues.map((v, i) => ({
    x: (i / (safeValues.length - 1)) * width,
    y: span === 0 ? height / 2 : height - pad - ((v - lo) / span) * (height - pad * 2),
  }))

  const segs = catmullRomSegments(pts)
  const d = traceSparkline(pts)
  const area = `${d} L${width} ${height} L0 ${height} Z`

  const at = (u: number): SparklinePoint => {
    const i = Math.min(segs.length - 1, Math.max(0, Math.floor(u)))
    const g = segs[i]
    const t = Math.min(1, Math.max(0, u - i))
    const m = 1 - t
    return {
      x:
        m ** 3 * g.p1.x +
        3 * m * m * t * g.c1.x +
        3 * m * t * t * g.c2.x +
        t ** 3 * g.p2.x,
      y:
        m ** 3 * g.p1.y +
        3 * m * m * t * g.c1.y +
        3 * m * t * t * g.c2.y +
        t ** 3 * g.p2.y,
    }
  }

  const endDotTopPx = (plotHeight = 92, plotPaddingY = 6, dotSize = 9): number => {
    const lastY = pts[pts.length - 1]?.y ?? height / 2
    return Number((plotPaddingY + (lastY / height) * plotHeight - dotSize / 2).toFixed(1))
  }

  return { d, area, pts, at, endDotTopPx }
}

/* ───────────────────────── live fetching ────────────────────────── */

type CacheEntry = {
  snapshot: MarketSnapshot
  expiresAt: number
}

const marketCache = new Map<string, CacheEntry>()

export function clearMarketCache(): void {
  marketCache.clear()
}

const BINANCE_KLINES_PARAMS: Record<MarketWindow, { interval: string; limit: number }> = {
  "1H": { interval: "3m", limit: 21 },
  "4H": { interval: "15m", limit: 17 },
  "1D": { interval: "30m", limit: 48 },
}

const WINDOW_MS: Record<MarketWindow, number> = {
  "1H": 60 * 60 * 1000,
  "4H": 4 * 60 * 60 * 1000,
  "1D": 24 * 60 * 60 * 1000,
}

function downsample(points: number[], maxPoints = 48): number[] {
  if (points.length <= maxPoints) return points
  const out: number[] = []
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round((i / (maxPoints - 1)) * (points.length - 1))
    out.push(points[idx])
  }
  return out
}

function buildSnapshot(
  asset: MarketAsset,
  window: MarketWindow,
  rawPoints: number[],
  source: "binance" | "coingecko",
  now: Date
): MarketSnapshot {
  const points = downsample(
    rawPoints.filter((n) => Number.isFinite(n) && n > 0),
    48
  )
  if (points.length < 2) {
    throw new Error(`Insufficient price points for ${asset.symbol}`)
  }
  const first = points[0]
  const price = points[points.length - 1]
  const change = price - first
  const changePercent = first > 0 ? (change / first) * 100 : 0
  return {
    symbol: asset.symbol,
    name: asset.name,
    price,
    change,
    changePercent,
    isUp: change >= 0,
    window,
    points,
    updatedAt: now.toISOString(),
    source,
  }
}

async function fetchFromBinance(
  asset: MarketAsset,
  window: MarketWindow,
  fetchImpl: typeof fetch,
  now: Date
): Promise<MarketSnapshot> {
  const { interval, limit } = BINANCE_KLINES_PARAMS[window]
  const klinesUrl = `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(asset.binancePair)}&interval=${interval}&limit=${limit}`
  const tickerUrl = `https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(asset.binancePair)}`

  const [klinesRes, tickerRes] = await Promise.all([
    fetchImpl(klinesUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(7_000),
    }),
    fetchImpl(tickerUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(7_000),
    }).catch(() => null),
  ])

  if (!klinesRes.ok) {
    throw new Error(`Binance klines failed with ${klinesRes.status}`)
  }

  const klines = (await klinesRes.json()) as unknown[]
  if (!Array.isArray(klines) || klines.length < 2) {
    throw new Error("Binance returned invalid klines")
  }

  // Each Binance kline is [openTime, open, high, low, close, ...]
  const points = klines
    .map((row) => (Array.isArray(row) ? Number(row[4]) : Number.NaN))
    .filter((n) => Number.isFinite(n) && n > 0)

  if (tickerRes && tickerRes.ok) {
    const ticker = (await tickerRes.json().catch(() => null)) as {
      lastPrice?: string
    } | null
    const lastPrice = Number(ticker?.lastPrice)
    if (Number.isFinite(lastPrice) && lastPrice > 0 && points.length > 0) {
      points[points.length - 1] = lastPrice
    }
  }

  return buildSnapshot(asset, window, points, "binance", now)
}

async function fetchFromCoinGecko(
  asset: MarketAsset,
  window: MarketWindow,
  fetchImpl: typeof fetch,
  now: Date
): Promise<MarketSnapshot> {
  const url = `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(asset.coinGeckoId)}/market_chart?vs_currency=usd&days=1`
  const res = await fetchImpl(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  })
  if (!res.ok) {
    throw new Error(`CoinGecko market_chart failed with ${res.status}`)
  }
  const data = (await res.json()) as { prices?: [number, number][] }
  const rows = Array.isArray(data?.prices) ? data.prices : []
  if (rows.length < 2) {
    throw new Error("CoinGecko returned insufficient price points")
  }

  const latestTs = rows[rows.length - 1][0]
  const cutoff = latestTs - WINDOW_MS[window]
  const filtered = rows.filter(([ts]) => ts >= cutoff).map(([, price]) => Number(price))
  const points = filtered.length >= 2 ? filtered : rows.map(([, price]) => Number(price))

  return buildSnapshot(asset, window, points, "coingecko", now)
}

export class MarketFetchError extends Error {
  constructor(
    message: string,
    public readonly status = 502
  ) {
    super(message)
    this.name = "MarketFetchError"
  }
}

export async function fetchMarketSnapshot(
  rawSymbol: string,
  rawWindow: MarketWindow = "1D",
  options: {
    bypassCache?: boolean
    fetchImpl?: typeof fetch
    now?: () => Date
  } = {}
): Promise<MarketSnapshot> {
  const asset = normalizeMarketSymbol(rawSymbol)
  if (!asset) {
    throw new MarketFetchError(`Unsupported market symbol: ${rawSymbol}`, 400)
  }

  const nowDate = (options.now ?? (() => new Date()))()
  const nowMs = nowDate.getTime()
  const cacheKey = `${asset.symbol}:${rawWindow}`

  if (!options.bypassCache) {
    const cached = marketCache.get(cacheKey)
    if (cached && cached.expiresAt > nowMs) {
      return cached.snapshot
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch

  try {
    const snapshot = await fetchFromBinance(asset, rawWindow, fetchImpl, nowDate)
    marketCache.set(cacheKey, {
      snapshot,
      expiresAt: nowMs + MARKET_CACHE_TTL_MS,
    })
    return snapshot
  } catch {
    // Primary Binance endpoint failed; fall back to CoinGecko
  }

  try {
    const snapshot = await fetchFromCoinGecko(asset, rawWindow, fetchImpl, nowDate)
    marketCache.set(cacheKey, {
      snapshot,
      expiresAt: nowMs + MARKET_CACHE_TTL_MS,
    })
    return snapshot
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Network error"
    throw new MarketFetchError(
      `Market feed unavailable for ${asset.symbol}: ${detail}`,
      502
    )
  }
}

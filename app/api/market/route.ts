import {
  fetchMarketSnapshot,
  MarketFetchError,
  normalizeMarketSymbol,
  normalizeMarketWindow,
} from "@/lib/market"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const rawSymbol = searchParams.get("symbol")
  const rawWindow = searchParams.get("window")
  const refresh =
    searchParams.get("refresh") === "1" || searchParams.get("refresh") === "true"

  const asset = normalizeMarketSymbol(rawSymbol)
  if (!asset) {
    return Response.json(
      { error: "Unsupported or missing market symbol." },
      { status: 400 }
    )
  }

  const window = normalizeMarketWindow(rawWindow)
  if (!window) {
    return Response.json(
      { error: "Invalid time window. Use 1H, 4H, or 1D." },
      { status: 400 }
    )
  }

  try {
    const snapshot = await fetchMarketSnapshot(asset.symbol, window, {
      bypassCache: refresh,
    })
    return Response.json(snapshot, {
      headers: {
        "Cache-Control": "no-store",
      },
    })
  } catch (error) {
    if (error instanceof MarketFetchError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    return Response.json(
      { error: "Market data is temporarily unavailable." },
      { status: 502 }
    )
  }
}

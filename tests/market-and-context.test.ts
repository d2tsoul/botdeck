import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { asc, eq, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  DATA_DIR: ":memory:",
  DB_PATH: ":memory:",
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
}))

import {
  buildSparkline,
  clearMarketCache,
  fetchMarketSnapshot,
  formatChangePercent,
  formatPriceParts,
  formatSignedChange,
  normalizeMarketSymbol,
  normalizeMarketWindow,
  type MarketSnapshot,
} from "@/lib/market"
import { GET as marketGet } from "@/app/api/market/route"
import {
  GET as contextGet,
  POST as contextPost,
} from "@/app/api/threads/[threadId]/context/route"
import {
  CONTEXT_KINDS,
  ContextMeterCard,
  formatContextTokens,
} from "@/components/ghost/context-meter"
import {
  computePullOffset,
  isPullArmed,
  PRICE_PULL_THRESHOLD,
  PriceCard,
} from "@/components/ghost/price-card"
import { splitTextWithPriceCards } from "@/components/thread/transcript"
import { resolveActiveThreadId } from "@/components/workspace/sidebar"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")
const html = (element: React.ReactElement) => renderToStaticMarkup(element)

beforeEach(() => {
  current.conn = openTestDb()
  clearMarketCache()
})

afterEach(() => {
  current.conn?.sqlite.close()
  vi.restoreAllMocks()
})

/* ────────────────────── Symbol normalization ────────────────────── */

describe("Market symbol & window normalization", () => {
  it("normalizes common tickers, names, pairs, and $ prefixes", () => {
    expect(normalizeMarketSymbol("BTC")?.symbol).toBe("BTC")
    expect(normalizeMarketSymbol("bitcoin")?.binancePair).toBe("BTCUSDT")
    expect(normalizeMarketSymbol("$eth")?.symbol).toBe("ETH")
    expect(normalizeMarketSymbol("Ethereum")?.coinGeckoId).toBe("ethereum")
    expect(normalizeMarketSymbol("sol/usd")?.symbol).toBe("SOL")
    expect(normalizeMarketSymbol("SOL-USDT")?.name).toBe("Solana")
    expect(normalizeMarketSymbol("doge")?.symbol).toBe("DOGE")
    expect(normalizeMarketSymbol("XRP")?.coinGeckoId).toBe("ripple")
    expect(normalizeMarketSymbol("TON")?.coinGeckoId).toBe("the-open-network")
  })

  it("returns null for empty or unsupported symbols", () => {
    expect(normalizeMarketSymbol("")).toBeNull()
    expect(normalizeMarketSymbol("   ")).toBeNull()
    expect(normalizeMarketSymbol(null)).toBeNull()
    expect(normalizeMarketSymbol("NOTACOIN")).toBeNull()
  })

  it("validates 1H, 4H, 1D windows and defaults missing window to 1D", () => {
    expect(normalizeMarketWindow(null)).toBe("1D")
    expect(normalizeMarketWindow("1h")).toBe("1H")
    expect(normalizeMarketWindow("4H")).toBe("4H")
    expect(normalizeMarketWindow("1d")).toBe("1D")
    expect(normalizeMarketWindow("1Y")).toBeNull()
  })
})

/* ─────────────── Live market feed & /api/market route ───────────── */

describe("Live market feed (Binance primary, CoinGecko fallback, 30s cache)", () => {
  it("fetches from Binance, normalizes payload, and serves 30s cache hits", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes("/api/v3/klines")) {
        return new Response(
          JSON.stringify([
            [1, "57600", "57700", "57500", "57630.15"],
            [2, "57630", "58300", "57600", "58200.00"],
            [3, "58200", "58900", "58150", "58800.00"],
          ]),
          { status: 200 }
        )
      }
      if (url.includes("/api/v3/ticker/24hr")) {
        return new Response(JSON.stringify({ lastPrice: "58834.75" }), { status: 200 })
      }
      return new Response("not found", { status: 404 })
    })

    let nowMs = 1_700_000_000_000
    const first = await fetchMarketSnapshot("bitcoin", "1D", {
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => new Date(nowMs),
    })

    expect(first.symbol).toBe("BTC")
    expect(first.name).toBe("Bitcoin")
    expect(first.price).toBe(58834.75)
    expect(first.change).toBeCloseTo(1204.6, 2)
    expect(first.isUp).toBe(true)
    expect(first.window).toBe("1D")
    expect(first.points).toEqual([57630.15, 58200, 58834.75])
    expect(first.source).toBe("binance")
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // Within 30s cache window: no additional network calls
    nowMs += 15_000
    const cached = await fetchMarketSnapshot("BTC", "1D", {
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => new Date(nowMs),
    })
    expect(cached).toEqual(first)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // Bypass cache triggers a fresh fetch
    await fetchMarketSnapshot("BTC", "1D", {
      bypassCache: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => new Date(nowMs),
    })
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it("falls back to CoinGecko when Binance fails", async () => {
    const baseTs = 1_700_000_000_000
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes("api.binance.com")) {
        return new Response("blocked", { status: 451 })
      }
      if (url.includes("api.coingecko.com")) {
        return new Response(
          JSON.stringify({
            prices: [
              [baseTs - 3_600_000, 3200],
              [baseTs - 1_800_000, 3150],
              [baseTs, 3100],
            ],
          }),
          { status: 200 }
        )
      }
      return new Response("err", { status: 500 })
    })

    const snap = await fetchMarketSnapshot("ETH", "1H", {
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(snap.symbol).toBe("ETH")
    expect(snap.source).toBe("coingecko")
    expect(snap.price).toBe(3100)
    expect(snap.change).toBe(-100)
    expect(snap.isUp).toBe(false)
  })

  it("returns 400 for invalid symbol or window on GET /api/market", async () => {
    const badSymbol = await marketGet(
      new Request("http://127.0.0.1/api/market?symbol=FAKE")
    )
    expect(badSymbol.status).toBe(400)

    const badWindow = await marketGet(
      new Request("http://127.0.0.1/api/market?symbol=BTC&window=5Y")
    )
    expect(badWindow.status).toBe(400)
  })

  it("returns 502 gracefully when upstream feeds fail", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"))
    const res = await marketGet(
      new Request("http://127.0.0.1/api/market?symbol=SOL&window=4H")
    )
    expect(res.status).toBe(502)
    const body = (await res.json()) as { error: string }
    expect(body.error).toMatch(/unavailable/i)
  })
})

/* ──────────── Sparkline geometry, formatting & PriceCard ────────── */

describe("Sparkline path, end-dot math & signed formatting", () => {
  it("generates a smooth Catmull-Rom cubic Bezier path and exact end-dot position", () => {
    const curve = buildSparkline([100, 120, 110, 140], 100, 40, 4)
    expect(curve.d).toMatch(/^M0\.00 36\.00 C/)
    expect(curve.d).toContain("100.00 4.00")
    expect(curve.pts).toHaveLength(4)
    expect(curve.pts[0]).toEqual({ x: 0, y: 36 })
    expect(curve.pts[3]).toEqual({ x: 100, y: 4 })

    // Endpoint evaluation matches last point
    const end = curve.at(3)
    expect(end.x).toBeCloseTo(100, 4)
    expect(end.y).toBeCloseTo(4, 4)

    // Dot top offset: plotPaddingY (6) + (4 / 40) * plotHeight (92) - dotSize/2 (4.5) = 10.7px
    expect(curve.endDotTopPx(92, 6, 9)).toBe(10.7)
  })

  it("handles flat and single-point series without NaN", () => {
    const flat = buildSparkline([50, 50, 50], 100, 40, 4)
    expect(flat.d).not.toContain("NaN")
    expect(flat.pts[2].y).toBe(20)
    expect(flat.endDotTopPx(92, 6, 9)).toBe(47.5)

    const single = buildSparkline([42], 100, 40, 4)
    expect(single.d).not.toContain("NaN")
  })

  it("always formats explicit + or U+2212 − signs and split cents", () => {
    expect(formatSignedChange(1204.6, 58834.75)).toBe("+1,204.60")
    expect(formatSignedChange(-1204.6, 57630.15)).toBe("−1,204.60")
    expect(formatSignedChange(0, 100)).toBe("+0.00")
    expect(formatPriceParts(58834.75)).toEqual({ whole: "$58,834", cents: ".75" })
    expect(formatChangePercent(-2.14)).toBe("2.1%")
  })

  it("computes rubber-band pull offset and arming threshold", () => {
    expect(computePullOffset(0)).toBe(0)
    expect(computePullOffset(120)).toBeGreaterThan(PRICE_PULL_THRESHOLD)
    expect(isPullArmed(PRICE_PULL_THRESHOLD)).toBe(true)
    expect(isPullArmed(PRICE_PULL_THRESHOLD - 1)).toBe(false)
  })

  it("renders PriceCard with Ghost tokens, 360px cap, 1H/4H/1D tabs, and signed move", () => {
    const sample: MarketSnapshot = {
      symbol: "BTC",
      name: "Bitcoin",
      price: 58834.75,
      change: 1204.6,
      changePercent: 2.09,
      isUp: true,
      window: "1D",
      points: [57630.15, 58100, 58500, 58834.75],
      updatedAt: "2026-12-11T12:00:00.000Z",
    }
    const upOut = html(
      React.createElement(PriceCard, { symbol: "BTC", initialData: sample })
    )
    expect(upOut).toContain('data-up="true"')
    expect(upOut).toContain("max-w-[360px]")
    expect(upOut).toContain("$58,834")
    expect(upOut).toContain(".75")
    expect(upOut).toContain("+1,204.60")
    expect(upOut).toContain("2.1%")
    expect(upOut).toContain("1H")
    expect(upOut).toContain("4H")
    expect(upOut).toContain("1D")
    expect(upOut).toContain("gh-price-dot")

    const downOut = html(
      React.createElement(PriceCard, {
        symbol: "BTC",
        initialData: {
          ...sample,
          price: 57630.15,
          change: -1204.6,
          changePercent: -2.05,
          isUp: false,
          points: [58834.75, 58200, 57630.15],
        },
      })
    )
    expect(downOut).toContain('data-up="false"')
    expect(downOut).toContain("−1,204.60")
  })
})

/* ──────────────── Transcript inline PriceCard markers ───────────── */

describe("Transcript PriceCard detection", () => {
  it("extracts fenced ```price-card JSON blocks alongside markdown", () => {
    const text = [
      "Bitcoin is at $58,834.75, up 2.1% today.",
      "",
      "```price-card",
      '{"symbol":"BTC","window":"4H"}',
      "```",
      "",
      "Pull down on the card to refresh.",
    ].join("\n")

    const segs = splitTextWithPriceCards(text)
    expect(segs).toHaveLength(3)
    expect(segs[0]).toEqual({
      kind: "markdown",
      text: "Bitcoin is at $58,834.75, up 2.1% today.",
    })
    expect(segs[1]).toMatchObject({ kind: "price-card", symbol: "BTC", window: "4H" })
    expect(segs[2]).toEqual({
      kind: "markdown",
      text: "Pull down on the card to refresh.",
    })
  })

  it("extracts inline [price-card:ETH:1H] tags and live price replies", () => {
    const tagged = splitTextWithPriceCards("Here is Ether: [price-card:ETH:1H]")
    expect(tagged[1]).toMatchObject({ kind: "price-card", symbol: "ETH", window: "1H" })

    const liveReply = splitTextWithPriceCards(
      "Solana is currently trading at $184.20, up 4.3% today."
    )
    expect(liveReply).toHaveLength(2)
    expect(liveReply[1]).toEqual({ kind: "price-card", symbol: "SOL" })

    const plain = splitTextWithPriceCards("We talked about BTC architecture last week.")
    expect(plain).toHaveLength(1)
    expect(plain[0].kind).toBe("markdown")
  })
})

/* ────────────── Context Meter API & Compact reduction ───────────── */

describe("Thread Context API & Compact summarization", () => {
  function seedThreadWithMessages(count: number, model = "openai/gpt-6-luna") {
    const { db } = current.conn!
    const [agent] = db
      .insert(schema.agents)
      .values({
        name: "Mira",
        role: "Personal assistant",
        instructions: "Always keep answers crisp and cite live figures.",
        model,
      })
      .returning()
      .all()

    const [thread] = db
      .insert(schema.threads)
      .values({ agentId: agent.id, title: "Market research" })
      .returning()
      .all()

    // 2-level Ghost memories: bot + shared
    db.insert(schema.memories)
      .values([
        {
          agentId: agent.id,
          scope: "bot",
          content: "User tracks BTC, ETH, and SOL daily.",
        },
        {
          agentId: null,
          scope: "shared",
          content: "Workspace timezone is Europe/Stockholm.",
        },
      ])
      .run()

    const baseTime = 1_700_000_000_000
    for (let i = 0; i < count; i++) {
      const isUser = i % 2 === 0
      const longBody = `Turn ${i + 1}: ` + "detailed context analysis ".repeat(40)
      const parts: unknown[] = [{ type: "text", text: longBody }]
      if (i === 1) {
        parts.push({
          type: "file",
          mediaType: "image/png",
          filename: "chart.png",
          url: "/api/media/generated/chart.png",
        })
      }
      if (i === 2) {
        parts.push({
          type: "tool-web_search",
          toolCallId: "tc_1",
          state: "output-available",
          input: { query: "bitcoin price today" },
          output: { snippet: "Bitcoin is trading near $58,834 with strong volume." },
        })
      }

      db.insert(schema.messages)
        .values({
          id: `msg_${String(i + 1).padStart(2, "0")}`,
          threadId: thread.id,
          role: isUser ? "user" : "assistant",
          parts,
          metadata: isUser ? undefined : { agentId: agent.id },
          createdAt: new Date(baseTime + i * 10_000),
        })
        .run()
    }

    return { agent, thread }
  }

  it("computes all 5 context token categories via GET /api/threads/[threadId]/context", async () => {
    const { thread } = seedThreadWithMessages(8)

    const res = await contextGet(
      new Request(`http://127.0.0.1/api/threads/${thread.id}/context`),
      { params: Promise.resolve({ threadId: thread.id }) }
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      limit: number
      total: number
      breakdown: {
        chat: number
        files: number
        tools: number
        system: number
        memory: number
      }
      messageCount: number
      canCompact: boolean
      source: string
      estimatedBreakdown?: boolean
    }

    // An AI SDK thread: no reported context, so all of it is estimated
    expect(body.source).toBe("estimated")
    expect(body).not.toHaveProperty("estimatedBreakdown")
    expect(body.limit).toBe(200_000)
    expect(body.messageCount).toBe(8)
    expect(body.canCompact).toBe(true)
    expect(body.breakdown.chat).toBeGreaterThan(0)
    expect(body.breakdown.files).toBeGreaterThan(0)
    expect(body.breakdown.tools).toBeGreaterThan(0)
    expect(body.breakdown.system).toBeGreaterThan(0)
    expect(body.breakdown.memory).toBeGreaterThan(0)
    expect(body.total).toBe(
      body.breakdown.chat +
        body.breakdown.files +
        body.breakdown.tools +
        body.breakdown.system +
        body.breakdown.memory
    )
  })

  it("compacts older messages while preserving the most recent 4 and writes no checkpoint memory note", async () => {
    const { agent, thread } = seedThreadWithMessages(8)
    const { db } = current.conn!

    const beforeRes = await contextGet(
      new Request(`http://127.0.0.1/api/threads/${thread.id}/context`),
      { params: Promise.resolve({ threadId: thread.id }) }
    )
    const before = (await beforeRes.json()) as {
      total: number
      breakdown: { chat: number }
    }

    const postRes = await contextPost(
      new Request(`http://127.0.0.1/api/threads/${thread.id}/context`, {
        method: "POST",
      }),
      { params: Promise.resolve({ threadId: thread.id }) }
    )
    expect(postRes.status).toBe(200)
    const after = (await postRes.json()) as {
      compacted: boolean
      removedCount: number
      keptCount: number
      summaryId: string | null
      total: number
      breakdown: { chat: number }
    }

    expect(after.compacted).toBe(true)
    expect(after.removedCount).toBe(4)
    expect(after.keptCount).toBe(4)
    expect(after.summaryId).toBeTruthy()
    expect(after.total).toBeLessThan(before.total)
    expect(after.breakdown.chat).toBeLessThan(before.breakdown.chat)

    // Most recent 4 messages remain intact after 1 summary checkpoint
    const remaining = db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.threadId, thread.id))
      .orderBy(asc(schema.messages.createdAt), asc(sql`rowid`))
      .all()

    // No row is deleted: the older 4 stay on screen, marked as folded into the
    // summary, which sits between them and the 4 kept messages
    expect(remaining).toHaveLength(9)
    expect(remaining.map((m) => m.id)).toEqual([
      "msg_01",
      "msg_02",
      "msg_03",
      "msg_04",
      after.summaryId,
      "msg_05",
      "msg_06",
      "msg_07",
      "msg_08",
    ])
    for (const row of remaining.slice(0, 4)) {
      expect(row.metadata).toMatchObject({ compactedInto: after.summaryId })
    }
    for (const row of remaining.slice(5)) {
      expect(row.metadata?.compactedInto).toBeUndefined()
    }

    // Compacting must not write any checkpoint memory note
    const botMemories = db
      .select()
      .from(schema.memories)
      .where(eq(schema.memories.agentId, agent.id))
      .all()
    expect(botMemories).toHaveLength(1)
    expect(botMemories.some((m) => /compacted thread checkpoint/i.test(m.content))).toBe(
      false
    )
  })

  it("does not compact when a thread has 4 or fewer messages and returns 404 for unknown thread", async () => {
    const { thread } = seedThreadWithMessages(3)
    const res = await contextPost(
      new Request(`http://127.0.0.1/api/threads/${thread.id}/context`, {
        method: "POST",
      }),
      { params: Promise.resolve({ threadId: thread.id }) }
    )
    const body = (await res.json()) as { compacted: boolean; removedCount: number }
    expect(body.compacted).toBe(false)
    expect(body.removedCount).toBe(0)

    const missing = await contextGet(
      new Request("http://127.0.0.1/api/threads/nonexistent/context"),
      { params: Promise.resolve({ threadId: "nonexistent" }) }
    )
    expect(missing.status).toBe(404)
  })
})

/* ────────────── ContextMeter & Sidebar NowPlaying wiring ────────── */

describe("ContextMeter zero-blue palette & Sidebar wiring", () => {
  it("uses Ghost coral for chat and contains zero blue tokens", () => {
    const src = read("components/ghost/context-meter.tsx")
    expect(CONTEXT_KINDS.find((k) => k.id === "chat")).toMatchObject({
      token: "--ctx-chat",
      hex: "#FF6B6B",
    })
    expect(src).not.toMatch(/#3d7bff|#2231dd|text-blue|bg-blue|border-blue/i)
  })

  it("renders a 296px ContextMeterCard with 5 segments, 5 chips, and Compact button", () => {
    expect(formatContextTokens(175_600)).toBe("175.6K")
    expect(formatContextTokens(420)).toBe("420")

    const out = html(
      React.createElement(ContextMeterCard, {
        data: {
          threadId: "thr_1",
          limit: 200_000,
          total: 175_600,
          breakdown: {
            chat: 108_600,
            files: 46_100,
            tools: 12_800,
            system: 4_200,
            memory: 3_900,
          },
        },
        onCompact: () => {},
      })
    )
    expect(out).toContain("w-[296px]")
    expect(out).toContain("gh-meter-pop")
    expect(out).toContain("Compact")
    expect(out).toContain("175.6K")
    expect(out).toContain("of 200K")
    for (const kind of ["chat", "files", "tools", "system", "memory"]) {
      expect(out).toContain(`data-kind="${kind}"`)
    }
    expect(out).toContain("--ctx-chat")
    expect(out).not.toContain("Breakdown is estimated")
  })

  it("labels an estimated breakdown and shows the reported window", () => {
    const out = html(
      React.createElement(ContextMeterCard, {
        data: {
          threadId: "thr_1",
          limit: 1_000_000,
          total: 32_506,
          breakdown: { chat: 30_000, files: 0, tools: 1_506, system: 800, memory: 200 },
          estimatedBreakdown: true,
        },
        onCompact: () => {},
      })
    )
    expect(out).toContain("32.5K")
    expect(out).toContain("of 1000K")
    expect(out).toContain("Breakdown is estimated")
  })

  it("disables Compact with the Gemini tooltip when compaction is unavailable", () => {
    const out = html(
      React.createElement(ContextMeterCard, {
        data: {
          threadId: "thr_agy",
          limit: 200_000,
          total: 12_000,
          breakdown: { chat: 10_000, files: 0, tools: 1_000, system: 800, memory: 200 },
          canCompact: false,
          compactUnavailableReason: "Gemini bots can't compact yet",
        },
        onCompact: () => {},
      })
    )
    expect(out).toMatch(
      /<button[^>]*disabled=""[^>]*title="Gemini bots can&#x27;t compact yet"/
    )
  })

  it("mounts NowPlaying and ContextMeter in sidebar and resolves active thread IDs", () => {
    const sidebar = read("components/workspace/sidebar.tsx")
    expect(sidebar).toContain("<NowPlaying")
    expect(sidebar).toContain("<ContextMeter")
    expect(sidebar).toContain('data-slot="sidebar-now-playing"')

    const nav = {
      agents: [{ id: "a1", latestThreadId: "t_latest" }],
      squads: [{ id: "s1", latestThreadId: "t_squad" }],
      threads: [{ id: "t_recent" }],
    } as never

    expect(resolveActiveThreadId("/a/a1/t_open", nav)).toBe("t_open")
    expect(resolveActiveThreadId("/s/s1/t_s_open", nav)).toBe("t_s_open")
    expect(resolveActiveThreadId("/a/a1", nav)).toBe("t_latest")
    expect(resolveActiveThreadId("/s/s1", nav)).toBe("t_squad")
    expect(resolveActiveThreadId("/", nav)).toBeNull()
    expect(resolveActiveThreadId("/settings", nav)).toBeNull()
    expect(resolveActiveThreadId("/usage", nav)).toBeNull()
    expect(resolveActiveThreadId("/routines", nav)).toBeNull()
    expect(resolveActiveThreadId("/templates", nav)).toBeNull()
  })
})

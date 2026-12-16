import fs from "node:fs"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  clearClientCache,
  configureClientCache,
  DEFAULT_STALE_TIME_MS,
  getCacheEntry,
  getCached,
  invalidateCache,
  isStale,
  prefetchCache,
  revalidateCache,
  setCached,
  stabilize,
} from "@/lib/client-cache"

const read = (file: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8")

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  clearClientCache()
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-11T00:00:00Z"))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("stale-while-revalidate", () => {
  it("returns cached data instantly and fresh entries skip the network", async () => {
    setCached("/api/spotify/state", { connected: true })
    expect(getCached("/api/spotify/state")).toEqual({ connected: true })

    const fetcher = vi.fn(async () => ({ connected: false }))
    await expect(prefetchCache("/api/spotify/state", fetcher)).resolves.toEqual({
      connected: true,
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("serves stale data immediately while revalidating in the background", async () => {
    setCached("k", "old")
    vi.advanceTimersByTime(DEFAULT_STALE_TIME_MS)
    expect(isStale("k")).toBe(true)

    const pending = deferred<string>()
    const request = revalidateCache("k", () => pending.promise)
    // Stale value stays readable during the background fetch
    expect(getCached("k")).toBe("old")
    expect(getCacheEntry("k")?.validating).toBe(true)

    pending.resolve("new")
    await request
    expect(getCached("k")).toBe("new")
    expect(getCacheEntry("k")?.validating).toBe(false)
    expect(isStale("k")).toBe(false)
  })

  it("keeps the last good data when a revalidation fails", async () => {
    setCached("k", "good")
    await expect(
      revalidateCache("k", () => Promise.reject(new Error("offline")))
    ).rejects.toThrow("offline")
    expect(getCached("k")).toBe("good")
    expect(getCacheEntry("k")?.error).toBeInstanceOf(Error)
  })

  it("treats unknown keys as stale and honours a custom stale time", () => {
    expect(isStale("missing")).toBe(true)
    setCached("k", 1)
    vi.advanceTimersByTime(3000)
    expect(isStale("k", 3000)).toBe(true)
    expect(isStale("k", 3001)).toBe(false)
  })
})

describe("in-flight deduplication", () => {
  it("shares one request between concurrent callers for the same key", async () => {
    const pending = deferred<number>()
    const fetcher = vi.fn(() => pending.promise)

    const a = revalidateCache("/api/threads/t1/context", fetcher)
    const b = revalidateCache("/api/threads/t1/context", fetcher)
    const c = prefetchCache("/api/threads/t1/context", fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)

    pending.resolve(42)
    await expect(Promise.all([a, b, c])).resolves.toEqual([42, 42, 42])
  })

  it("starts a new request once the previous one settles", async () => {
    const fetcher = vi.fn(async () => 1)
    await revalidateCache("k", fetcher)
    await revalidateCache("k", fetcher)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("does not resurrect a key invalidated while its request was in flight", async () => {
    const pending = deferred<string>()
    const request = revalidateCache("k", () => pending.promise)
    invalidateCache("k")
    pending.resolve("late")
    await request
    expect(getCacheEntry("k")).toBeUndefined()
  })
})

describe("invalidation", () => {
  it("drops an exact key or every key under a prefix", () => {
    setCached("/api/threads/t1/context", 1)
    setCached("/api/threads/t2/context", 2)
    setCached("/api/spotify/state", 3)

    invalidateCache("/api/threads/t1/context")
    expect(getCached("/api/threads/t1/context")).toBeUndefined()
    expect(getCached("/api/threads/t2/context")).toBe(2)

    invalidateCache("/api/threads/")
    expect(getCached("/api/threads/t2/context")).toBeUndefined()
    expect(getCached("/api/spotify/state")).toBe(3)
  })

  it("clearClientCache empties everything", () => {
    setCached("a", 1)
    setCached("b", 2)
    clearClientCache()
    expect(getCached("a")).toBeUndefined()
    expect(getCached("b")).toBeUndefined()
  })
})

describe("LRU cap", () => {
  it("evicts the least recently used entry beyond maxEntries", () => {
    configureClientCache({ maxEntries: 3 })
    setCached("a", 1)
    setCached("b", 2)
    setCached("c", 3)
    // Reading "a" makes "b" the oldest
    expect(getCached("a")).toBe(1)
    setCached("d", 4)

    expect(getCached("b")).toBeUndefined()
    expect(getCached("a")).toBe(1)
    expect(getCached("c")).toBe(3)
    expect(getCached("d")).toBe(4)
  })

  it("defaults to a 200-entry cap", () => {
    for (let i = 0; i < 205; i++) setCached(`k${i}`, i)
    expect(getCached("k4")).toBeUndefined()
    expect(getCached("k5")).toBe(5)
    expect(getCached("k204")).toBe(204)
  })
})

describe("structural stabilization for WorkspaceProvider", () => {
  const nav = () => ({
    agents: [
      { id: "a1", name: "Ada", busy: false, workingCount: 0 },
      { id: "a2", name: "Bo", busy: false, workingCount: 0 },
    ],
    squads: [],
    threads: [{ id: "t1", title: "Hello" }],
  })

  it("keeps the previous reference when a fresh payload is structurally equal", () => {
    const prev = nav()
    expect(stabilize(prev, nav())).toBe(prev)
    expect(stabilize({ ready: true }, { ready: true })).toEqual({ ready: true })
    const status = { ready: true }
    expect(stabilize(status, { ready: true })).toBe(status)
  })

  it("returns a new value on change but reuses unchanged subtrees", () => {
    const prev = nav()
    const next = nav()
    next.agents[1].busy = true

    const out = stabilize(prev, next)
    expect(out).not.toBe(prev)
    expect(out).toEqual(next)
    expect(out.agents[0]).toBe(prev.agents[0])
    expect(out.agents[1]).not.toBe(prev.agents[1])
    expect(out.threads).toBe(prev.threads)
  })

  it("detects added, removed and reordered entries", () => {
    const prev = nav()
    expect(stabilize(prev, { ...nav(), extra: 1 } as never)).not.toBe(prev)
    expect(stabilize(prev, { ...nav(), agents: nav().agents.slice(0, 1) })).not.toBe(prev)
    expect(stabilize(prev, { ...nav(), agents: [...nav().agents].reverse() })).not.toBe(
      prev
    )
  })

  it("compares dates by time", () => {
    const at = new Date(1000)
    expect(stabilize(at, new Date(1000))).toBe(at)
    expect(stabilize(at, new Date(2000))).not.toBe(at)
  })

  it("is wired into WorkspaceProvider with persistent Right Panel state", () => {
    const context = read("components/workspace/context.tsx")
    expect(context).toContain("useStableValue(navProp)")
    expect(context).toContain("useStableValue(statusProp)")
    for (const piece of [
      "rightPanelOpen",
      "setRightPanelOpen",
      "rightPanelTab",
      "activeThreadFiles",
      "setActiveThreadFiles",
      "refreshWorkersKey",
      "bumpWorkersRefresh",
      "xiryn_workbench",
    ]) {
      expect(context, piece).toContain(piece)
    }
  })
})

describe("memoized Left Sidebar wiring", () => {
  it("memoizes Sidebar and BotRow and prefetches bot routes on intent", () => {
    const sidebar = read("components/workspace/sidebar.tsx")
    expect(sidebar).toContain("export const Sidebar = React.memo(")
    expect(sidebar).toContain("const BotRow = React.memo(")
    expect(sidebar).toContain("prefetch={true}")
    expect(sidebar).toContain("onMouseEnter={prefetch}")
    expect(sidebar).toContain("onFocus={prefetch}")
  })

  it("opens the bot's edit dialog on double-click without delaying the single click", () => {
    const sidebar = read("components/workspace/sidebar.tsx")
    expect(sidebar).toContain("onDoubleClick={() => onEdit(agent)}")
    expect(sidebar).toContain("openAgentDialog({ agent })")
    const start = sidebar.indexOf("const BotRow = React.memo(")
    const end = sidebar.indexOf("const RailBot = React.memo(")
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(sidebar.slice(start, end)).not.toContain("setTimeout(")
  })

  it("reads NowPlaying and ContextMeter through the client cache", () => {
    const player = read("components/ghost/now-playing.tsx")
    expect(player).toContain("export const NowPlaying = React.memo(")
    expect(player).toContain("useCachedFetch(SPOTIFY_STATE_KEY")

    const meter = read("components/ghost/context-meter.tsx")
    expect(meter).toContain("export const ContextMeter = React.memo(")
    expect(meter).toContain("useCachedFetch(cacheKey")
    expect(meter).toContain("invalidateCache(key)")
  })

  it("only revalidates the whole layout when threads are deleted or cleared", () => {
    const actions = read("actions/threads.ts")
    const rename = actions.slice(actions.indexOf("export async function renameThread"))
    const renameBody = rename.slice(0, rename.indexOf("\n}\n"))
    expect(renameBody).not.toContain('revalidatePath("/", "layout")')
    expect(actions.match(/revalidatePath\("\/", "layout"\)/g)).toHaveLength(2)
  })
})

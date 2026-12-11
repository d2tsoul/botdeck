"use client"

import * as React from "react"

// Zero-dependency in-memory stale-while-revalidate cache for client fetches.
// Cached data is returned immediately on mount / key switch; stale entries
// revalidate in the background; concurrent fetches for one key share a
// single in-flight request; the store is LRU-capped so memory stays bounded.

export const DEFAULT_STALE_TIME_MS = 15_000
export const DEFAULT_MAX_ENTRIES = 200

export type CacheEntry<T = unknown> = {
  data?: T
  error?: unknown
  // Epoch ms of the last successful write (0 = never)
  updatedAt: number
  validating: boolean
}

export type Fetcher<T> = () => Promise<T>

// Entries are replaced (never mutated) so useSyncExternalStore snapshots change identity
const store = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<unknown>>()
const listeners = new Map<string, Set<() => void>>()
let maxEntries = DEFAULT_MAX_ENTRIES

function notify(key: string) {
  listeners.get(key)?.forEach((listener) => listener())
}

function write(key: string, patch: Partial<CacheEntry>) {
  const prev = store.get(key) ?? { updatedAt: 0, validating: false }
  // Delete + set moves the key to the most-recently-used end
  store.delete(key)
  store.set(key, { ...prev, ...patch })
  while (store.size > maxEntries) {
    const oldest = store.keys().next().value as string
    store.delete(oldest)
    inflight.delete(oldest)
    notify(oldest)
  }
  notify(key)
}

export function configureClientCache(options: { maxEntries?: number }) {
  if (options.maxEntries !== undefined) maxEntries = Math.max(1, options.maxEntries)
}

export function getCacheEntry<T>(key: string): CacheEntry<T> | undefined {
  return store.get(key) as CacheEntry<T> | undefined
}

export function getCached<T>(key: string): T | undefined {
  const entry = store.get(key) as CacheEntry<T> | undefined
  if (entry && entry.data !== undefined) {
    // A read counts as use for LRU ordering
    store.delete(key)
    store.set(key, entry)
  }
  return entry?.data
}

export function setCached<T>(key: string, data: T) {
  write(key, { data, error: undefined, updatedAt: Date.now() })
}

export function isStale(key: string, staleTimeMs = DEFAULT_STALE_TIME_MS): boolean {
  const entry = store.get(key)
  return !entry || entry.updatedAt === 0 || Date.now() - entry.updatedAt >= staleTimeMs
}

// Always fetches (unless a request for this key is already in flight, which is shared)
export function revalidateCache<T>(key: string, fetcher: Fetcher<T>): Promise<T> {
  const pending = inflight.get(key)
  if (pending) return pending as Promise<T>

  const request = fetcher().then(
    (data) => {
      // Invalidated or evicted mid-flight: don't resurrect the old key
      if (inflight.get(key) === request) {
        inflight.delete(key)
        write(key, { data, error: undefined, updatedAt: Date.now(), validating: false })
      }
      return data
    },
    (error: unknown) => {
      if (inflight.get(key) === request) {
        inflight.delete(key)
        // Keep the last good data; offline or a restarting server shouldn't blank the UI
        write(key, { error, validating: false })
      }
      throw error
    }
  )
  inflight.set(key, request)
  write(key, { validating: true })
  return request
}

// Fresh cached data resolves immediately; otherwise fetch (deduplicated)
export function prefetchCache<T>(
  key: string,
  fetcher: Fetcher<T>,
  staleTimeMs = DEFAULT_STALE_TIME_MS
): Promise<T> {
  const entry = store.get(key) as CacheEntry<T> | undefined
  if (entry?.data !== undefined && !isStale(key, staleTimeMs)) {
    return Promise.resolve(entry.data)
  }
  return revalidateCache(key, fetcher)
}

// Drops the exact key and every key starting with it ("/api/threads/" clears all threads)
export function invalidateCache(keyOrPrefix: string) {
  for (const key of [...store.keys()]) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      store.delete(key)
      inflight.delete(key)
      notify(key)
    }
  }
}

export function clearClientCache() {
  const keys = [...store.keys()]
  store.clear()
  inflight.clear()
  maxEntries = DEFAULT_MAX_ENTRIES
  keys.forEach(notify)
}

function subscribeKey(key: string, listener: () => void) {
  let set = listeners.get(key)
  if (!set) listeners.set(key, (set = new Set()))
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(key)
  }
}

const subscribeNone = () => () => {}
const getNone = () => undefined

export type UseCachedFetchOptions = {
  staleTimeMs?: number
  // When false, only cached data is read; nothing is fetched
  enabled?: boolean
}

export function useCachedFetch<T>(
  key: string | null,
  fetcher: Fetcher<T>,
  { staleTimeMs = DEFAULT_STALE_TIME_MS, enabled = true }: UseCachedFetchOptions = {}
) {
  const fetcherRef = React.useRef(fetcher)
  React.useEffect(() => {
    fetcherRef.current = fetcher
  })

  const subscribe = React.useCallback(
    (listener: () => void) => (key ? subscribeKey(key, listener) : () => {}),
    [key]
  )
  const getSnapshot = React.useCallback(
    () => (key ? (store.get(key) as CacheEntry<T> | undefined) : undefined),
    [key]
  )
  // Server render has no client cache; hydration starts empty and then fills
  const entry = React.useSyncExternalStore(
    key ? subscribe : subscribeNone,
    key ? getSnapshot : getNone,
    getNone
  )

  // Mount, key switch, or invalidation (entry dropped): revalidate when stale
  const missing = entry === undefined
  React.useEffect(() => {
    if (!key || !enabled || !isStale(key, staleTimeMs)) return
    revalidateCache(key, () => fetcherRef.current()).catch(() => {})
  }, [key, enabled, staleTimeMs, missing])

  const refresh = React.useCallback(
    () =>
      key
        ? revalidateCache(key, () => fetcherRef.current()).then(
            (data) => data,
            () => undefined
          )
        : Promise.resolve(undefined),
    [key]
  )
  const mutate = React.useCallback(
    (next: T | ((prev: T | undefined) => T)) => {
      if (!key) return
      const value =
        typeof next === "function"
          ? (next as (prev: T | undefined) => T)(getCacheEntry<T>(key)?.data)
          : next
      setCached(key, value)
    },
    [key]
  )

  return {
    data: entry?.data,
    error: entry?.error,
    isValidating: entry?.validating ?? false,
    refresh,
    mutate,
  }
}

/* ─────────────────────── structural stabilization ─────────────────────── */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Returns `next`, but reuses every subtree of `prev` that is structurally
// equal, and `prev` itself when nothing changed. Unchanged RSC payloads keep
// their exact references so memoized consumers never re-render.
export function stabilize<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) return prev

  if (Array.isArray(prev) && Array.isArray(next)) {
    let same = prev.length === next.length
    const out = next.map((item, i) => {
      const kept = i < prev.length ? stabilize(prev[i], item) : item
      if (kept !== prev[i]) same = false
      return kept
    })
    return (same ? prev : out) as T
  }

  if (isPlainObject(prev) && isPlainObject(next)) {
    const prevKeys = Object.keys(prev)
    const nextKeys = Object.keys(next)
    let same = prevKeys.length === nextKeys.length
    const out: Record<string, unknown> = {}
    for (const k of nextKeys) {
      const kept = k in prev ? stabilize(prev[k], next[k]) : next[k]
      if (!(k in prev) || kept !== prev[k]) same = false
      out[k] = kept
    }
    return (same ? prev : out) as T
  }

  if (prev instanceof Date && next instanceof Date) {
    return prev.getTime() === next.getTime() ? prev : next
  }

  return next
}

// Hook form of `stabilize`: same reference until the value structurally changes
export function useStableValue<T>(value: T): T {
  const [stable, setStable] = React.useState(value)
  const next = stabilize(stable, value)
  // Render-time state sync (React's "storing info from previous renders" pattern)
  if (next !== stable) setStable(next)
  return next
}

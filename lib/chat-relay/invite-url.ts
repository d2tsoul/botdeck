import type { RelayMessage, RelayRoom, RelayUser } from "@/lib/chat-relay/client"

export type ChatRelayTokenView = {
  key: string
  env: string | null
  source: "local" | "env" | "default" | null
  set: boolean
  value: string | null
}

export type ChatRelayBridgeStatusView = {
  running: boolean
  connected: boolean
  rooms: string[]
  bots: Array<{
    roomId: string
    id: string
    handle: string
    displayName: string
    avatarMediaId?: string | null
    avatarUrl?: string | null
  }>
  lastError: string | null
}

export type ChatRelayStatusPayload = {
  configured: boolean
  enabled: boolean
  serverUrl: string | null
  roomIds: string[]
  token: ChatRelayTokenView
  connected: boolean
  status: ChatRelayBridgeStatusView
  healthy?: boolean
  healthError?: string
  me?: RelayUser | null
}

export type ChatRelayRoomsPayload = {
  configured: boolean
  connected: boolean
  me: RelayUser | null
  rooms: RelayRoom[]
  bridgedRoomIds: string[]
  error?: string
}

export type ChatRelayRoomMessagesPayload = {
  messages: RelayMessage[]
  lastSeq: number
  hasMore?: boolean
  room?: RelayRoom | null
  me?: RelayUser | null
}

export type ParsedInviteInput = {
  serverUrl: string | null
  code: string | null
}

function normalizeOptionalServerUrl(raw?: string | null): string | null {
  const trimmed = raw?.trim() ?? ""
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    const pathname = parsed.pathname.replace(/\/+$/, "")
    return `${parsed.origin}${pathname}`
  } catch {
    return null
  }
}

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw).trim()
  } catch {
    return raw.trim()
  }
}

function parseFromUrl(url: URL): ParsedInviteInput {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { serverUrl: null, code: null }
  }

  const joinWithCode = url.pathname.match(/^(.*)\/join\/([^/]+)\/?$/i)
  if (joinWithCode) {
    const prefix = joinWithCode[1].replace(/\/+$/, "")
    const code = safeDecodeSegment(joinWithCode[2]) || null
    return {
      serverUrl: `${url.origin}${prefix}`,
      code,
    }
  }

  const joinOnly = url.pathname.match(/^(.*)\/join\/?$/i)
  if (joinOnly) {
    const prefix = joinOnly[1].replace(/\/+$/, "")
    const queryCode = url.searchParams.get("code")?.trim() || null
    return {
      serverUrl: `${url.origin}${prefix}`,
      code: queryCode,
    }
  }

  const pathname = url.pathname.replace(/\/+$/, "")
  return {
    serverUrl: `${url.origin}${pathname}`,
    code: null,
  }
}

export function parseInviteInput(
  input: string,
  fallbackServerUrl?: string | null
): ParsedInviteInput {
  const fallback = normalizeOptionalServerUrl(fallbackServerUrl)
  const trimmed = input.trim()
  if (!trimmed) {
    return { serverUrl: fallback, code: null }
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return parseFromUrl(new URL(trimmed))
    } catch {
      return { serverUrl: fallback, code: null }
    }
  }

  // Handle pasted text containing an invite URL (e.g. "Join: https://chat.example.com/join/ABCD1234")
  const embeddedUrl = trimmed.match(/https?:\/\/\S+/i)
  if (embeddedUrl) {
    const candidate = embeddedUrl[0].replace(/[),.;!?]+$/, "")
    try {
      return parseFromUrl(new URL(candidate))
    } catch {
      return { serverUrl: fallback, code: null }
    }
  }

  // Handle scheme-less invite links such as "chat.example.com/join/ABCD1234" or "127.0.0.1:8080/join/ABCD1234"
  if (
    !/\s/.test(trimmed) &&
    !/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) &&
    /\/join(\/|$)/i.test(trimmed)
  ) {
    const scheme = /^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(trimmed)
      ? "http://"
      : "https://"
    try {
      return parseFromUrl(new URL(`${scheme}${trimmed}`))
    } catch {
      return { serverUrl: fallback, code: null }
    }
  }

  // Bare invite code (no scheme, slashes, or whitespace)
  if (/^[a-zA-Z0-9_-]{2,64}$/.test(trimmed)) {
    return {
      serverUrl: fallback,
      code: trimmed,
    }
  }

  return { serverUrl: fallback, code: null }
}

export function toBotHandle(name: string, fallbackId: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (slug.length >= 2) return slug.slice(0, 32)
  const fallback = fallbackId
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32)
  return fallback.length >= 2 ? fallback : `bot-${fallback || "1"}`
}

export function parseRoomIds(raw: string | undefined): string[] {
  const trimmed = raw?.trim()
  if (!trimmed) return []
  let items: string[]
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed)
      items = Array.isArray(parsed) ? parsed.map((v) => String(v).trim()) : []
    } catch {
      items = trimmed.split(",").map((v) => v.trim())
    }
  } else {
    items = trimmed.split(",").map((v) => v.trim())
  }
  return [...new Set(items.filter(Boolean))]
}

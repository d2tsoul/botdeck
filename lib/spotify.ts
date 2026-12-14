import crypto from "node:crypto"

import { eq } from "drizzle-orm"

import { db } from "@/db"
import { settings } from "@/db/schema"

// Spotify Web API over OAuth 2.0 Authorization Code + PKCE: no client secret.
// Tokens live in Ghost's local SQLite settings table and are refreshed
// automatically before any Spotify API call once they are close to expiry.

export const SPOTIFY_REDIRECT_URI = "http://127.0.0.1:6796/api/spotify/callback"
export const SPOTIFY_SCOPES =
  "user-read-playback-state user-modify-playback-state user-read-currently-playing"
export const SPOTIFY_ACTIONS = ["play", "pause", "next", "previous"] as const
export type SpotifyAction = (typeof SPOTIFY_ACTIONS)[number]

const AUTHORIZE_URL = "https://accounts.spotify.com/authorize"
const TOKEN_URL = "https://accounts.spotify.com/api/token"
const API_URL = "https://api.spotify.com/v1"
// Refresh a minute early so a request never races the expiry
const EXPIRY_SKEW_MS = 60_000

const KEYS = {
  clientId: "spotify_client_id",
  accessToken: "spotify_access_token",
  refreshToken: "spotify_refresh_token",
  expiresAt: "spotify_expires_at",
  verifier: "spotify_pkce_verifier",
  state: "spotify_pkce_state",
  connected: "ghost.spotify_connected",
} as const

export type SpotifyTrack = {
  title: string
  artist: string
  album: string
  coverUrl: string | null
  progressMs: number
  durationMs: number
}

export type SpotifyPlaybackState = {
  connected: boolean
  configured: boolean
  isPlaying: boolean
  track: SpotifyTrack | null
}

export class SpotifyError extends Error {
  constructor(
    message: string,
    readonly status = 500
  ) {
    super(message)
    this.name = "SpotifyError"
  }
}

/* ───────────────────────────── storage ──────────────────────────── */

function readSetting(key: string): string | undefined {
  const row = db.select().from(settings).where(eq(settings.key, key)).get()
  return row?.value || undefined
}

function writeSetting(key: string, value: string | null) {
  if (!value) {
    db.delete(settings).where(eq(settings.key, key)).run()
    return
  }
  db.insert(settings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } })
    .run()
}

export function getSpotifyClientId(): string | undefined {
  return (
    readSetting(KEYS.clientId)?.trim() ||
    process.env.SPOTIFY_CLIENT_ID?.trim() ||
    undefined
  )
}

export function isSpotifyConfigured(): boolean {
  return !!getSpotifyClientId()
}

export function isSpotifyConnected(): boolean {
  return !!readSetting(KEYS.refreshToken) || !!readSetting(KEYS.accessToken)
}

/* ────────────────────────────── PKCE ────────────────────────────── */

function base64Url(buffer: Buffer): string {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

// RFC 7636: 43–128 chars from the unreserved set; 64 random bytes → 86 chars
export function generateCodeVerifier(): string {
  return base64Url(crypto.randomBytes(64))
}

export function generateCodeChallenge(verifier: string): string {
  return base64Url(crypto.createHash("sha256").update(verifier).digest())
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

// Checks the callback's state against the one saved when the flow started;
// one-shot, so a replayed callback can never pass twice
export function consumeSpotifyState(state: string | null | undefined): string | null {
  const expected = readSetting(KEYS.state)
  const verifier = readSetting(KEYS.verifier)
  writeSetting(KEYS.state, null)
  writeSetting(KEYS.verifier, null)
  if (!state || !expected || !verifier || !safeEqual(state, expected)) return null
  return verifier
}

export function buildSpotifyAuthUrl(): string {
  const clientId = getSpotifyClientId()
  if (!clientId) {
    throw new SpotifyError("Add your Spotify Client ID in Settings → Music first.", 400)
  }
  const verifier = generateCodeVerifier()
  const state = base64Url(crypto.randomBytes(16))
  writeSetting(KEYS.verifier, verifier)
  writeSetting(KEYS.state, state)
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    scope: SPOTIFY_SCOPES,
    redirect_uri: SPOTIFY_REDIRECT_URI,
    code_challenge_method: "S256",
    code_challenge: generateCodeChallenge(verifier),
    state,
  })
  return `${AUTHORIZE_URL}?${params}`
}

/* ───────────────────────────── tokens ───────────────────────────── */

type TokenResponse = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

function saveTokens(body: TokenResponse) {
  if (!body.access_token)
    throw new SpotifyError("Spotify did not return an access token.", 502)
  writeSetting(KEYS.accessToken, body.access_token)
  // Spotify may omit a new refresh token on refresh; keep the old one then
  if (body.refresh_token) writeSetting(KEYS.refreshToken, body.refresh_token)
  writeSetting(KEYS.expiresAt, String(Date.now() + (body.expires_in ?? 3600) * 1000))
  writeSetting(KEYS.connected, "on")
}

async function requestToken(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  })
  const body = (await res.json().catch(() => ({}))) as TokenResponse
  if (!res.ok) {
    throw new SpotifyError(
      body.error_description ||
        body.error ||
        `Spotify token request failed (${res.status})`,
      res.status === 400 ? 400 : 502
    )
  }
  return body
}

export async function exchangeSpotifyCode(code: string, verifier: string): Promise<void> {
  const clientId = getSpotifyClientId()
  if (!clientId) throw new SpotifyError("Spotify Client ID is not set.", 400)
  saveTokens(
    await requestToken({
      grant_type: "authorization_code",
      code,
      redirect_uri: SPOTIFY_REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
    })
  )
}

export async function refreshSpotifyToken(): Promise<string> {
  const clientId = getSpotifyClientId()
  const refreshToken = readSetting(KEYS.refreshToken)
  if (!clientId || !refreshToken) throw new SpotifyError("Spotify is not connected.", 401)
  const body = await requestToken({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
  })
  saveTokens(body)
  return body.access_token!
}

async function getAccessToken(): Promise<string> {
  const token = readSetting(KEYS.accessToken)
  const expiresAt = Number(readSetting(KEYS.expiresAt) ?? 0)
  if (token && expiresAt - EXPIRY_SKEW_MS > Date.now()) return token
  return refreshSpotifyToken()
}

export function disconnectSpotify(): void {
  for (const key of [
    KEYS.accessToken,
    KEYS.refreshToken,
    KEYS.expiresAt,
    KEYS.verifier,
    KEYS.state,
  ]) {
    writeSetting(key, null)
  }
  writeSetting(KEYS.connected, "off")
}

/* ──────────────────────────── Web API ───────────────────────────── */

async function spotifyFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const send = (token: string) =>
    fetch(`${API_URL}${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    })
  let res = await send(await getAccessToken())
  // Token revoked or expired early: refresh once and retry
  if (res.status === 401) res = await send(await refreshSpotifyToken())
  return res
}

type PlayerItem = {
  name?: string
  duration_ms?: number
  artists?: { name?: string }[]
  album?: { name?: string; images?: { url?: string; width?: number | null }[] }
  // Podcast episodes
  show?: { name?: string; images?: { url?: string; width?: number | null }[] }
}

type PlayerResponse = {
  is_playing?: boolean
  progress_ms?: number | null
  item?: PlayerItem | null
}

function pickCover(images: { url?: string; width?: number | null }[] | undefined) {
  if (!images?.length) return null
  // Smallest image that is still at least 64px: crisp at 40px on retina
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
  return (sorted.find((img) => (img.width ?? 0) >= 64) ?? sorted.at(-1))?.url ?? null
}

export function parsePlaybackState(body: PlayerResponse | null): {
  isPlaying: boolean
  track: SpotifyTrack | null
} {
  const item = body?.item
  if (!item?.name) return { isPlaying: false, track: null }
  const artist =
    item.artists
      ?.map((a) => a.name)
      .filter(Boolean)
      .join(", ") ||
    item.show?.name ||
    ""
  return {
    isPlaying: !!body?.is_playing,
    track: {
      title: item.name,
      artist,
      album: item.album?.name ?? item.show?.name ?? "",
      coverUrl: pickCover(item.album?.images ?? item.show?.images),
      progressMs: Math.max(0, body?.progress_ms ?? 0),
      durationMs: Math.max(0, item.duration_ms ?? 0),
    },
  }
}

export async function getSpotifyPlaybackState(): Promise<SpotifyPlaybackState> {
  const configured = isSpotifyConfigured()
  if (!isSpotifyConnected())
    return { connected: false, configured, isPlaying: false, track: null }
  const res = await spotifyFetch("/me/player?additional_types=episode")
  // 204: nothing is playing on any device
  if (res.status === 204)
    return { connected: true, configured, isPlaying: false, track: null }
  if (!res.ok)
    throw new SpotifyError(`Spotify playback request failed (${res.status})`, 502)
  const body = (await res.json().catch(() => null)) as PlayerResponse | null
  return { connected: true, configured, ...parsePlaybackState(body) }
}

const CONTROL_ENDPOINTS: Record<SpotifyAction, { method: "PUT" | "POST"; path: string }> =
  {
    play: { method: "PUT", path: "/me/player/play" },
    pause: { method: "PUT", path: "/me/player/pause" },
    next: { method: "POST", path: "/me/player/next" },
    previous: { method: "POST", path: "/me/player/previous" },
  }

export async function controlSpotifyPlayback(action: SpotifyAction): Promise<void> {
  const endpoint = CONTROL_ENDPOINTS[action]
  if (!endpoint) throw new SpotifyError(`Unknown action: ${action}`, 400)
  if (!isSpotifyConnected()) throw new SpotifyError("Spotify is not connected.", 401)
  const res = await spotifyFetch(endpoint.path, { method: endpoint.method })
  if (res.ok) return
  if (res.status === 404) {
    throw new SpotifyError(
      "No active Spotify device. Start playing on a device first.",
      409
    )
  }
  if (res.status === 403) {
    throw new SpotifyError("Spotify refused that action (Premium may be required).", 403)
  }
  throw new SpotifyError(`Spotify ${action} failed (${res.status})`, 502)
}

import crypto from "node:crypto"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

function openTestDb() {
  const sqlite = new Database(":memory:")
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
  DB_PATH: ":memory:",
}))

const spotify = await import("@/lib/spotify")
const { progressPercent } = await import("@/components/ghost/now-playing")
const authRoute = await import("@/app/api/spotify/auth/route")
const callbackRoute = await import("@/app/api/spotify/callback/route")
const stateRoute = await import("@/app/api/spotify/state/route")
const controlRoute = await import("@/app/api/spotify/control/route")

const fetchMock = vi.fn<typeof fetch>()
let savedClientId: string | undefined

function readSetting(key: string): string | undefined {
  const row = current
    .conn!.sqlite.prepare("select value from settings where key = ?")
    .get(key) as { value: string } | undefined
  return row?.value
}
function writeSetting(key: string, value: string) {
  current
    .conn!.sqlite.prepare(
      "insert into settings (key, value, updated_at) values (?, ?, ?) on conflict(key) do update set value = excluded.value"
    )
    .run(key, value, Date.now())
}
function connectWith(opts: { expiresAt: number; access?: string; refresh?: string }) {
  writeSetting("spotify_client_id", "client-123")
  writeSetting("spotify_access_token", opts.access ?? "access-old")
  writeSetting("spotify_refresh_token", opts.refresh ?? "refresh-old")
  writeSetting("spotify_expires_at", String(opts.expiresAt))
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })

beforeEach(() => {
  savedClientId = process.env.SPOTIFY_CLIENT_ID
  delete process.env.SPOTIFY_CLIENT_ID
  current.conn = openTestDb()
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  current.conn?.sqlite.close()
  current.conn = null
  if (savedClientId === undefined) delete process.env.SPOTIFY_CLIENT_ID
  else process.env.SPOTIFY_CLIENT_ID = savedClientId
})

describe("PKCE challenge / verifier", () => {
  it("generates a URL-safe 43–128 char verifier, unique per call", () => {
    const verifier = spotify.generateCodeVerifier()
    expect(verifier).toMatch(/^[A-Za-z0-9\-_]{43,128}$/)
    expect(spotify.generateCodeVerifier()).not.toBe(verifier)
  })

  it("derives the S256 challenge as base64url(sha256(verifier)) without padding", () => {
    // RFC 7636 Appendix B test vector
    expect(
      spotify.generateCodeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
    ).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    const verifier = spotify.generateCodeVerifier()
    const expected = crypto.createHash("sha256").update(verifier).digest("base64url")
    expect(spotify.generateCodeChallenge(verifier)).toBe(expected)
  })
})

describe("buildSpotifyAuthUrl", () => {
  it("throws a 400 SpotifyError when no client id is configured", () => {
    expect(() => spotify.buildSpotifyAuthUrl()).toThrowError(spotify.SpotifyError)
    try {
      spotify.buildSpotifyAuthUrl()
    } catch (error) {
      expect((error as InstanceType<typeof spotify.SpotifyError>).status).toBe(400)
    }
  })

  it("falls back to SPOTIFY_CLIENT_ID and builds the authorize URL with scopes + challenge", () => {
    process.env.SPOTIFY_CLIENT_ID = "env-client"
    const url = new URL(spotify.buildSpotifyAuthUrl())
    expect(url.origin + url.pathname).toBe("https://accounts.spotify.com/authorize")
    expect(url.searchParams.get("client_id")).toBe("env-client")
    expect(url.searchParams.get("response_type")).toBe("code")
    expect(url.searchParams.get("redirect_uri")).toBe(
      "http://127.0.0.1:6796/api/spotify/callback"
    )
    expect(url.searchParams.get("scope")).toBe(
      "user-read-playback-state user-modify-playback-state user-read-currently-playing"
    )
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    const verifier = readSetting("spotify_pkce_verifier")!
    expect(url.searchParams.get("code_challenge")).toBe(
      spotify.generateCodeChallenge(verifier)
    )
    expect(url.searchParams.get("state")).toBe(readSetting("spotify_pkce_state"))
  })

  it("prefers the saved spotify_client_id over the env var", () => {
    process.env.SPOTIFY_CLIENT_ID = "env-client"
    writeSetting("spotify_client_id", "saved-client")
    const url = new URL(spotify.buildSpotifyAuthUrl())
    expect(url.searchParams.get("client_id")).toBe("saved-client")
  })
})

describe("state validation", () => {
  it("returns the verifier for the matching state exactly once", () => {
    writeSetting("spotify_client_id", "client-123")
    const state = new URL(spotify.buildSpotifyAuthUrl()).searchParams.get("state")!
    const verifier = readSetting("spotify_pkce_verifier")
    expect(spotify.consumeSpotifyState(state)).toBe(verifier)
    expect(spotify.consumeSpotifyState(state)).toBeNull()
  })

  it("rejects a mismatched or missing state and clears the pending flow", () => {
    writeSetting("spotify_client_id", "client-123")
    spotify.buildSpotifyAuthUrl()
    expect(spotify.consumeSpotifyState("forged")).toBeNull()
    expect(readSetting("spotify_pkce_verifier")).toBeUndefined()
    expect(spotify.consumeSpotifyState(null)).toBeNull()
  })
})

describe("token exchange & refresh", () => {
  it("exchanges the code with the PKCE verifier and stores tokens + expiry", async () => {
    writeSetting("spotify_client_id", "client-123")
    fetchMock.mockResolvedValueOnce(
      json({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600 })
    )
    const before = Date.now()
    await spotify.exchangeSpotifyCode("the-code", "the-verifier")

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe("https://accounts.spotify.com/api/token")
    const body = new URLSearchParams(String(init!.body))
    expect(body.get("grant_type")).toBe("authorization_code")
    expect(body.get("code")).toBe("the-code")
    expect(body.get("code_verifier")).toBe("the-verifier")
    expect(body.get("client_id")).toBe("client-123")
    expect(body.has("client_secret")).toBe(false)

    expect(readSetting("spotify_access_token")).toBe("at-1")
    expect(readSetting("spotify_refresh_token")).toBe("rt-1")
    expect(Number(readSetting("spotify_expires_at"))).toBeGreaterThanOrEqual(
      before + 3600_000
    )
    expect(readSetting("ghost.spotify_connected")).toBe("on")
    expect(spotify.isSpotifyConnected()).toBe(true)
  })

  it("refreshes, keeping the old refresh token when Spotify omits a new one", async () => {
    connectWith({ expiresAt: 0 })
    fetchMock.mockResolvedValueOnce(json({ access_token: "at-2", expires_in: 3600 }))
    await expect(spotify.refreshSpotifyToken()).resolves.toBe("at-2")
    const body = new URLSearchParams(String(fetchMock.mock.calls[0]![1]!.body))
    expect(body.get("grant_type")).toBe("refresh_token")
    expect(body.get("refresh_token")).toBe("refresh-old")
    expect(readSetting("spotify_access_token")).toBe("at-2")
    expect(readSetting("spotify_refresh_token")).toBe("refresh-old")
  })

  it("auto-refreshes an expired token before calling the Web API", async () => {
    connectWith({ expiresAt: Date.now() - 1000 })
    fetchMock
      .mockResolvedValueOnce(json({ access_token: "at-fresh", expires_in: 3600 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    await spotify.getSpotifyPlaybackState()
    expect(fetchMock.mock.calls[0]![0]).toBe("https://accounts.spotify.com/api/token")
    const headers = fetchMock.mock.calls[1]![1]!.headers as Record<string, string>
    expect(headers.Authorization).toBe("Bearer at-fresh")
  })

  it("uses a still-valid token without refreshing", async () => {
    connectWith({ expiresAt: Date.now() + 3600_000, access: "at-valid" })
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await spotify.getSpotifyPlaybackState()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const headers = fetchMock.mock.calls[0]![1]!.headers as Record<string, string>
    expect(headers.Authorization).toBe("Bearer at-valid")
  })

  it("surfaces token endpoint errors as SpotifyError", async () => {
    connectWith({ expiresAt: 0 })
    fetchMock.mockResolvedValueOnce(
      json({ error: "invalid_grant", error_description: "Refresh token revoked" }, 400)
    )
    await expect(spotify.refreshSpotifyToken()).rejects.toThrow("Refresh token revoked")
  })
})

describe("playback state parsing", () => {
  const player = {
    is_playing: true,
    progress_ms: 30_000,
    item: {
      name: "Cabra Field",
      duration_ms: 120_000,
      artists: [{ name: "Side A" }, { name: "Side B" }],
      album: {
        name: "Fields",
        images: [
          { url: "https://i.scdn.co/640", width: 640 },
          { url: "https://i.scdn.co/64", width: 64 },
          { url: "https://i.scdn.co/300", width: 300 },
        ],
      },
    },
  }

  it("maps the Spotify player payload to the NowPlaying track shape", () => {
    expect(spotify.parsePlaybackState(player)).toEqual({
      isPlaying: true,
      track: {
        title: "Cabra Field",
        artist: "Side A, Side B",
        album: "Fields",
        coverUrl: "https://i.scdn.co/64",
        progressMs: 30_000,
        durationMs: 120_000,
      },
    })
  })

  it("returns no track for empty payloads", () => {
    expect(spotify.parsePlaybackState(null)).toEqual({ isPlaying: false, track: null })
    expect(spotify.parsePlaybackState({ is_playing: true, item: null })).toEqual({
      isPlaying: false,
      track: null,
    })
  })

  it("returns live state from GET /api/spotify/state when connected", async () => {
    connectWith({ expiresAt: Date.now() + 3600_000 })
    fetchMock.mockResolvedValueOnce(json(player))
    const res = await stateRoute.GET()
    const body = await res.json()
    expect(body).toMatchObject({ connected: true, configured: true, isPlaying: true })
    expect(body.track.title).toBe("Cabra Field")
  })

  it("computes the progress rail percent, clamped to 0–100", () => {
    expect(progressPercent(30_000, 120_000)).toBe(25)
    expect(progressPercent(200_000, 120_000)).toBe(100)
    expect(progressPercent(5_000, 0)).toBe(0)
  })
})

describe("control actions", () => {
  it.each([
    ["play", "PUT", "https://api.spotify.com/v1/me/player/play"],
    ["pause", "PUT", "https://api.spotify.com/v1/me/player/pause"],
    ["next", "POST", "https://api.spotify.com/v1/me/player/next"],
    ["previous", "POST", "https://api.spotify.com/v1/me/player/previous"],
  ] as const)("%s calls %s %s", async (action, method, url) => {
    connectWith({ expiresAt: Date.now() + 3600_000 })
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
    const res = await controlRoute.POST(
      new Request("http://127.0.0.1:6796/api/spotify/control", {
        method: "POST",
        body: JSON.stringify({ action }),
      })
    )
    expect(res.status).toBe(200)
    expect(fetchMock.mock.calls[0]![0]).toBe(url)
    expect(fetchMock.mock.calls[0]![1]!.method).toBe(method)
  })

  it("retries once with a refreshed token after a 401", async () => {
    connectWith({ expiresAt: Date.now() + 3600_000 })
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(json({ access_token: "at-retry", expires_in: 3600 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    await spotify.controlSpotifyPlayback("next")
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const headers = fetchMock.mock.calls[2]![1]!.headers as Record<string, string>
    expect(headers.Authorization).toBe("Bearer at-retry")
  })

  it("reports a 409 when no device is active", async () => {
    connectWith({ expiresAt: Date.now() + 3600_000 })
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }))
    await expect(spotify.controlSpotifyPlayback("play")).rejects.toMatchObject({
      status: 409,
    })
  })

  it("rejects unknown actions with 400", async () => {
    const res = await controlRoute.POST(
      new Request("http://127.0.0.1:6796/api/spotify/control", {
        method: "POST",
        body: JSON.stringify({ action: "shuffle" }),
      })
    )
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("disconnect clears every stored token and marks Spotify disconnected", async () => {
    connectWith({ expiresAt: Date.now() + 3600_000 })
    const res = await controlRoute.POST(
      new Request("http://127.0.0.1:6796/api/spotify/control", {
        method: "POST",
        body: JSON.stringify({ action: "disconnect" }),
      })
    )
    expect(res.status).toBe(200)
    expect(readSetting("spotify_access_token")).toBeUndefined()
    expect(readSetting("spotify_refresh_token")).toBeUndefined()
    expect(readSetting("spotify_expires_at")).toBeUndefined()
    expect(readSetting("ghost.spotify_connected")).toBe("off")
    expect(readSetting("spotify_client_id")).toBe("client-123")
    expect(spotify.isSpotifyConnected()).toBe(false)
  })
})

describe("disconnected fallback & routes", () => {
  it("reports not connected without calling Spotify", async () => {
    await expect(spotify.getSpotifyPlaybackState()).resolves.toEqual({
      connected: false,
      configured: false,
      isPlaying: false,
      track: null,
    })
    const body = await (await stateRoute.GET()).json()
    expect(body).toEqual({
      connected: false,
      configured: false,
      isPlaying: false,
      track: null,
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("refuses playback control with 401 while disconnected", async () => {
    await expect(spotify.controlSpotifyPlayback("play")).rejects.toMatchObject({
      status: 401,
    })
  })

  it("GET /api/spotify/auth returns clear 400 JSON without a client id, else { url }", async () => {
    const missing = await authRoute.GET(
      new Request("http://127.0.0.1:6796/api/spotify/auth")
    )
    expect(missing.status).toBe(400)
    expect((await missing.json()).error).toMatch(/Client ID/)

    writeSetting("spotify_client_id", "client-123")
    const ok = await authRoute.GET(new Request("http://127.0.0.1:6796/api/spotify/auth"))
    expect((await ok.json()).url).toMatch(
      /^https:\/\/accounts\.spotify\.com\/authorize\?/
    )

    const redirect = await authRoute.GET(
      new Request("http://127.0.0.1:6796/api/spotify/auth?redirect=1")
    )
    expect(redirect.status).toBe(307)
    expect(redirect.headers.get("location")).toMatch(/^https:\/\/accounts\.spotify\.com/)
  })

  it("callback verifies state, exchanges the code and redirects to Music settings", async () => {
    writeSetting("spotify_client_id", "client-123")
    const state = new URL(spotify.buildSpotifyAuthUrl()).searchParams.get("state")!
    fetchMock.mockResolvedValueOnce(
      json({ access_token: "at-cb", refresh_token: "rt-cb", expires_in: 3600 })
    )
    const res = await callbackRoute.GET(
      new Request(`http://127.0.0.1:6796/api/spotify/callback?code=abc&state=${state}`)
    )
    const location = new URL(res.headers.get("location")!)
    expect(location.pathname).toBe("/settings")
    expect(location.searchParams.get("section")).toBe("music")
    expect(location.searchParams.get("spotify")).toBe("connected")
    expect(readSetting("spotify_access_token")).toBe("at-cb")
  })

  it("callback rejects a forged state without exchanging the code", async () => {
    writeSetting("spotify_client_id", "client-123")
    spotify.buildSpotifyAuthUrl()
    const res = await callbackRoute.GET(
      new Request("http://127.0.0.1:6796/api/spotify/callback?code=abc&state=forged")
    )
    expect(new URL(res.headers.get("location")!).searchParams.get("spotify")).toBe(
      "invalid_state"
    )
    expect(fetchMock).not.toHaveBeenCalled()
    expect(readSetting("spotify_access_token")).toBeUndefined()
  })
})

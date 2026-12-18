import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type TokenModule = typeof import("@/lib/local-api-token")
type ProxyModule = typeof import("@/proxy")
type BrowserKeyModule = typeof import("@/lib/browser-key")

let dir: string
let previousDataDir: string | undefined
let tokens: TokenModule
let proxy: ProxyModule["proxy"]
let browser: BrowserKeyModule

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "xiryn-api-token-"))
  previousDataDir = process.env.XIRYN_DATA_DIR
  process.env.XIRYN_DATA_DIR = dir
  vi.resetModules()
  tokens = await import("@/lib/local-api-token")
  browser = await import("@/lib/browser-key")
  proxy = (await import("@/proxy")).proxy
})

afterEach(() => {
  if (previousDataDir === undefined) delete process.env.XIRYN_DATA_DIR
  else process.env.XIRYN_DATA_DIR = previousDataDir
  fs.rmSync(dir, { recursive: true, force: true })
})

function request(
  pathname: string,
  {
    method = "GET",
    host = "127.0.0.1:6796",
    headers = {},
  }: { method?: string; host?: string; headers?: Record<string, string> } = {}
) {
  return new NextRequest(`http://127.0.0.1:6796${pathname}`, {
    method,
    headers: { host, ...headers },
  })
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` }
}

// NextResponse.next() marks the response with this header
function passedThrough(response: Response) {
  return response.headers.get("x-middleware-next") === "1"
}

describe("local API token file", () => {
  it("is made in the data dir with mode 600", () => {
    const token = tokens.localApiToken()
    expect(tokens.LOCAL_API_TOKEN_FILE).toBe(path.join(dir, "api.token"))
    const stat = fs.statSync(tokens.LOCAL_API_TOKEN_FILE)
    expect(stat.mode & 0o777).toBe(0o600)
    expect(fs.readFileSync(tokens.LOCAL_API_TOKEN_FILE, "utf8")).toBe(token)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(tokens.localApiToken()).toBe(token)
  })

  it("keeps a token that another process wrote first", () => {
    const existing = "a".repeat(43)
    fs.writeFileSync(path.join(dir, "api.token"), existing, { mode: 0o600 })
    expect(tokens.localApiToken()).toBe(existing)
  })

  it("accepts only the exact token", () => {
    const token = tokens.localApiToken()
    expect(tokens.isLocalApiToken(token)).toBe(true)
    expect(
      tokens.isLocalApiToken(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`)
    ).toBe(false)
    expect(tokens.isLocalApiToken(`${token}x`)).toBe(false)
    expect(tokens.isLocalApiToken("")).toBe(false)
  })

  it("regenerate replaces the file and the old token stops working", () => {
    const old = tokens.localApiToken()
    const next = tokens.regenerateLocalApiToken()
    expect(next).not.toBe(old)
    expect(fs.readFileSync(tokens.LOCAL_API_TOKEN_FILE, "utf8")).toBe(next)
    expect(fs.statSync(tokens.LOCAL_API_TOKEN_FILE).mode & 0o777).toBe(0o600)
    expect(tokens.isLocalApiToken(old)).toBe(false)
    expect(tokens.isLocalApiToken(next)).toBe(true)
  })

  it("only allowlists the issues, workers, milestones and history APIs", () => {
    expect(tokens.LOCAL_API_PREFIXES).toEqual([
      "/api/issues",
      "/api/workers",
      "/api/milestones",
      "/api/history",
    ])
    expect(tokens.isLocalApiPath("/api/issues")).toBe(true)
    expect(tokens.isLocalApiPath("/api/issues/abc")).toBe(true)
    expect(tokens.isLocalApiPath("/api/issuesx")).toBe(false)
    expect(tokens.isLocalApiPath("/api/milestones")).toBe(true)
    expect(tokens.isLocalApiPath("/api/milestones/abc")).toBe(true)
    expect(tokens.isLocalApiPath("/api/milestonesx")).toBe(false)
    expect(tokens.isLocalApiPath("/api/milestone")).toBe(false)
    expect(tokens.isLocalApiPath("/api/history")).toBe(true)
    expect(tokens.isLocalApiPath("/api/history/search")).toBe(true)
    expect(tokens.isLocalApiPath("/api/history/read")).toBe(true)
    expect(tokens.isLocalApiPath("/api/historyx")).toBe(false)
    expect(tokens.isLocalApiPath("/settings")).toBe(false)
  })
})

describe("proxy with the local API token", () => {
  it("lets a valid Bearer token reach /api/issues with every method", () => {
    const token = tokens.localApiToken()
    for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
      expect(
        passedThrough(proxy(request("/api/issues", { method, headers: bearer(token) })))
      ).toBe(true)
      expect(
        passedThrough(
          proxy(request("/api/issues/abc", { method, headers: bearer(token) }))
        )
      ).toBe(true)
    }
  })

  it("lets a valid Bearer token reach /api/workers with every method", () => {
    const token = tokens.localApiToken()
    for (const pathname of ["/api/workers", "/api/workers/x/events"]) {
      for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
        expect(
          passedThrough(proxy(request(pathname, { method, headers: bearer(token) })))
        ).toBe(true)
      }
    }
  })

  it.each(["/api/workers", "/api/workers/x/events"])(
    "refuses %s with no token and no cookie",
    (pathname) => {
      tokens.localApiToken()
      const response = proxy(request(pathname, { method: "POST" }))
      expect(response.status).toBe(401)
      expect(passedThrough(response)).toBe(false)
    }
  )

  it("lets a valid Bearer token reach /api/milestones with every method", () => {
    const token = tokens.localApiToken()
    for (const pathname of ["/api/milestones", "/api/milestones/abc"]) {
      for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
        expect(
          passedThrough(proxy(request(pathname, { method, headers: bearer(token) })))
        ).toBe(true)
      }
    }
  })

  it.each(["GET", "POST"])(
    "refuses %s /api/milestones with no token and no cookie",
    (method) => {
      tokens.localApiToken()
      const response = proxy(request("/api/milestones", { method }))
      expect(response.status).toBe(401)
      expect(passedThrough(response)).toBe(false)
    }
  )

  it.each([
    ["a wrong token", () => `Bearer ${"x".repeat(43)}`],
    ["an empty token", () => "Bearer "],
    ["a non-Bearer scheme", (token: string) => `Basic ${token}`],
  ])("refuses %s on /api/milestones with a JSON 401", async (_, header) => {
    const token = tokens.localApiToken()
    const response = proxy(
      request("/api/milestones", { headers: { authorization: header(token) } })
    )
    expect(response.status).toBe(401)
    expect(passedThrough(response)).toBe(false)
    expect(await response.json()).toEqual({
      error: "Invalid or missing local API token.",
    })
  })

  it("still refuses a bad Host or a cross-origin write on /api/milestones", () => {
    const token = tokens.localApiToken()
    expect(
      proxy(request("/api/milestones", { host: "evil.com", headers: bearer(token) }))
        .status
    ).toBe(403)
    expect(
      proxy(
        request("/api/milestones", {
          method: "POST",
          headers: { ...bearer(token), origin: "https://evil.com" },
        })
      ).status
    ).toBe(403)
  })

  it("lets a valid Bearer token reach the /api/issues/events change feed", () => {
    const token = tokens.localApiToken()
    expect(
      passedThrough(
        proxy(request("/api/issues/events?after=0", { headers: bearer(token) }))
      )
    ).toBe(true)
  })

  it("refuses /api/issues/events with no token and no cookie", () => {
    tokens.localApiToken()
    const response = proxy(request("/api/issues/events?after=0"))
    expect(response.status).toBe(401)
    expect(passedThrough(response)).toBe(false)
  })

  it("refuses a request with no token", () => {
    tokens.localApiToken()
    const response = proxy(request("/api/issues"))
    expect(response.status).toBe(401)
    expect(passedThrough(response)).toBe(false)
  })

  it.each([
    ["a wrong token", () => `Bearer ${"x".repeat(43)}`],
    ["an empty token", () => "Bearer "],
    ["a non-Bearer scheme", (token: string) => `Basic ${token}`],
  ])("refuses %s with a JSON 401", async (_, header) => {
    const token = tokens.localApiToken()
    const response = proxy(
      request("/api/issues", { headers: { authorization: header(token) } })
    )
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({
      error: "Invalid or missing local API token.",
    })
  })

  it("refuses the old token after Regenerate", () => {
    const old = tokens.localApiToken()
    tokens.regenerateLocalApiToken()
    expect(proxy(request("/api/issues", { headers: bearer(old) })).status).toBe(401)
  })

  it.each(["/", "/settings", "/api/spotify/control", "/api/milestonesx"])(
    "does not unlock %s with the token",
    (pathname) => {
      const token = tokens.localApiToken()
      const response = proxy(request(pathname, { headers: bearer(token) }))
      expect(response.status).toBe(401)
      expect(passedThrough(response)).toBe(false)
    }
  )

  it("still refuses a bad Host with a valid token", () => {
    const token = tokens.localApiToken()
    expect(
      proxy(request("/api/issues", { host: "evil.com", headers: bearer(token) })).status
    ).toBe(403)
  })

  it("still refuses a cross-origin write with a valid token", () => {
    const token = tokens.localApiToken()
    const response = proxy(
      request("/api/issues", {
        method: "POST",
        headers: { ...bearer(token), origin: "https://evil.com" },
      })
    )
    expect(response.status).toBe(403)
  })

  it("still lets a browser with the cookie and no Authorization through", () => {
    tokens.localApiToken()
    const cookie = browser.browserCookie(browser.browserKey().key)
    const headers = { cookie: `${browser.BROWSER_COOKIE}=${cookie}` }
    expect(passedThrough(proxy(request("/api/issues", { headers })))).toBe(true)
    expect(passedThrough(proxy(request("/api/milestones", { headers })))).toBe(true)
    expect(passedThrough(proxy(request("/settings", { headers })))).toBe(true)
  })

  it("still trades the browser link for a cookie", () => {
    const { key } = browser.browserKey()
    const response = proxy(request(`/unlock?key=${key}`))
    expect(response.status).toBe(303)
    expect(response.cookies.get(browser.BROWSER_COOKIE)?.value).toBe(
      browser.browserCookie(key)
    )
  })
})

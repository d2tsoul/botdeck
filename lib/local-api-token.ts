import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import { sameSecret } from "./browser-key"

// The local API token: lets scripts on this computer (the orchestrator first)
// call a few of Xiryn's APIs with `Authorization: Bearer <token>`, without a
// browser cookie. It lives next to browser.key in the data directory, which
// no agent's machine can read. Read by proxy.ts, so only Node built-ins here.

const DATA_DIR = path.resolve(
  /*turbopackIgnore: true*/ process.env.XIRYN_DATA_DIR || "data"
)
export const LOCAL_API_TOKEN_FILE = path.join(DATA_DIR, "api.token")

// The only paths the token opens. Each covers the prefix and what's under it.
export const LOCAL_API_PREFIXES = [
  "/api/issues",
  "/api/workers",
  "/api/milestones",
  "/api/history",
]

function valid(token: string) {
  return /^[A-Za-z0-9_-]{40,}$/.test(token)
}

function fresh() {
  return randomBytes(32).toString("base64url")
}

// Read from disk on every call, so a Regenerate takes effect at once
export function localApiToken(): string {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  try {
    const existing = fs.readFileSync(LOCAL_API_TOKEN_FILE, "utf8").trim()
    if (valid(existing)) return existing
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  const token = fresh()
  try {
    fs.writeFileSync(LOCAL_API_TOKEN_FILE, token, { flag: "wx", mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    // Made at the same moment elsewhere, or there but unusable
    const raced = fs.readFileSync(LOCAL_API_TOKEN_FILE, "utf8").trim()
    if (valid(raced)) return raced
    fs.writeFileSync(LOCAL_API_TOKEN_FILE, token, { mode: 0o600 })
  }
  return token
}

// A new token; the old one stops working straight away
export function regenerateLocalApiToken(): string {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  const token = fresh()
  fs.writeFileSync(LOCAL_API_TOKEN_FILE, token, { mode: 0o600 })
  // `mode` only applies when the file is created
  fs.chmodSync(LOCAL_API_TOKEN_FILE, 0o600)
  return token
}

export function isLocalApiToken(given: string) {
  if (!given) return false
  return sameSecret(given, localApiToken())
}

export function isLocalApiPath(pathname: string) {
  return LOCAL_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

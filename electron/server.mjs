// Starts (or reuses) the local BotDeck Next.js server for the desktop app and
// works out the unlock link that lets Electron's windows past proxy.ts.
// The raw browser key is never logged: server output is redacted before it is
// forwarded, and the unlock URL is only handed to Electron.

import { spawn } from "node:child_process"
import { accessSync, constants, existsSync, mkdirSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const KEY_FILES = ["browser.key", "browser-key"]
const UNLOCK_RE = /https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/unlock\?key=[A-Za-z0-9_-]+/
const KEY_RE = /^[A-Za-z0-9_-]{40,}$/
// Server stdout lines worth keeping in the log (stderr is always kept)
export const LOG_LINE_RE = /error|⨯|unhandled|warn/i

// Pull the unlock link out of server output. With no link in `text`, derive it
// from `fallback.key` (the contents of data/browser.key) and `fallback.baseUrl`.
export function parseUnlockUrl(text, fallback = {}) {
  const match = typeof text === "string" ? text.match(UNLOCK_RE) : null
  if (match) return match[0]
  const key = typeof fallback.key === "string" ? fallback.key.trim() : ""
  if (!fallback.baseUrl || !KEY_RE.test(key)) return null
  return `${String(fallback.baseUrl).replace(/\/+$/, "")}/unlock?key=${key}`
}

export function redactUnlockKey(text) {
  return String(text).replace(/(\/unlock\?key=)[A-Za-z0-9_-]+/g, "$1<redacted>")
}

const REDACTED = "<redacted>"
// `Authorization: Bearer x`, `"authorization":"x"`, `authorization=x`
const AUTH_RE =
  /(authorization["']?\s*[:=]\s*["']?)(?:(?:Bearer|Basic|Token)\s+)?[^\s"',;]+/gi
// Provider API keys: sk-…, sk-ant-…, sk-proj-…
const API_KEY_RE = /\bsk-[A-Za-z0-9_-]{8,}/g
// Shorter literals would mask ordinary words
const MIN_SECRET_LENGTH = 8

// Mask everything secret-shaped before text leaves the process (stdout, the
// log file): unlock keys, auth headers, API keys and each literal in `secrets`
export function redactSecrets(text, secrets = []) {
  let out = redactUnlockKey(text)
    .replace(AUTH_RE, `$1${REDACTED}`)
    .replace(API_KEY_RE, REDACTED)
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= MIN_SECRET_LENGTH) {
      out = out.split(secret).join(REDACTED)
    }
  }
  return out
}

// The literals redactSecrets masks: the browser key and the local API token
export function readSecrets(dataDir) {
  let token = null
  try {
    token = readFileSync(path.join(dataDir, "api.token"), "utf8").trim() || null
  } catch {}
  return [readBrowserKey(dataDir), token].filter(Boolean)
}

export function readBrowserKey(dataDir) {
  for (const name of KEY_FILES) {
    try {
      const key = readFileSync(path.join(dataDir, name), "utf8").trim()
      if (KEY_RE.test(key)) return key
    } catch {}
  }
  return null
}

async function reachable(baseUrl) {
  try {
    // Any HTTP answer (even 401 from the lock page) means the server is up
    await fetch(baseUrl, { redirect: "manual", signal: AbortSignal.timeout(2000) })
    return true
  } catch {
    return false
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function nextMode(cwd) {
  if (process.env.BOTDECK_ELECTRON_DEV === "1") return "dev"
  return existsSync(path.join(cwd, ".next", "BUILD_ID")) ? "start" : "dev"
}

// A Finder-launched .app inherits launchd's minimal PATH, so add the usual
// homes of node, claude and agy (deduplicated, existing order first).
export function augmentedPath(env = process.env, homeDir = os.homedir()) {
  const extra = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(homeDir, ".local", "bin"),
    path.join(homeDir, ".volta", "bin"),
  ]
  const current = String(env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
  return [...new Set([...current, ...extra])].join(path.delimiter)
}

// Packaged Ghost.app runs the Next.js standalone server from Resources;
// a source checkout runs `next start` / `next dev`.
export function resolveServerLaunch({
  cwd = ROOT,
  isPackaged = false,
  resourcesPath,
} = {}) {
  const standaloneDir = resourcesPath ? path.join(resourcesPath, "standalone") : null
  const entry = standaloneDir ? path.join(standaloneDir, "server.js") : null
  if (standaloneDir && (isPackaged || existsSync(entry))) {
    return { kind: "standalone", cwd: standaloneDir, entry }
  }
  return {
    kind: "next",
    cwd,
    mode: nextMode(cwd),
    entry: path.join(cwd, "node_modules", "next", "dist", "bin", "next"),
  }
}

function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

// Electron's own binary would load better-sqlite3 against the wrong ABI, so
// the server runs under a real Node unless we already are one. A packaged
// Ghost.app ships its own Node (Resources/bin/node) whose ABI matches the
// bundled better_sqlite3.node, so it always wins over whatever is on PATH.
export function resolveNodeBinary({
  resourcesPath,
  isPackaged = false,
  env = process.env,
  homeDir = os.homedir(),
} = {}) {
  if (env.BOTDECK_NODE) return env.BOTDECK_NODE
  if (resourcesPath) {
    const bundled = path.join(resourcesPath, "bin", "node")
    if (isExecutable(bundled) || (isPackaged && existsSync(bundled))) return bundled
  }
  if (!process.versions.electron) return process.execPath
  for (const dir of augmentedPath(env, homeDir).split(path.delimiter)) {
    const candidate = path.join(dir, "node")
    if (isExecutable(candidate)) return candidate
  }
  return "node"
}

function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve()
  return new Promise((resolve) => {
    const force = setTimeout(() => child.kill("SIGKILL"), 5000)
    child.once("exit", () => {
      clearTimeout(force)
      resolve()
    })
    child.kill("SIGTERM")
  })
}

export async function ensureBotDeckServer({
  port = 6796,
  host = "127.0.0.1",
  cwd = ROOT,
  dataDir = path.resolve(cwd, process.env.XIRYN_DATA_DIR || "data"),
  isPackaged = false,
  resourcesPath,
  timeoutMs = 120_000,
  // onLog(level, text): redacted server errors and warnings, for the log file
  onLog,
} = {}) {
  const baseUrl = `http://${host}:${port}`
  mkdirSync(dataDir, { recursive: true })
  let logs = ""
  let ownedProcess = null

  if (!(await reachable(baseUrl))) {
    const launch = resolveServerLaunch({ cwd, isPackaged, resourcesPath })
    const nodeBinary = resolveNodeBinary({ resourcesPath, isPackaged })
    const bundled =
      resourcesPath && nodeBinary === path.join(resourcesPath, "bin", "node")
    console.log(
      `[botdeck-desktop] using ${bundled ? "bundled" : "system"} node: ${nodeBinary}`
    )
    const env = {
      ...process.env,
      XIRYN_URL: baseUrl,
      XIRYN_DATA_DIR: dataDir,
      // Electron is the UI; never pop the user's web browser on first boot
      XIRYN_NO_BROWSER: "1",
      PATH: augmentedPath(process.env),
    }
    const stdio = ["ignore", "pipe", "pipe"]
    if (launch.kind === "standalone") {
      console.log(`[botdeck-desktop] starting standalone server on ${baseUrl}`)
      ownedProcess = spawn(nodeBinary, [launch.entry], {
        cwd: launch.cwd,
        env: { ...env, HOSTNAME: host, PORT: String(port) },
        stdio,
      })
    } else {
      console.log(`[botdeck-desktop] starting next ${launch.mode} on ${baseUrl}`)
      ownedProcess = spawn(
        nodeBinary,
        [launch.entry, launch.mode, "--hostname", host, "--port", String(port)],
        { cwd: launch.cwd, env, stdio }
      )
    }
    // The key files appear during the first boot, so re-read until both exist
    let secrets = []
    const currentSecrets = () => {
      if (secrets.length < 2) secrets = readSecrets(dataDir)
      return secrets
    }
    const forward = (stream, isStderr) => (chunk) => {
      const text = chunk.toString()
      logs = (logs + text).slice(-20_000)
      const redacted = redactSecrets(text, currentSecrets())
      stream.write(redacted)
      if (typeof onLog !== "function") return
      try {
        if (isStderr) return void onLog("error", redacted)
        const lines = redacted.split("\n").filter((line) => LOG_LINE_RE.test(line))
        if (!lines.length) return
        const kept = lines.join("\n")
        onLog(/error|⨯|unhandled/i.test(kept) ? "error" : "warn", kept)
      } catch {}
    }
    ownedProcess.stdout.on("data", forward(process.stdout, false))
    ownedProcess.stderr.on("data", forward(process.stderr, true))
    // e.g. `spawn node ENOENT` on a Mac without Node: surface it, don't crash
    let spawnError = null
    ownedProcess.once("error", (error) => {
      spawnError = error
    })

    const deadline = Date.now() + timeoutMs
    while (!(await reachable(baseUrl))) {
      if (spawnError) {
        throw new Error(
          `BotDeck server failed to start with ${nodeBinary}: ${spawnError.message}`
        )
      }
      if (ownedProcess.exitCode !== null) {
        throw new Error(`BotDeck server exited with code ${ownedProcess.exitCode}`)
      }
      if (Date.now() > deadline) {
        await stopProcess(ownedProcess)
        throw new Error(`BotDeck server did not become reachable at ${baseUrl}`)
      }
      await sleep(500)
    }
  }

  // The key file is written on first boot, so it may appear just after health
  let unlockUrl = parseUnlockUrl(logs, { baseUrl, key: readBrowserKey(dataDir) })
  for (let i = 0; !unlockUrl && i < 20; i++) {
    await sleep(250)
    unlockUrl = parseUnlockUrl(logs, { baseUrl, key: readBrowserKey(dataDir) })
  }
  if (unlockUrl && !unlockUrl.startsWith(baseUrl)) {
    // Logged with another host alias (localhost vs 127.0.0.1): keep cookies on baseUrl
    const logged = new URL(unlockUrl)
    unlockUrl = `${baseUrl}${logged.pathname}${logged.search}`
  }

  const child = ownedProcess
  return { baseUrl, unlockUrl, ownedProcess: child, stop: () => stopProcess(child) }
}

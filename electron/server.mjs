// Starts (or reuses) the local BotDeck Next.js server for the desktop app and
// works out the unlock link that lets Electron's windows past proxy.ts.
// The raw browser key is never logged: server output is redacted before it is
// forwarded, and the unlock URL is only handed to Electron.

import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const KEY_FILES = ["browser.key", "browser-key"]
const UNLOCK_RE = /https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/unlock\?key=[A-Za-z0-9_-]+/
const KEY_RE = /^[A-Za-z0-9_-]{40,}$/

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

// Electron's own binary would load better-sqlite3 against the wrong ABI, so
// the server runs under a real Node unless we already are one.
function nodeBinary() {
  if (process.env.BOTDECK_NODE) return process.env.BOTDECK_NODE
  return process.versions.electron ? "node" : process.execPath
}

function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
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
  timeoutMs = 120_000,
} = {}) {
  const baseUrl = `http://${host}:${port}`
  const dataDir = path.resolve(cwd, process.env.XIRYN_DATA_DIR || "data")
  let logs = ""
  let ownedProcess = null

  if (!(await reachable(baseUrl))) {
    const mode = nextMode(cwd)
    const nextBin = path.join(cwd, "node_modules", "next", "dist", "bin", "next")
    console.log(`[botdeck-desktop] starting next ${mode} on ${baseUrl}`)
    ownedProcess = spawn(
      nodeBinary(),
      [nextBin, mode, "--hostname", host, "--port", String(port)],
      { cwd, env: { ...process.env, XIRYN_URL: baseUrl }, stdio: ["ignore", "pipe", "pipe"] }
    )
    const forward = (stream) => (chunk) => {
      const text = chunk.toString()
      logs = (logs + text).slice(-20_000)
      stream.write(redactUnlockKey(text))
    }
    ownedProcess.stdout.on("data", forward(process.stdout))
    ownedProcess.stderr.on("data", forward(process.stderr))

    const deadline = Date.now() + timeoutMs
    while (!(await reachable(baseUrl))) {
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

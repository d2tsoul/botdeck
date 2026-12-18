import { execFile, spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { HarnessId } from "@/db/schema"
import { HARNESS_INSTALL_INFO } from "@/lib/harnesses/models"
import {
  clearHarnessBinaryCache,
  isHarnessSimulatedMissing,
  isHarnessSimulatedSignedOut,
} from "@/lib/harnesses/runner"

// Finds the native CLI harnesses (Claude Code `claude`, Antigravity `agy`)
// installed on this computer and the sessions they are running or ran
// recently. Only non-sensitive metadata is returned: never environment
// variables, never transcript contents.

export type { HarnessId }

export const HARNESS_LABELS: Record<HarnessId, string> = {
  claude: "Claude Code",
  agy: "Antigravity",
}
export const HARNESS_ORDER: HarnessId[] = ["claude", "agy"]

const EXEC_TIMEOUT_MS = 1500
// Sessions on disk older than this are not worth listing
const RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
const MAX_RECENT_PER_HARNESS = 20

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type DetectedHarness = {
  id: HarnessId
  label: string
  installed: boolean
  binaryPath: string | null
  version: string | null
}

export type DetectedSession = {
  id: string
  harness: HarnessId
  status: "active" | "recent"
  pid: number | null
  cwd: string | null
  projectName: string | null
  title: string
  updatedAt: string
}

export type ProcessInfo = {
  pid: number
  harness: HarnessId
  sessionId: string | null
  model: string | null
}

/* ───────────────────────────── parsers ──────────────────────────── */

// "claude", "Claude Code", "antigravity", "AGY" → a harness id, else null
export function normalizeHarnessId(id: string | null | undefined): HarnessId | null {
  const value = (id ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "")
  if (value === "claude" || value === "claudecode") return "claude"
  if (value === "agy" || value === "antigravity" || value === "antigravitycli")
    return "agy"
  return null
}

const EXCLUDED_PROCESS = /\b(grep|rg|pgrep)\b|cmux[^\s]*hook|\bhooks?\b|disclaim/i

function harnessOfToken(token: string | undefined): HarnessId | null {
  if (!token) return null
  const base = path.basename(token)
  return base === "claude" || base === "agy" ? base : null
}

function flagValue(args: string[], flags: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    for (const flag of flags) {
      if (arg === flag && args[i + 1] && !args[i + 1].startsWith("-")) return args[i + 1]
      if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1) || null
    }
  }
  return null
}

function argvBeforePrompt(args: string[]): string[] {
  const out: string[] = []
  for (const arg of args) {
    if (
      arg === "-p" ||
      arg.startsWith("-p=") ||
      arg === "--prompt" ||
      arg.startsWith("--prompt=") ||
      arg === "--"
    ) {
      break
    }
    out.push(arg)
  }
  return out
}

// One line of `ps -eo pid,comm,args` → a running harness process, or null
// for anything else (including grep, cmux hooks and disclaimer wrappers).
// Only `comm` and argv tokens prior to `-p`/`--prompt`/`--` are inspected so
// prompt text mentioning grep/rg/hook/disclaim never hides a live session.
export function parseProcessLine(line: string): ProcessInfo | null {
  const match = /^\s*(\d+)\s+(\S+)\s*(.*)$/.exec(line)
  if (!match) return null
  const pid = Number(match[1])
  const comm = match[2]
  const args = match[3].trim().split(/\s+/).filter(Boolean)
  if (!Number.isInteger(pid) || pid <= 0) return null
  const prePromptArgs = argvBeforePrompt(args)
  if (EXCLUDED_PROCESS.test([comm, ...prePromptArgs].join(" "))) return null

  // The binary itself, or a runtime (node, bun) launching it
  const harness =
    harnessOfToken(comm) ??
    harnessOfToken(prePromptArgs[0]) ??
    (prePromptArgs[0] && /^(node|bun|deno)$/.test(path.basename(prePromptArgs[0]))
      ? harnessOfToken(prePromptArgs[1])
      : null)
  if (!harness) return null

  const session = flagValue(prePromptArgs, ["--session-id", "--resume", "-r"])
  return {
    pid,
    harness,
    sessionId: session && UUID.test(session) ? session : null,
    model: flagValue(prePromptArgs, ["--model"]),
  }
}

// Claude Code stores each project's sessions under a directory named after
// its path with "/" (and ".") replaced by "-": "-Users-me-code-app". The
// mapping is lossy, so the cwd is best effort.
export function parseClaudeProjectDirName(
  dirName: string
): { cwd: string; projectName: string } | null {
  if (!dirName.startsWith("-") || dirName.length < 2) return null
  const cwd = dirName.replace(/-/g, "/")
  const projectName = cwd.split("/").filter(Boolean).pop()
  if (!projectName) return null
  return { cwd, projectName }
}

/* ──────────────────────────── commands ──────────────────────────── */

function run(file: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        {
          encoding: "utf8",
          timeout: EXEC_TIMEOUT_MS,
          maxBuffer: 4 * 1024 * 1024,
          // Only PATH (and NODE_ENV): no secrets from this process reach the child
          env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH ?? "" },
        },
        (error, stdout) => resolve(error ? null : stdout)
      )
    } catch {
      resolve(null)
    }
  })
}

function searchDirs(home: string): string[] {
  const fromPath = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)
  const extra = [
    path.join(home, ".local", "bin"),
    "/Applications/cmux.app/Contents/Resources/bin",
    "/opt/homebrew/bin",
  ]
  return [...new Set([...fromPath, ...extra])]
}

function findBinary(name: string, dirs: string[]): string | null {
  for (const dir of dirs) {
    const candidate = path.join(dir, name)
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {
      // not here
    }
  }
  return null
}

export async function detectInstalledHarnesses(
  home: string = os.homedir()
): Promise<DetectedHarness[]> {
  const dirs = searchDirs(home)
  return Promise.all(
    HARNESS_ORDER.map(async (id) => {
      const binaryPath = isHarnessSimulatedMissing(id) ? null : findBinary(id, dirs)
      const output = binaryPath ? await run(binaryPath, ["--version"]) : null
      const version = output?.match(/\d+\.\d+(\.\d+)?[^\s]*/)?.[0] ?? null
      return {
        id,
        label: HARNESS_LABELS[id],
        installed: binaryPath !== null,
        binaryPath,
        version,
      }
    })
  )
}

/* ──────────────────────────── installer ─────────────────────────── */

const INSTALL_TIMEOUT_MS = 180_000
const INSTALL_OUTPUT_LIMIT = 4000
// Only what an installer needs: no secrets from this process reach it
const INSTALL_ENV_KEYS = [
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "TMPDIR",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "SystemRoot",
  "TEMP",
  "TMP",
]

export type HarnessInstallResult = {
  ok: boolean
  harness: HarnessId
  installed: boolean
  binaryPath: string | null
  version: string | null
  output: string
  error: string | null
}

const AUTH_TIMEOUT_MS = 5_000
export const AUTH_CACHE_TTL_MS = 5 * 60 * 1000

export type HarnessAuthStatus = {
  signedIn: boolean
  plan: string | null
}

type AuthCacheEntry = {
  harness: HarnessId
  status: HarnessAuthStatus
  at: number
}

const globalForAuth = globalThis as unknown as {
  __xirynHarnessAuthCache?: Map<string, AuthCacheEntry>
  __xirynHarnessAuthInFlight?: Map<string, Promise<HarnessAuthStatus>>
}

const authCache = () =>
  (globalForAuth.__xirynHarnessAuthCache ??= new Map<string, AuthCacheEntry>())
const authInFlight = () =>
  (globalForAuth.__xirynHarnessAuthInFlight ??= new Map<
    string,
    Promise<HarnessAuthStatus>
  >())

export function clearHarnessAuthCache(harness?: HarnessId): void {
  const cache = authCache()
  const inflight = authInFlight()
  if (!harness) {
    cache.clear()
    inflight.clear()
    return
  }
  for (const [key, entry] of cache) {
    if (entry.harness === harness) cache.delete(key)
  }
  const prefix = `${harness}|`
  for (const key of inflight.keys()) {
    if (key.startsWith(prefix)) inflight.delete(key)
  }
}

const AUTH_ERROR_PATTERN =
  /\b(?:not\s+(?:logged|signed)\s+in|unauthenticated|authentication\s+(?:failed|required|expired)|invalid\s+(?:api\s+key|token|credentials)|please\s+(?:log|sign)\s+in|login\s+required)\b/i

export function isHarnessAuthError(message: string | null | undefined): boolean {
  return Boolean(message && AUTH_ERROR_PATTERN.test(message))
}

export function installEnv(home: string = os.homedir()): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: process.env.NODE_ENV }
  for (const key of INSTALL_ENV_KEYS) {
    if (process.env[key] !== undefined) env[key] = process.env[key]
  }
  env.PATH = [
    path.join(home, ".local", "bin"),
    ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ]
    .filter((dir, i, all) => all.indexOf(dir) === i)
    .join(path.delimiter)
  return env
}

// Checks whether a native CLI harness is signed in. Only non-sensitive fields
// are read: never email, tokens, or raw CLI output. Positive results are cached
// in memory so turns don't spawn an auth subprocess on every message.
export async function harnessAuthStatus(
  harness: HarnessId,
  options?: {
    home?: string
    timeoutMs?: number
    binaryPath?: string | null
    fresh?: boolean
  }
): Promise<HarnessAuthStatus> {
  const signedOut: HarnessAuthStatus = { signedIn: false, plan: null }
  if (isHarnessSimulatedMissing(harness) || isHarnessSimulatedSignedOut(harness)) {
    return signedOut
  }
  const home = options?.home ?? os.homedir()
  const binary =
    options?.binaryPath !== undefined
      ? options.binaryPath
      : findBinary(harness, searchDirs(home))
  if (!binary) return signedOut

  const cacheKey = `${harness}|${home}|${binary}`
  const cache = authCache()
  const now = Date.now()
  if (!options?.fresh) {
    const cached = cache.get(cacheKey)
    if (cached && now - cached.at < AUTH_CACHE_TTL_MS) {
      return cached.status
    }
    const existing = authInFlight().get(cacheKey)
    if (existing) return existing
  }

  const timeout = Math.min(options?.timeoutMs ?? AUTH_TIMEOUT_MS, 10_000)
  const args = harness === "claude" ? ["auth", "status", "--json"] : ["login", "--status"]

  const probe = new Promise<HarnessAuthStatus>((resolve) => {
    try {
      execFile(
        binary,
        args,
        {
          encoding: "utf8",
          timeout,
          maxBuffer: 1024 * 1024,
          env: installEnv(home),
          windowsHide: true,
        },
        (error, stdout) => {
          if (error) {
            resolve(signedOut)
            return
          }
          if (harness === "agy") {
            resolve({ signedIn: true, plan: null })
            return
          }
          try {
            const parsed = JSON.parse(stdout) as {
              loggedIn?: unknown
              subscriptionType?: unknown
            }
            if (!parsed || typeof parsed !== "object") {
              resolve(signedOut)
              return
            }
            const signedIn = parsed.loggedIn === true
            const rawPlan =
              signedIn && typeof parsed.subscriptionType === "string"
                ? parsed.subscriptionType.trim()
                : ""
            resolve({ signedIn, plan: rawPlan || null })
          } catch {
            resolve(signedOut)
          }
        }
      )
    } catch {
      resolve(signedOut)
    }
  }).then((status) => {
    if (authInFlight().get(cacheKey) === probe) {
      authInFlight().delete(cacheKey)
    }
    if (status.signedIn) {
      cache.set(cacheKey, { harness, status, at: Date.now() })
    } else {
      cache.delete(cacheKey)
    }
    return status
  })

  authInFlight().set(cacheKey, probe)
  return probe
}

// Runs the official installer of an allowlisted CLI (never user-supplied
// commands), then re-detects it so callers see the fresh binary and version
export async function installHarnessCli(
  harness: HarnessId,
  home: string = os.homedir()
): Promise<HarnessInstallResult> {
  if (harness !== "claude" && harness !== "agy") {
    throw new Error(`Unsupported harness: ${String(harness)}`)
  }
  const info = HARNESS_INSTALL_INFO[harness]
  const [file, args] =
    process.platform === "win32"
      ? ["powershell.exe", ["-NoProfile", "-Command", info.commandWindows]]
      : ["/bin/bash", ["-lc", info.commandMacLinux]]

  const { output, error } = await new Promise<{ output: string; error: string | null }>(
    (resolve) => {
      let output = ""
      let settled = false
      const append = (chunk: Buffer) => {
        output = (output + chunk.toString("utf8")).slice(-INSTALL_OUTPUT_LIMIT)
      }
      const finish = (error: string | null) => {
        if (settled) return
        settled = true
        resolve({ output, error })
      }
      try {
        const child = spawn(file, args, {
          env: installEnv(home),
          cwd: home,
          stdio: ["ignore", "pipe", "pipe"],
          timeout: INSTALL_TIMEOUT_MS,
          killSignal: "SIGKILL",
          windowsHide: true,
        })
        child.stdout?.on("data", append)
        child.stderr?.on("data", append)
        child.on("error", (err) => finish(err.message))
        child.on("close", (code, signal) =>
          finish(
            code === 0
              ? null
              : signal
                ? `${info.name} installer stopped (${signal}); it may have timed out after ${INSTALL_TIMEOUT_MS / 1000}s`
                : `${info.name} installer exited with code ${code}`
          )
        )
      } catch (err) {
        finish(err instanceof Error ? err.message : String(err))
      }
    }
  )

  clearHarnessBinaryCache()
  const detected = (await detectInstalledHarnesses(home)).find((h) => h.id === harness)
  const installed = detected?.installed ?? false
  return {
    ok: !error && installed,
    harness,
    installed,
    binaryPath: detected?.binaryPath ?? null,
    version: detected?.version ?? null,
    output: output.trim(),
    error:
      error ??
      (installed ? null : `${info.name} installed but \`${info.binary}\` was not found`),
  }
}

async function processCwd(pid: number): Promise<string | null> {
  const output = await run("lsof", ["-p", String(pid), "-a", "-d", "cwd", "-Fn"])
  const line = output?.split("\n").find((l) => l.startsWith("n/"))
  return line ? line.slice(1) : null
}

function listDir(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

function mtime(file: string): number | null {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return null
  }
}

function newest(sessions: DetectedSession[]): DetectedSession[] {
  return sessions
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_RECENT_PER_HARNESS)
}

// Recent sessions on disk: file names and times only, never their contents
export function listRecentSessions(
  home: string = os.homedir(),
  now: number = Date.now()
): DetectedSession[] {
  const claude: DetectedSession[] = []
  const projectsDir = path.join(home, ".claude", "projects")
  for (const project of listDir(projectsDir)) {
    if (!project.isDirectory()) continue
    const parsed = parseClaudeProjectDirName(project.name)
    for (const file of listDir(path.join(projectsDir, project.name))) {
      if (!file.isFile() || !file.name.endsWith(".jsonl")) continue
      const id = file.name.slice(0, -".jsonl".length)
      const time = mtime(path.join(projectsDir, project.name, file.name))
      if (!UUID.test(id) || time === null || now - time > RECENT_WINDOW_MS) continue
      claude.push({
        id,
        harness: "claude",
        status: "recent",
        pid: null,
        cwd: parsed?.cwd ?? null,
        projectName: parsed?.projectName ?? null,
        title: `Claude Code · ${parsed?.projectName ?? "session"}`,
        updatedAt: new Date(time).toISOString(),
      })
    }
  }

  const agy: DetectedSession[] = []
  const brainDir = path.join(home, ".gemini", "antigravity-cli", "brain")
  for (const entry of listDir(brainDir)) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue
    const time = mtime(path.join(brainDir, entry.name))
    if (time === null || now - time > RECENT_WINDOW_MS) continue
    agy.push({
      id: entry.name,
      harness: "agy",
      status: "recent",
      pid: null,
      cwd: null,
      projectName: null,
      title: `Antigravity · ${entry.name.slice(0, 8)}`,
      updatedAt: new Date(time).toISOString(),
    })
  }

  return [...newest(claude), ...newest(agy)]
}

// Running harness processes plus recent sessions on disk. A running process
// with a known session id replaces the matching session on disk.
export async function detectActiveSessions(
  home: string = os.homedir()
): Promise<DetectedSession[]> {
  const now = Date.now()
  const output = await run("ps", ["-eo", "pid,comm,args"])
  const processes = (output ?? "")
    .split("\n")
    .slice(1)
    .map(parseProcessLine)
    .filter((p): p is ProcessInfo => p !== null && p.pid !== process.pid)

  const active = await Promise.all(
    processes.map(async (proc): Promise<DetectedSession> => {
      const cwd = await processCwd(proc.pid)
      const projectName = cwd ? path.basename(cwd) || null : null
      return {
        id: proc.sessionId ?? `pid-${proc.pid}`,
        harness: proc.harness,
        status: "active",
        pid: proc.pid,
        cwd,
        projectName,
        title: `${HARNESS_LABELS[proc.harness]} · ${projectName ?? `pid ${proc.pid}`}`,
        updatedAt: new Date(now).toISOString(),
      }
    })
  )

  const activeIds = new Set(active.map((s) => s.id))
  const recent = listRecentSessions(home, now).filter((s) => !activeIds.has(s.id))
  return [...active, ...recent]
}

// The harness new workers use: Claude Code when installed, else whichever is
export function pickDefaultHarness(harnesses: DetectedHarness[]): HarnessId {
  return harnesses.find((h) => h.installed)?.id ?? "claude"
}

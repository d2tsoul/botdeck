import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { HarnessId } from "@/db/schema"

// Runs one agent turn through a native CLI harness (Claude Code `claude`,
// Antigravity `agy`) in non-interactive mode, streaming its NDJSON output.

export type HarnessSpec = { harness: HarnessId; model?: string }

export type HarnessStreamEvent =
  | { type: "session"; sessionId: string }
  | { type: "text"; delta: string }
  | { type: "result"; text: string; sessionId: string | null }
  | { type: "error"; message: string }

const HARNESS_PREFIX = "harness:"

/* ───────────────────────────── helpers ──────────────────────────── */

// "harness:claude", "harness:agy/gemini-3-pro" → { harness, model }, else null
export function parseHarnessSpec(spec: string | null | undefined): HarnessSpec | null {
  const value = spec?.trim() ?? ""
  if (!value.toLowerCase().startsWith(HARNESS_PREFIX)) return null
  const rest = value.slice(HARNESS_PREFIX.length)
  const slash = rest.indexOf("/")
  const id = (slash === -1 ? rest : rest.slice(0, slash)).trim().toLowerCase()
  if (id !== "claude" && id !== "agy") return null
  const model = slash === -1 ? "" : rest.slice(slash + 1).trim()
  return model ? { harness: id, model } : { harness: id }
}

export function harnessSpecString({ harness, model }: HarnessSpec): string {
  return `${HARNESS_PREFIX}${harness}${model ? `/${model}` : ""}`
}

export type HarnessArgsInput = {
  harness: HarnessId
  prompt: string
  systemPrompt?: string | null
  externalSessionId?: string | null
  model?: string | null
}

// Non-interactive args. Passed straight to spawn (no shell), and the prompt
// goes after `--` so text starting with "-" is never read as a flag.
export function buildHarnessArgs({
  harness,
  prompt,
  systemPrompt,
  externalSessionId,
  model,
}: HarnessArgsInput): string[] {
  const args = ["-p", "--output-format", "stream-json"]
  if (harness === "claude") args.push("--verbose")
  if (externalSessionId) args.push("--resume", externalSessionId)
  if (model) args.push("--model", model)
  if (harness === "claude" && systemPrompt?.trim())
    args.push("--append-system-prompt", systemPrompt.trim())
  args.push("--", prompt)
  return args
}

type Json = Record<string, unknown>

const str = (value: unknown) => (typeof value === "string" ? value : null)

function sessionOf(event: Json): string | null {
  return str(event.session_id) ?? str(event.sessionId)
}

function textOfContent(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .flatMap((block) =>
      block && typeof block === "object" && (block as Json).type === "text"
        ? [str((block as Json).text) ?? ""]
        : []
    )
    .join("")
}

function errorMessageOf(value: unknown): string | null {
  if (typeof value === "string") return value
  if (value && typeof value === "object") return str((value as Json).message)
  return null
}

// One NDJSON line → the events BotDeck cares about. Unknown and malformed
// lines (tool calls, stats, stray log output) yield nothing.
export function parseHarnessStreamLine(
  harness: HarnessId,
  line: string
): HarnessStreamEvent[] {
  const trimmed = line.trim()
  if (!trimmed.startsWith("{")) return []
  let event: Json
  try {
    event = JSON.parse(trimmed) as Json
  } catch {
    return []
  }
  if (!event || typeof event !== "object") return []
  const sessionId = sessionOf(event)

  switch (event.type) {
    // claude: {"type":"system","subtype":"init","session_id":…}
    // agy:    {"type":"init","session_id":…,"model":…}
    case "system":
    case "init":
      return sessionId ? [{ type: "session", sessionId }] : []

    // claude: {"type":"assistant","message":{"content":[{"type":"text",…}]}}
    case "assistant": {
      const message = event.message as Json | undefined
      const delta = textOfContent(message?.content)
      return delta ? [{ type: "text", delta }] : []
    }

    // agy: {"type":"message","role":"assistant","content":"…","delta":true}
    case "message": {
      if (event.role !== "assistant") return []
      const delta = textOfContent(event.content)
      return delta ? [{ type: "text", delta }] : []
    }

    // claude: {"type":"result","subtype":"success","is_error":false,"result":…}
    // agy:    {"type":"result","status":"success"|"error","error":{…}}
    case "result": {
      const failed =
        event.is_error === true ||
        event.status === "error" ||
        (typeof event.subtype === "string" && event.subtype.startsWith("error"))
      if (failed) {
        const message =
          errorMessageOf(event.error) ??
          str(event.result) ??
          `${harness} ended with ${str(event.subtype) ?? "an error"}`
        return [{ type: "error", message }]
      }
      return [{ type: "result", text: str(event.result) ?? "", sessionId }]
    }

    case "error":
      return [
        {
          type: "error",
          message:
            errorMessageOf(event.error) ?? str(event.message) ?? `${harness} failed`,
        },
      ]

    default:
      return []
  }
}

/* ───────────────────────────── binaries ─────────────────────────── */

const BINARY_TTL_MS = 60_000
const binaryCache = new Map<HarnessId, { path: string | null; at: number }>()

function candidateDirs(): string[] {
  const home = os.homedir()
  return [
    ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean),
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".bun", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ]
}

function isExecutable(file: string) {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

// Sync and cached, so page loads can ask without spawning anything
export function findHarnessBinary(harness: HarnessId): string | null {
  const cached = binaryCache.get(harness)
  if (cached && Date.now() - cached.at < BINARY_TTL_MS) return cached.path
  const names =
    process.platform === "win32" ? [`${harness}.cmd`, `${harness}.exe`] : [harness]
  let found: string | null = null
  for (const dir of candidateDirs()) {
    found = names.map((name) => path.join(dir, name)).find(isExecutable) ?? null
    if (found) break
  }
  binaryCache.set(harness, { path: found, at: Date.now() })
  return found
}

export function harnessAvailability(): Record<HarnessId, boolean> {
  return { claude: !!findHarnessBinary("claude"), agy: !!findHarnessBinary("agy") }
}

// The harness to fall back to without a BYOK key: claude first, then agy
export function pickInstalledHarness(): HarnessId | null {
  const available = harnessAvailability()
  return available.claude ? "claude" : available.agy ? "agy" : null
}

/* ───────────────────────────── running ──────────────────────────── */

export type HarnessTurnInput = HarnessArgsInput & {
  cwd?: string | null
  signal?: AbortSignal
  binaryPath?: string | null
  onText?: (delta: string) => void
  onSessionId?: (sessionId: string) => void
}

export type HarnessTurnResult = {
  text: string
  sessionId: string | null
  exitCode: number
  error: string | null
}

export function runHarnessTurn(input: HarnessTurnInput): Promise<HarnessTurnResult> {
  const { harness, cwd, signal, onText, onSessionId } = input
  const binary = input.binaryPath ?? findHarnessBinary(harness)
  if (!binary) {
    return Promise.reject(new Error(`The \`${harness}\` CLI isn't installed.`))
  }
  if (signal?.aborted) {
    return Promise.resolve({ text: "", sessionId: null, exitCode: 130, error: null })
  }

  return new Promise((resolve, reject) => {
    const child = spawn(binary, buildHarnessArgs(input), {
      cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })

    let text = ""
    let resultText = ""
    let sessionId: string | null = null
    let error: string | null = null
    let stderr = ""
    let buffer = ""

    const setSession = (id: string | null) => {
      if (!id || id === sessionId) return
      sessionId = id
      onSessionId?.(id)
    }
    const handle = (line: string) => {
      for (const event of parseHarnessStreamLine(harness, line)) {
        if (event.type === "session") setSession(event.sessionId)
        else if (event.type === "text") {
          // claude sends whole messages, one per step: keep them apart
          const delta = harness === "claude" && text ? `\n\n${event.delta}` : event.delta
          text += delta
          onText?.(delta)
        } else if (event.type === "result") {
          resultText = event.text
          setSession(event.sessionId)
        } else error = event.message
      }
    }

    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk
      let newline: number
      while ((newline = buffer.indexOf("\n")) !== -1) {
        handle(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
      }
    })
    child.stderr.setEncoding("utf8")
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000)
    })

    const abort = () => child.kill("SIGTERM")
    signal?.addEventListener("abort", abort, { once: true })

    child.on("error", (err) => {
      signal?.removeEventListener("abort", abort)
      reject(err)
    })
    child.on("close", (code) => {
      signal?.removeEventListener("abort", abort)
      if (buffer) handle(buffer)
      // Nothing streamed (or only the final result): show the result
      if (!text && resultText) {
        text = resultText
        onText?.(resultText)
      }
      const exitCode = code ?? (signal?.aborted ? 130 : 1)
      if (exitCode !== 0 && !error && !signal?.aborted)
        error = stderr.trim() || `${harness} exited with code ${exitCode}`
      resolve({ text, sessionId, exitCode, error })
    })
  })
}

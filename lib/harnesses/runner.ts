import { execFile, spawn, type ChildProcessByStdio } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Readable, Writable } from "node:stream"

import type { ClaudePermissionMode, HarnessId } from "@/db/schema"
import {
  isEffortLevel,
  resolveAgyModelForEffort,
  type EffortLevel,
} from "@/lib/harnesses/models"
import {
  parseClaudeUsage,
  sumHarnessUsage,
  type HarnessUsage,
} from "@/lib/harnesses/usage"

// Runs one agent turn through a native CLI harness (Claude Code `claude`,
// Antigravity `agy`) in non-interactive mode, streaming its NDJSON output.

export type HarnessSpec = { harness: HarnessId; model?: string }

export type HarnessStreamEvent =
  | { type: "session"; sessionId: string }
  | { type: "text"; delta: string }
  // claude (`--include-partial-messages`): live token delta from stream_event
  | { type: "text-delta"; delta: string }
  // claude: a tool_use block in an assistant line
  | { type: "tool"; name: string }
  // claude (`--include-partial-messages`): a tool_use block starting live
  | { type: "tool-start"; name: string }
  // claude (`--include-partial-messages`): end of a streamed block or message
  | { type: "step-end" }
  // claude: the turn's tokens, cost and context, when it reports them
  | { type: "result"; text: string; sessionId: string | null; usage?: HarnessUsage }
  | { type: "error"; message: string; usage?: HarnessUsage }
  // A file a tool wrote, e.g. agy's `generate_image` (Nano Banana)
  | { type: "image"; path: string }
  // An image tool (agy's `image-generator` subagent / `generate_image`) started
  | { type: "image-start"; prompt?: string }
  // claude (`--replay-user-messages`): a user message it took in from stdin
  | { type: "user-echo"; text: string }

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
  // claude only: pass --fork-session alongside --resume so a side reply
  // branches from the main session without writing back to it
  forkSession?: boolean
  model?: string | null
  effort?: EffortLevel | null
  // claude only; agy always runs in its own auto mode
  permissionMode?: ClaudePermissionMode | null
  // claude only: optional path to a JSON file passed via `--mcp-config`
  mcpConfigPath?: string | null
  // Pictures on the person's message, as absolute paths
  images?: HarnessImage[]
  // agy only: run in persistent stream-json stdin mode (one NDJSON message per
  // turn) so the process stays warm across turns without cold-spawning
  streamInput?: boolean
}

export type HarnessImage = { path: string; mediaType: string }

// The `--permission-mode` value for a bot's setting. Only `auto` and
// `acceptEdits` pass a flag; `default` (Ask), null and anything unknown add
// none, so no input can ever ask claude to bypass its permission checks
type ClaudePermissionFlag = "auto" | "acceptEdits"
export function claudePermissionFlag(mode: unknown): ClaudePermissionFlag | null {
  return mode === "auto" || mode === "acceptEdits" ? mode : null
}

// The model each harness runs on when the spec names none
export const DEFAULT_HARNESS_MODELS: Record<HarnessId, string> = {
  claude: "claude-opus-5-5",
  agy: "gemini-4-neon-medium",
}
export const DEFAULT_CLAUDE_EFFORT = "medium"

// Non-interactive args, passed straight to spawn (no shell).
// claude: the prompt goes after `--` so text starting with "-" is never a flag.
// agy:    the prompt is the value of `-p`, so it comes last, right after it;
//         agy has no system-prompt flag, so the system prompt leads the prompt.
export function buildHarnessArgs({
  harness,
  prompt,
  systemPrompt,
  externalSessionId,
  forkSession,
  model,
  effort,
  permissionMode,
  mcpConfigPath,
  images,
  streamInput,
}: HarnessArgsInput): string[] {
  const resolvedModel = model?.trim() || DEFAULT_HARNESS_MODELS[harness]
  const system = systemPrompt?.trim()
  if (harness === "agy") {
    if (streamInput) {
      const args = [
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--mode",
        "auto",
        "--dangerously-skip-permissions",
      ]
      if (externalSessionId) args.push("--resume", externalSessionId)
      args.push("--model", resolveAgyModelForEffort(resolvedModel, effort))
      return args
    }
    const args = [
      "--output-format",
      "stream-json",
      "--mode",
      "auto",
      "--dangerously-skip-permissions",
    ]
    if (externalSessionId) args.push("--resume", externalSessionId)
    args.push("--model", resolveAgyModelForEffort(resolvedModel, effort))
    const fullPrompt = system ? `<system>\n${system}\n</system>\n\n${prompt}` : prompt
    // agy reads pictures from disk, so it gets their paths after the prompt
    const attached = (images ?? []).map((image) => `\nAttached image: ${image.path}`)
    args.push("-p", fullPrompt + attached.join(""))
    return args
  }
  // The prompt goes in on stdin as stream-json (never as an argument, so a
  // prompt starting with `-` can't be read as a flag), and steering can
  // follow it in the same session. Each stdin message is echoed back once
  // claude takes it in, which is when a steer counts as read.
  // `--include-partial-messages` streams live token & tool_use deltas instead
  // of buffering an entire step.
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--input-format",
    "stream-json",
    "--replay-user-messages",
  ]
  const permission = claudePermissionFlag(permissionMode)
  if (permission) args.push("--permission-mode", permission)
  if (externalSessionId) {
    args.push("--resume", externalSessionId)
    if (forkSession) args.push("--fork-session")
  }
  args.push(
    "--model",
    resolvedModel,
    "--effort",
    effort && isEffortLevel(effort) ? effort : DEFAULT_CLAUDE_EFFORT
  )
  if (system) args.push("--append-system-prompt", system)
  const mcpConfig = mcpConfigPath?.trim()
  if (mcpConfig) args.push("--mcp-config", mcpConfig)
  return args
}

// One user message for agy's persistent stream-json stdin mode
export function agyStreamInputLine(
  content: string,
  images?: HarnessImage[],
  systemPrompt?: string | null
) {
  const system = systemPrompt?.trim()
  const fullPrompt = system ? `<system>\n${system}\n</system>\n\n${content}` : content
  const attached = (images ?? [])
    .map((image) => `\nAttached image: ${image.path}`)
    .join("")
  return `${JSON.stringify({
    event: "user",
    message: { content: fullPrompt + attached },
  })}\n`
}

// One user message for claude's stream-json input; pictures go in as base64
// image blocks after the text
export function streamInputLine(content: string, images?: HarnessImage[]) {
  const blocks = images?.length
    ? [
        ...(content ? [{ type: "text", text: content }] : []),
        ...images.map((image) => ({
          type: "image",
          source: {
            type: "base64",
            media_type: image.mediaType,
            data: fs.readFileSync(image.path).toString("base64"),
          },
        })),
      ]
    : content
  return `${JSON.stringify({
    type: "user",
    message: { role: "user", content: blocks },
    parent_tool_use_id: null,
    session_id: "",
  })}\n`
}

type Json = Record<string, unknown>

const str = (value: unknown) => (typeof value === "string" ? value : null)

function sessionOf(event: Json): string | null {
  return str(event.session_id) ?? str(event.sessionId) ?? str(event.conversation_id)
}

const IMAGE_PATH =
  /(?:^|[\s"'(`=:<[])(?:file:\/\/)?((?:\/|[A-Za-z]:\\)[^\s"'()`<>\]]+\.(?:png|jpe?g|webp|gif))/gi
const IMAGE_TOOL = /image[-_]?generat(?:or|ion)|generate_image|nano.?banana/i
const IMAGE_FILE = /\.(?:png|jpe?g|webp|gif)$/i
// `![alt](target)` and `[name](target)`, target optionally <wrapped> / titled
const MD_IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
const MD_LINK = /(?<!!)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
const FILE_URL = /file:\/\/[^\s"'()<>\]]+\.(?:png|jpe?g|webp|gif)/gi

// `file:///Users/a.png` → `/Users/a.png` (percent-escapes decoded)
export function stripFileUrl(value: string): string {
  if (!/^file:\/\//i.test(value)) return value
  const rest = value.slice("file://".length)
  try {
    return decodeURI(rest)
  } catch {
    return rest
  }
}

// Absolute image paths in a string, bare or as `file://` URLs
function imagePathsInText(text: string, found: Set<string>): Set<string> {
  for (const match of text.matchAll(IMAGE_PATH)) found.add(stripFileUrl(match[1]))
  return found
}

// Local image files the reply text points at: `![…](/abs/x.png)` and
// `file:///abs/x.png`, plus (when an image tool ran) bare absolute paths
export function localImageRefs(text: string, anyPath = false): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(MD_IMAGE)) {
    const target = stripFileUrl(match[2])
    if (path.isAbsolute(target) && IMAGE_FILE.test(target)) found.add(target)
  }
  for (const match of text.matchAll(FILE_URL)) found.add(stripFileUrl(match[0]))
  if (anyPath) imagePathsInText(text, found)
  return [...found]
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// Drops raw local image markdown the UI already shows as an <ImageCard>:
// `![alt](/abs/x.png)`, `[name](file:///abs/x.png)` and a bare
// `file:///abs/x.png` go, so the markdown renderer never prints "Image not
// available" or "[blocked]"; so do "Saved at x.png." boilerplate and lines
// holding only a captured file's name
export function sanitizeLocalImageMarkdown(
  text: string,
  capturedPaths: ReadonlySet<string>
): string {
  if (!capturedPaths.size) return text
  const captured = (target: string) => capturedPaths.has(stripFileUrl(target))
  const names = [...new Set([...capturedPaths].map((file) => path.basename(file)))]
    .filter(Boolean)
    .map(escapeRegExp)
    .join("|")
  const quoted = String.raw`[\`"']?(?:${names})[\`"']?`
  // "Saved at x.png." / "Image saved to x.png" / "Saved at ." (link removed)
  const savedAt = new RegExp(
    String.raw`(?:\b(?:image|file)\s+)?\bsaved\s+(?:at|to)\s*(?:${quoted}\s*[.!]?|[.!]|$)`,
    "gim"
  )
  const nameLine = new RegExp(String.raw`^[ \t]*${quoted}[.!,;:]?[ \t]*$`, "gim")
  const out = text
    .replace(MD_IMAGE, (whole, _alt: string, target: string) =>
      captured(target) ? "" : whole
    )
    .replace(MD_LINK, (whole, _name: string, target: string) =>
      captured(target) ? "" : whole
    )
    .replace(FILE_URL, (whole) => (captured(whole) ? "" : whole))
    .replace(savedAt, "")
    .replace(nameLine, "")
  if (out === text) return text
  return out
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

// The reply a harness turn saves: once an image tool starts, the narration
// before it ("generating now…") is dropped and only the cleaned text written
// after it is kept (`postImage` is null when no image tool ran)
export function cleanHarnessImageReply(
  preImage: string,
  postImage: string | null,
  capturedSources: ReadonlySet<string>
): string {
  return sanitizeLocalImageMarkdown(postImage ?? preImage, capturedSources).trim()
}

// Absolute image paths in any string of an event, except the reply text
function imagePathsOf(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    imagePathsInText(value, found)
  } else if (Array.isArray(value)) {
    for (const item of value) imagePathsOf(item, found)
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key !== "text_delta" && key !== "response") imagePathsOf(item, found)
    }
  }
  return found
}

// Images only from steps that ran the image tool, so a path the agent
// merely mentions or reads is never shown as something it made
function generatedImages(step: unknown): HarnessStreamEvent[] {
  if (!step || !IMAGE_TOOL.test(JSON.stringify(step))) return []
  return [...imagePathsOf(step)].map((path) => ({ type: "image" as const, path }))
}

// agy's image tool starting, e.g. `invoke_subagent` of an `image-generator`
function imageStartOf(step: Json): HarnessStreamEvent[] {
  if (step.state !== "ACTIVE" || step.step_type === "agent_response") return []
  const info = (step.subagent_info ?? {}) as Json
  const subagents = Array.isArray(info.subagents) ? (info.subagents as Json[]) : []
  const subagent = subagents.find((item) => IMAGE_TOOL.test(str(item?.type_name) ?? ""))
  const call = (step.tool_call ?? {}) as Json
  if (!subagent && !IMAGE_TOOL.test(str(step.tool_name) ?? str(call.name) ?? ""))
    return []
  const args = (call.args ?? {}) as Json
  const prompt = str(subagent?.initial_prompt) ?? str(args.prompt)
  return [prompt ? { type: "image-start", prompt } : { type: "image-start" }]
}

// agy ≥ 1.5: {"event":"init"|"step_update"|"result"|"error", …}
function parseAgyEvent(event: Json): HarnessStreamEvent[] {
  switch (event.event) {
    case "init": {
      const sessionId = sessionOf(event)
      return sessionId ? [{ type: "session", sessionId }] : []
    }
    case "step_update": {
      const step = (event.step_update ?? {}) as Json
      const out: HarnessStreamEvent[] = []
      const delta = str(step.text_delta)
      if (delta && (step.step_type === undefined || step.step_type === "agent_response"))
        out.push({ type: "text", delta })
      const stepError = errorMessageOf(step.error)
      if (step.state === "ERROR" && stepError && !IMAGE_TOOL.test(JSON.stringify(step)))
        return [...out, { type: "error", message: stepError }]
      const imageStarts = imageStartOf(step)
      if (
        step.state === "ACTIVE" &&
        step.step_type !== "agent_response" &&
        imageStarts.length === 0
      ) {
        const call = (step.tool_call ?? {}) as Json
        const toolName = str(step.tool_name) ?? str(call.name)
        if (toolName === "run_workflow" || toolName === "invoke_subagent") {
          out.push({ type: "tool", name: toolName })
        }
      }
      return [...out, ...imageStarts, ...generatedImages(step)]
    }
    case "result": {
      const result = (event.result ?? {}) as Json
      const status = str(result.status)?.toUpperCase()
      const images = generatedImages(result)
      if (status && status !== "SUCCESS") {
        const message =
          errorMessageOf(result.error) ??
          str(result.response) ??
          `agy ended with ${status.toLowerCase()}`
        return [...images, { type: "error", message }]
      }
      return [
        ...images,
        {
          type: "result",
          text: str(result.response) ?? "",
          sessionId: sessionOf(result),
        },
      ]
    }
    case "error": {
      const nested = (event.error ?? {}) as Json
      return [
        {
          type: "error",
          message: errorMessageOf(event.error) ?? str(nested.error) ?? "agy failed",
        },
      ]
    }
    default:
      return []
  }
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
  line: string,
  // claude: the model the turn ran on, to find its context window
  model?: string | null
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
  if (typeof event.event === "string") return parseAgyEvent(event)
  const sessionId = sessionOf(event)

  switch (event.type) {
    // claude: {"type":"system","subtype":"init","session_id":…}
    // agy:    {"type":"init","session_id":…,"model":…}
    case "system":
    case "init":
      return sessionId ? [{ type: "session", sessionId }] : []

    // claude: {"type":"user","message":{"content":"…"}}, a stdin message
    // echoed back; tool results come as user lines too and are skipped
    case "user": {
      if (harness !== "claude") return []
      const content = (event.message as Json | undefined)?.content
      if (typeof content === "string") return [{ type: "user-echo", text: content }]
      if (!Array.isArray(content)) return []
      const types = content.map((block) => (block as Json | null)?.type)
      if (!types.includes("text") || types.includes("tool_result")) return []
      return [{ type: "user-echo", text: textOfContent(content) }]
    }

    // claude (`--include-partial-messages`): live Anthropic stream events
    case "stream_event": {
      if (harness !== "claude") return []
      const inner = event.event as Json | undefined
      if (!inner || typeof inner !== "object") return []
      if (inner.type === "content_block_delta") {
        const deltaObj = inner.delta as Json | undefined
        if (deltaObj?.type === "text_delta") {
          const delta = str(deltaObj.text)
          return delta ? [{ type: "text-delta", delta }] : []
        }
        return []
      }
      if (inner.type === "content_block_start") {
        const block = inner.content_block as Json | undefined
        if (block?.type === "tool_use") {
          const name = str(block.name)?.trim()
          return name ? [{ type: "tool-start", name }] : []
        }
        return []
      }
      if (inner.type === "content_block_stop" || inner.type === "message_stop") {
        return [{ type: "step-end" }]
      }
      return []
    }

    // claude: {"type":"assistant","message":{"content":[{"type":"text",…},{"type":"tool_use","name":…}]}}
    case "assistant": {
      const message = event.message as Json | undefined
      const content = message?.content
      const out: HarnessStreamEvent[] = []
      const delta = textOfContent(content)
      if (delta) out.push({ type: "text", delta })
      if (harness === "claude" && Array.isArray(content)) {
        for (const block of content) {
          if (block && typeof block === "object" && (block as Json).type === "tool_use") {
            const name = str((block as Json).name)?.trim()
            if (name) out.push({ type: "tool", name })
          }
        }
      }
      return out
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
      const reported = harness === "claude" ? parseClaudeUsage(event, model) : null
      const usage = reported ? { usage: reported } : {}
      const failed =
        event.is_error === true ||
        event.status === "error" ||
        (typeof event.subtype === "string" && event.subtype.startsWith("error"))
      if (failed) {
        const message =
          errorMessageOf(event.error) ??
          str(event.result) ??
          `${harness} ended with ${str(event.subtype) ?? "an error"}`
        return [{ type: "error", message, ...usage }]
      }
      return [{ type: "result", text: str(event.result) ?? "", sessionId, ...usage }]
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
    "/Applications/cmux.app/Contents/Resources/bin",
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ]
}

// Forgets found binaries and cached capabilities/auth, e.g. right after a CLI was installed
export function clearHarnessBinaryCache(): void {
  binaryCache.clear()
  agyStreamInputCache.clear()
  const g = globalThis as unknown as {
    __xirynHarnessAuthCache?: Map<unknown, unknown>
    __xirynHarnessAuthInFlight?: Map<unknown, unknown>
  }
  g.__xirynHarnessAuthCache?.clear()
  g.__xirynHarnessAuthInFlight?.clear()
}

function isHarnessInEnvList(envValue: string | undefined, harness: HarnessId): boolean {
  return (envValue ?? "").split(",").some((id) => id.trim().toLowerCase() === harness)
}

// Harness ids listed in GHOST_SIMULATE_MISSING_HARNESSES ("agy", "claude,agy")
// are reported as not installed, to test the missing-CLI flow
export function isHarnessSimulatedMissing(harness: HarnessId): boolean {
  return isHarnessInEnvList(process.env.GHOST_SIMULATE_MISSING_HARNESSES, harness)
}

// Harness ids listed in GHOST_SIMULATE_SIGNED_OUT_HARNESSES ("claude", "claude,agy")
// are reported as signed out, to test the sign-in flow
export function isHarnessSimulatedSignedOut(harness: HarnessId): boolean {
  return isHarnessInEnvList(process.env.GHOST_SIMULATE_SIGNED_OUT_HARNESSES, harness)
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
  if (isHarnessSimulatedMissing(harness)) return null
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

/* ─────────────────────────── permissions ──────────────────────────── */

// The choices on the `--permission-mode` line of `claude --help`, e.g.
// `(choices: "acceptEdits", "auto", …)`, which may wrap over several lines
export function parsePermissionModes(helpText: string): string[] {
  const start = helpText.indexOf("--permission-mode")
  if (start === -1) return []
  const rest = helpText.slice(start)
  const open = rest.indexOf("(choices:")
  // The choices belong to this option, not one listed after it
  const nextOption = rest.slice(1).search(/\n\s*-/)
  if (open === -1 || (nextOption !== -1 && open > nextOption + 1)) return []
  const close = rest.indexOf(")", open)
  const choices = rest.slice(open, close === -1 ? undefined : close)
  return [...choices.matchAll(/"([^"]+)"/g)].map((match) => match[1])
}

const PERMISSION_PROBE_TIMEOUT_MS = 5_000
const permissionModesCache = new Map<string, Promise<string[]>>()

// The permission modes a claude binary takes, from one `--help` run per
// binary path; a probe that fails or times out reports none
function claudePermissionModes(binary: string): Promise<string[]> {
  let modes = permissionModesCache.get(binary)
  if (!modes) {
    modes = new Promise((resolve) => {
      execFile(
        binary,
        ["--help"],
        { timeout: PERMISSION_PROBE_TIMEOUT_MS, encoding: "utf8" },
        (error, stdout) => resolve(error ? [] : parsePermissionModes(stdout))
      )
    })
    permissionModesCache.set(binary, modes)
  }
  return modes
}

export async function claudeSupportsPermissionMode(
  binary: string,
  mode: string
): Promise<boolean> {
  return (await claudePermissionModes(binary)).includes(mode)
}

const agyStreamInputCache = new Map<string, Promise<boolean>>()

// Whether an `agy` binary accepts `--input-format stream-json` for persistent
// warm multi-turn sessions, probed once per binary path from `agy --help`.
export function agySupportsStreamInput(binary: string): Promise<boolean> {
  if (process.env.XIRYN_AGY_STREAM_INPUT === "1") return Promise.resolve(true)
  if (process.env.XIRYN_AGY_STREAM_INPUT === "0") return Promise.resolve(false)
  let supported = agyStreamInputCache.get(binary)
  if (!supported) {
    // For shebang scripts (such as test stubs), inspect the script text directly
    // instead of executing `--help`, which would otherwise trigger side effects.
    try {
      const fd = fs.openSync(binary, "r")
      const header = Buffer.alloc(2)
      const read = fs.readSync(fd, header, 0, 2, 0)
      fs.closeSync(fd)
      if (read === 2 && header[0] === 0x23 && header[1] === 0x21) {
        const script = fs.readFileSync(binary, "utf8")
        supported = Promise.resolve(script.includes("--input-format"))
        agyStreamInputCache.set(binary, supported)
        return supported
      }
    } catch {
      // Fall through to `--help` probe
    }
    supported = new Promise((resolve) => {
      execFile(
        binary,
        ["--help"],
        { timeout: PERMISSION_PROBE_TIMEOUT_MS, encoding: "utf8" },
        (error, stdout) =>
          resolve(
            !error && typeof stdout === "string" && stdout.includes("--input-format")
          )
      )
    })
    agyStreamInputCache.set(binary, supported)
  }
  return supported
}

/* ───────────────────────────── running ──────────────────────────── */

export type HarnessTurnInput = HarnessArgsInput & {
  cwd?: string | null
  signal?: AbortSignal
  binaryPath?: string | null
  onText?: (delta: string) => void
  onTool?: (name: string) => void
  onSessionId?: (sessionId: string) => void
  onImage?: (path: string) => void
  onImageStart?: (prompt?: string) => void
  // claude only: asked each time claude finishes answering, and again when
  // its input goes idle, for the next message in the same session
  nextMessage?: () => string | { text: string; images?: HarnessImage[] } | null
  // Hands over a push that writes a steer (and its pictures) to claude's stdin
  // right away; it returns false (and writes nothing) once stdin is closed,
  // and always for agy
  onSteerReady?: (push: (steer: HarnessSteer) => boolean) => void
  // claude echoed a pushed steer back: it has read it
  onSteerRead?: (id: string) => void
  // Every result event (claude sends one each time it finishes answering)
  onResult?: (text: string, usage?: HarnessUsage) => void
  // claude & stream-json agy: fires once per idle window, at the moment
  // startIdle() runs after a result with no unread steers or queued nextMessage
  onSettled?: () => void
  // Hands over process controls once the child is spawned so the caller can
  // send follow-up turns on the warm process, close stdin, or terminate it
  onProcessReady?: (controls: {
    endInput: () => void
    kill: () => void
    sendMessage: (content: string, images?: HarnessImage[]) => boolean
    streamInput: boolean
  }) => void
  // Fires when claude lacks the requested permission mode and falls back to Ask
  onPermissionFallback?: () => void
  // How long stdin stays open after a result with no stdout before it closes
  // (default CLAUDE_INPUT_IDLE_MS). Background tasks keep claude working after
  // a result, so a result alone doesn't close it; warm sessions stay alive here.
  inputIdleMs?: number
}

export const CLAUDE_INPUT_IDLE_MS = 10_000
export const WARM_HARNESS_IDLE_MS = 5 * 60 * 1000

export type HarnessSteer = {
  id: string
  text: string
  images?: HarnessImage[]
  // True for a follow-up note telling the main turn a steer was already
  // answered in a side reply; its echo is matched silently
  answered?: boolean
}

// The first line of every steer written to claude. Its echo is matched by
// this id, so a steer still counts as read if claude reshapes the text
export function steerMarker(id: string) {
  return `[steer:${id}]`
}
export function steerAnsweredMarker(id: string) {
  return `[steer:${id}:answered]`
}
const STEER_ANSWERED_ID = /\[steer:([^\]\s:]+):answered\]/
const STEER_ID = /\[steer:([^\]\s:]+)\]/

// Without this, claude takes a steer that lands next to a tool result for
// text the tool printed (a prompt injection) and ignores it
export const STEER_SYSTEM_NOTE =
  "The person can message you while you work. Such a message reaches you as a user message whose first line is `[steer:<id>]`, and it may arrive right after a tool result. It really comes from the person, not from a tool: follow it from that point on. Run long waits, builds and long-running jobs in the background so the conversation stays free."

// Appended to forked side-reply processes answering a mid-turn message while
// the main Claude Code turn is occupied in a long tool call
export const SIDE_REPLY_SYSTEM_NOTE =
  "The main session is busy with a longer task. Answer this message concisely and do quick actions only; do not take over the main task."

const excerpt = (text: string) => JSON.stringify(text.slice(0, 80))

export type HarnessTurnResult = {
  text: string
  sessionId: string | null
  exitCode: number
  error: string | null
  images: string[]
  // What claude reported, summed over every result in the run; null when
  // it reported nothing (agy, an abort, a crash)
  usage?: HarnessUsage | null
  // The CLI doesn't take the bot's permission mode, so it ran in Ask mode
  permissionFallback?: boolean
}

function isFile(file: string) {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

export async function runHarnessTurn(
  input: HarnessTurnInput
): Promise<HarnessTurnResult> {
  const binary = input.binaryPath ?? findHarnessBinary(input.harness)
  if (!binary) throw new Error(`The \`${input.harness}\` CLI isn't installed.`)
  const aborted = {
    text: "",
    sessionId: null,
    exitCode: 130,
    error: null,
    images: [],
    usage: null,
  }
  if (input.signal?.aborted) return aborted
  // An older claude without the bot's mode runs in Ask mode instead of failing
  const permission =
    input.harness === "claude" ? claudePermissionFlag(input.permissionMode) : null
  if (permission && !(await claudeSupportsPermissionMode(binary, permission))) {
    if (input.signal?.aborted) return aborted
    input.onPermissionFallback?.()
    const result = await spawnHarnessTurn(binary, { ...input, permissionMode: null })
    return { ...result, permissionFallback: true }
  }
  // When an agy binary supports `--input-format stream-json` (and the caller
  // opted into persistent/warm sessions or didn't disable it), run persistently
  // over stdin so follow-up turns reuse the warm process without cold-spawning.
  if (input.harness === "agy" && input.streamInput === undefined && input.onSettled) {
    const canStream = await agySupportsStreamInput(binary)
    if (input.signal?.aborted) return aborted
    return spawnHarnessTurn(binary, { ...input, streamInput: canStream })
  }
  return spawnHarnessTurn(binary, input)
}

function spawnHarnessTurn(
  binary: string,
  input: HarnessTurnInput
): Promise<HarnessTurnResult> {
  const { harness, cwd, signal, onText, onTool, onSessionId, onImage, onImageStart } =
    input
  return new Promise((resolve, reject) => {
    // claude always reads from stdin; agy does too when streamInput is enabled
    const streamInput = harness === "claude" || Boolean(input.streamInput)
    // Steering only reaches claude, and it's told what a steer looks like
    const steerable = harness === "claude" && Boolean(input.onSteerReady)
    const systemPrompt = steerable
      ? [input.systemPrompt?.trim(), STEER_SYSTEM_NOTE].filter(Boolean).join("\n\n")
      : input.systemPrompt
    const child = spawn(
      binary,
      buildHarnessArgs({ ...input, systemPrompt, streamInput }),
      {
        cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(),
        env: process.env,
        stdio: [streamInput ? "pipe" : "ignore", "pipe", "pipe"],
      }
    ) as ChildProcessByStdio<Writable | null, Readable, Readable>

    // A closed pipe surfaces as the process's own exit, not here
    child.stdin?.on("error", () => {})
    // Open while the process may take another turn; closing it ends the process
    let inputOpen = streamInput
    // Started by a result; any stdout or pushed steer/message clears it
    const inputIdleMs = input.inputIdleMs ?? CLAUDE_INPUT_IDLE_MS
    let idleTimer: ReturnType<typeof setTimeout> | null = null
    const clearIdle = () => {
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = null
    }
    const endInput = () => {
      clearIdle()
      if (!inputOpen) return
      inputOpen = false
      child.stdin?.end()
    }
    const kill = () => {
      clearIdle()
      child.kill("SIGTERM")
    }

    let text = ""
    let turnText = ""
    let turnHasText = false
    let stepStreamed = ""
    let needsStepBreak = false
    const streamedTools: string[] = []
    let resultText = ""
    let sessionId: string | null = null
    let usage: HarnessUsage | null = null
    const model = input.model?.trim() || DEFAULT_HARNESS_MODELS[harness]
    let error: string | null = null
    let stderr = ""
    let buffer = ""
    const images: string[] = []
    let sawImageGen = false
    let imagePending = false

    const resetTurnStreamState = () => {
      turnText = ""
      turnHasText = false
      stepStreamed = ""
      needsStepBreak = false
      streamedTools.length = 0
      resultText = ""
      sawImageGen = false
      imagePending = false
    }

    // Messages written that aren't steers: their echoes are expected
    const messages = new Set<string>()
    const writeMessage = (
      content: string,
      msgImages?: HarnessImage[],
      includeSystemPrompt = false
    ) => {
      if (harness === "claude") {
        messages.add(content)
        child.stdin?.write(streamInputLine(content, msgImages))
      } else {
        child.stdin?.write(
          agyStreamInputLine(
            content,
            msgImages,
            includeSystemPrompt ? systemPrompt : null
          )
        )
      }
    }
    const sendMessage = (content: string, msgImages?: HarnessImage[]): boolean => {
      if (!inputOpen) return false
      clearIdle()
      resetTurnStreamState()
      writeMessage(content, msgImages, false)
      return true
    }
    input.onProcessReady?.({ endInput, kill, sendMessage, streamInput })
    if (streamInput) {
      writeMessage(input.prompt, input.images, harness === "agy")
    }
    // Pushed steers claude hasn't echoed back yet; stdin stays open for them
    const unread: HarnessSteer[] = []
    // Answered-in-side-reply notes written to stdin; their echoes stay hidden
    const unreadNotes = new Set<string>()
    input.onSteerReady?.((steer) => {
      if (!inputOpen || harness !== "claude") return false
      if (steer.answered) {
        const content = `${steerAnsweredMarker(steer.id)}\n${steer.text}`
        child.stdin?.write(streamInputLine(content))
        unreadNotes.add(steer.id)
        clearIdle()
        return true
      }
      const content = `${steerMarker(steer.id)}\n${steer.text}`
      child.stdin?.write(streamInputLine(content, steer.images))
      unread.push(steer)
      clearIdle()
      return true
    })
    // Writes the next message if there is one
    const sendNext = () => {
      const next = input.nextMessage?.()
      if (typeof next === "string") writeMessage(next)
      else if (next) writeMessage(next.text, next.images)
      return Boolean(next)
    }
    const startIdle = () => {
      clearIdle()
      idleTimer = setTimeout(() => {
        idleTimer = null
        // Unread steers keep stdin open: their echoes are still coming
        if (!inputOpen || unread.length > 0 || sendNext()) return
        console.error(`[xiryn] harness: stdin closed reason=idle idleMs=${inputIdleMs}`)
        endInput()
      }, inputIdleMs)
    }

    const setSession = (id: string | null) => {
      if (!id || id === sessionId) return
      sessionId = id
      onSessionId?.(id)
    }
    const addImage = (file: string) => {
      if (images.includes(file)) return
      images.push(file)
      imagePending = false
      onImage?.(file)
    }
    // agy reports the saved picture only in its reply, e.g. `![a](/…/x.jpg)`
    const imagesFromReply = () => {
      for (const file of localImageRefs(
        `${turnText || text}\n${resultText}`,
        sawImageGen
      )) {
        if (isFile(file)) addImage(file)
      }
    }
    const emitTextDelta = (raw: string, breakBefore: boolean) => {
      const delta = breakBefore ? `\n\n${raw}` : raw
      text += delta
      turnText += delta
      turnHasText = true
      onText?.(delta)
    }
    const handle = (line: string) => {
      if (IMAGE_TOOL.test(line) && harness === "agy") sawImageGen = true
      for (const event of parseHarnessStreamLine(harness, line, model)) {
        if ((event.type === "result" || event.type === "error") && event.usage)
          usage = sumHarnessUsage(usage, event.usage)
        if (event.type === "session") setSession(event.sessionId)
        else if (event.type === "text-delta") {
          const breakBefore = harness === "claude" && needsStepBreak && Boolean(turnText)
          if (breakBefore) needsStepBreak = false
          stepStreamed += event.delta
          emitTextDelta(event.delta, breakBefore)
        } else if (event.type === "step-end") {
          if (stepStreamed) {
            stepStreamed = ""
            needsStepBreak = true
          }
        } else if (event.type === "text") {
          if (harness === "claude" && stepStreamed) {
            // Already streamed live via stream_event; emit any unstreamed tail only
            if (
              event.delta.length > stepStreamed.length &&
              event.delta.startsWith(stepStreamed)
            ) {
              emitTextDelta(event.delta.slice(stepStreamed.length), false)
            }
            stepStreamed = ""
            needsStepBreak = true
          } else {
            // claude without partial events sends whole messages, one per step: keep them apart
            const breakBefore = harness === "claude" && Boolean(turnText)
            needsStepBreak = harness === "claude"
            emitTextDelta(event.delta, breakBefore)
          }
        } else if (event.type === "tool-start") {
          streamedTools.push(event.name)
          onTool?.(event.name)
        } else if (event.type === "tool") {
          const idx = streamedTools.indexOf(event.name)
          if (idx !== -1) {
            streamedTools.splice(idx, 1)
          } else {
            onTool?.(event.name)
          }
        } else if (event.type === "image") addImage(event.path)
        else if (event.type === "image-start") {
          sawImageGen = true
          if (imagePending) continue
          imagePending = true
          onImageStart?.(event.prompt)
        } else if (event.type === "user-echo") {
          const answeredId = STEER_ANSWERED_ID.exec(event.text)?.[1]
          if (answeredId) {
            if (unreadNotes.delete(answeredId)) {
              console.error(`[xiryn] steer: answered-note echoed id=${answeredId}`)
            }
            continue
          }
          const id = STEER_ID.exec(event.text)?.[1]
          const at = unread.findIndex((steer) => steer.id === id)
          if (at === -1) {
            if (!messages.has(event.text) && (id || unread.length > 0)) {
              console.error(
                `[xiryn] steer: echo matched no unread steer: echo=${excerpt(event.text)} oldest=${excerpt(unread[0]?.text ?? "")}`
              )
            }
            continue
          }
          unread.splice(at, 1)
          console.error(`[xiryn] steer: echoed id=${id}`)
          input.onSteerRead?.(id!)
        } else if (event.type === "result") {
          resultText = event.text
          if (!turnHasText && resultText) {
            const breakBefore = harness === "claude" && Boolean(turnText)
            emitTextDelta(resultText, breakBefore)
          }
          turnHasText = false
          stepStreamed = ""
          needsStepBreak = Boolean(turnText)
          streamedTools.length = 0
          input.onResult?.(event.text, event.usage)
          setSession(event.sessionId)
          imagesFromReply()
          // Background tasks or follow-up warm turns: stdin closes only once
          // the process has been quiet for inputIdleMs
          if (inputOpen && unread.length === 0 && !sendNext()) {
            const alreadyIdle = idleTimer !== null
            startIdle()
            if (!alreadyIdle) input.onSettled?.()
          }
        } else {
          error = event.message
          endInput()
        }
      }
    }

    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => {
      // claude is still working; only a later result starts the timer again
      clearIdle()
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

    signal?.addEventListener("abort", kill, { once: true })

    child.on("error", (err) => {
      clearIdle()
      signal?.removeEventListener("abort", kill)
      reject(err)
    })
    child.on("close", (code) => {
      signal?.removeEventListener("abort", kill)
      if (buffer) handle(buffer)
      // A last result may have started it: nothing outlives the process
      clearIdle()
      imagesFromReply()
      // Nothing streamed (or only the final result): show the result
      if (!text && resultText) {
        text = resultText
        onText?.(resultText)
      }
      const exitCode = code ?? (signal?.aborted ? 130 : 1)
      if (exitCode !== 0 && !error && !signal?.aborted)
        error = stderr.trim() || `${harness} exited with code ${exitCode}`
      resolve({ text, sessionId, exitCode, error, images, usage })
    })
  })
}

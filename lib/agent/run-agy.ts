import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { eq } from "drizzle-orm"
import { nanoid } from "nanoid"

import { DATA_DIR, db, type DB } from "@/db"
import { messages, threads, type Agent, type HarnessId } from "@/db/schema"
import { botWorkspaceDir } from "@/lib/agent/bot-workspace"
import { emit, previewText } from "@/lib/events"
import { clearHarnessAuthCache, isHarnessAuthError } from "@/lib/harnesses/detect"
import {
  cleanHarnessImageReply,
  findHarnessBinary,
  harnessSpecString,
  runHarnessTurn,
} from "@/lib/harnesses/runner"
import {
  createWorker,
  finishWorker,
  getWorkerByThreadId,
  updateWorker,
} from "@/lib/workers"

// Background local `agy` CLI launcher for direct-API bots (e.g. Gemini API).
// Reuses Ghost's existing `agy` binary detection, harness runner, worker
// session tracking (Activity → Working), and thread notification pipeline.

export const DEFAULT_RUN_AGY_MODEL = "gemini-4-neon-high"
export const DEFAULT_RUN_AGY_MODEL_LABEL = "Gemini Neon (High)"

const MAX_REPLY_CHARS = 16_000
const MAX_TITLE_CHARS = 120
const SAFE_MODEL_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/

const AGY_MODEL_ALIASES: Readonly<Record<string, string>> = {
  "gemini neon (high)": "gemini-4-neon-high",
  "gemini neon (xhigh)": "gemini-4-neon-xhigh",
  "gemini neon (medium)": "gemini-4-neon-medium",
  "gemini neon (low)": "gemini-4-neon-low",
  "gemini 4 neon": "gemini-4-neon-high",
  "gemini neon": "gemini-4-neon-high",
  "gemini carbon (high)": "gemini-4-carbon-high",
  "gemini carbon (medium)": "gemini-4-carbon-medium",
  "gemini carbon (low)": "gemini-4-carbon-low",
  "gemini 4 carbon": "gemini-4-carbon-medium",
  "gemini carbon": "gemini-4-carbon-medium",
  "gemini hydrogen (high)": "gemini-4-hydrogen-high",
  "gemini hydrogen (xhigh)": "gemini-4-hydrogen-xhigh",
  "gemini hydrogen (medium)": "gemini-4-hydrogen-medium",
  "gemini hydrogen (low)": "gemini-4-hydrogen-low",
  "gemini 4 hydrogen": "gemini-4-hydrogen-high",
  "gemini hydrogen": "gemini-4-hydrogen-high",
  "gemini helium (high)": "gemini-helium-high",
  "gemini helium (xhigh)": "gemini-helium-xhigh",
  "gemini helium (medium)": "gemini-helium-medium",
  "gemini helium (low)": "gemini-helium-low",
  "gemini helium": "gemini-helium-high",
  "orchestrator (neon)": "gemini-pro-orchestrator-neon",
  "orchestrator (carbon)": "gemini-pro-orchestrator",
  "claude opus 5.5 (low)": "claude-opus-5-5-low",
  "claude opus 5.5 (medium)": "claude-opus-5-5-medium",
  "claude opus 5.5 (high)": "claude-opus-5-5-high",
  "claude sonnet 5.5 (low)": "claude-sonnet-5-5-low",
  "claude sonnet 5.5 (medium)": "claude-sonnet-5-5-medium",
  "claude sonnet 5.5 (high)": "claude-sonnet-5-5-high",
}

export type RunAgyStartedResult = {
  status: "started"
  workerId: string
  workerThreadId: string
  issueIdentifier: string | null
  harness: "agy"
  model: string
  cwd: string
  title: string
}

export type RunAgyCompletion = {
  workerId: string
  workerThreadId: string
  originThreadId: string
  sessionId: string | null
  status: "finished" | "failed"
  text: string
  error: string | null
  durationMs: number
  model: string
  cwd: string
}

export type EnvMap = Readonly<Record<string, string | undefined>>

export type RunAgyLaunchOptions = {
  database?: DB
  channel?: "web" | "telegram"
  defaultCwd?: string | null
  dataDir?: string
  envVars?: EnvMap
  findBinary?: (harness: HarnessId) => string | null
  runHarness?: typeof runHarnessTurn
  emitEvents?: boolean
  onComplete?: (outcome: RunAgyCompletion) => Promise<void> | void
}

type BackgroundAgyState = {
  controllers: Map<string, AbortController>
  promises: Set<Promise<void>>
  cleanupRegistered: boolean
}

const globalForAgy = globalThis as unknown as {
  __xirynAgyBackgroundState?: BackgroundAgyState
}

function backgroundState(): BackgroundAgyState {
  if (!globalForAgy.__xirynAgyBackgroundState) {
    globalForAgy.__xirynAgyBackgroundState = {
      controllers: new Map(),
      promises: new Set(),
      cleanupRegistered: false,
    }
  }
  const state = globalForAgy.__xirynAgyBackgroundState
  if (!state.cleanupRegistered) {
    state.cleanupRegistered = true
    process.once("exit", () => {
      for (const controller of state.controllers.values()) {
        try {
          controller.abort()
        } catch {}
      }
    })
  }
  return state
}

// Worker thread ids currently executing a background `run_agy` task, merged
// into `activeThreadIds()` so stale-worker reconciliation and live agy session
// discovery treat them as active.
export function activeBackgroundAgyThreadIds(): string[] {
  return [...backgroundState().controllers.keys()]
}

export function stopBackgroundAgyRun(workerThreadId: string): boolean {
  const controller = backgroundState().controllers.get(workerThreadId)
  if (!controller) return false
  controller.abort()
  return true
}

export async function waitForBackgroundAgyRuns(): Promise<void> {
  const state = backgroundState()
  while (state.promises.size > 0) {
    await Promise.allSettled([...state.promises])
  }
}

// True when this Ghost process is running inside a remote SSH session rather
// than on the user's local desktop machine.
export function isRemoteSshEnvironment(env: EnvMap = process.env): boolean {
  return Boolean(
    env.SSH_CONNECTION?.trim() || env.SSH_CLIENT?.trim() || env.SSH_TTY?.trim()
  )
}

// True when direct-API bots may invoke the local `agy` CLI: local machine
// (not a remote SSH session) and `agy` binary detected.
export function isRunAgyAvailable(options?: {
  env?: EnvMap
  findBinary?: (harness: HarnessId) => string | null
}): boolean {
  const env = options?.env ?? process.env
  if (isRemoteSshEnvironment(env)) return false
  const lookup = options?.findBinary ?? findHarnessBinary
  return Boolean(lookup("agy"))
}

// Accepts either an `agy` model flag (e.g. "gemini-4-neon-high"), a display
// name (e.g. "Gemini Neon (High)"), or a `harness:agy/<model>` spec.
export function resolveRunAgyModel(model?: string | null): string {
  const raw = model?.trim() ?? ""
  if (!raw) return DEFAULT_RUN_AGY_MODEL

  const stripped = raw.replace(/^harness:agy\//i, "").trim()
  if (!stripped) return DEFAULT_RUN_AGY_MODEL

  const aliasKey = stripped.toLowerCase().replace(/\s+/g, " ")
  const aliased = AGY_MODEL_ALIASES[aliasKey]
  if (aliased) return aliased

  if (!SAFE_MODEL_SLUG_RE.test(stripped)) {
    throw new Error(
      `Invalid agy model "${raw}". Pass an agy model flag like "${DEFAULT_RUN_AGY_MODEL}" or name like "${DEFAULT_RUN_AGY_MODEL_LABEL}".`
    )
  }
  return stripped
}

function expandHome(target: string): string {
  if (target === "~") return os.homedir()
  if (target.startsWith("~/") || target.startsWith("~\\")) {
    return path.join(os.homedir(), target.slice(2))
  }
  return target
}

function isExistingDir(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

export function resolveRunAgyCwd(options: {
  cwd?: string
  agentId: string
  threadId: string
  defaultCwd?: string | null
  dataDir?: string
  database?: DB
}): string {
  const database = options.database ?? db
  const explicit = options.cwd?.trim()
  if (explicit) {
    const base =
      options.defaultCwd && isExistingDir(options.defaultCwd)
        ? options.defaultCwd
        : os.homedir()
    const expanded = expandHome(explicit)
    const resolved = path.isAbsolute(expanded)
      ? path.resolve(expanded)
      : path.resolve(base, expanded)
    if (!isExistingDir(resolved)) {
      throw new Error(`Working directory does not exist: ${explicit}`)
    }
    return resolved
  }

  if (options.defaultCwd && isExistingDir(options.defaultCwd)) {
    return path.resolve(options.defaultCwd)
  }

  const threadWorker = getWorkerByThreadId(options.threadId, database)
  if (threadWorker?.cwd && isExistingDir(threadWorker.cwd)) {
    return path.resolve(threadWorker.cwd)
  }

  const effectiveDataDir = options.dataDir ?? DATA_DIR
  if (effectiveDataDir && effectiveDataDir.trim()) {
    try {
      const workspace = botWorkspaceDir(options.agentId, effectiveDataDir)
      fs.mkdirSync(workspace, { recursive: true })
      if (isExistingDir(workspace)) return path.resolve(workspace)
    } catch {
      // Fall back to home directory when bot workspace cannot be created
    }
  }

  return os.homedir()
}

function workerTitleFromTask(task: string): string {
  const firstLine =
    task
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? ""
  const collapsed = firstLine.replace(/\s+/g, " ").trim()
  if (!collapsed) return "Antigravity task"
  if (collapsed.length <= MAX_TITLE_CHARS) return collapsed
  return `${collapsed.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`
}

function clipReply(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= MAX_REPLY_CHARS) return trimmed
  return `${trimmed.slice(0, MAX_REPLY_CHARS).trimEnd()}\n… (${trimmed.length - MAX_REPLY_CHARS} more characters truncated)`
}

export function launchAgyWorker(
  input: {
    agent: Agent
    threadId: string
    task: string
    cwd?: string
    model?: string
  },
  options?: RunAgyLaunchOptions
): RunAgyStartedResult {
  const database = options?.database ?? db
  const envVars = options?.envVars ?? process.env
  const findBinary = options?.findBinary ?? findHarnessBinary
  const runHarness = options?.runHarness ?? runHarnessTurn
  const shouldEmit = options?.emitEvents !== false
  const channel = options?.channel ?? "web"

  if (isRemoteSshEnvironment(envVars)) {
    throw new Error(
      "run_agy is only available locally and cannot run inside a remote SSH session."
    )
  }

  const binaryPath = findBinary("agy")
  if (!binaryPath) {
    throw new Error(
      "The local `agy` CLI isn't installed. Install Antigravity CLI to use run_agy."
    )
  }

  const trimmedTask = input.task.trim()
  if (!trimmedTask) {
    throw new Error("Provide a non-empty task for agy to run.")
  }

  const resolvedModel = resolveRunAgyModel(input.model)
  const resolvedCwd = resolveRunAgyCwd({
    cwd: input.cwd,
    agentId: input.agent.id,
    threadId: input.threadId,
    defaultCwd: options?.defaultCwd,
    dataDir: options?.dataDir,
    database,
  })
  const title = workerTitleFromTask(trimmedTask)

  const worker = createWorker(
    {
      agentId: input.agent.id,
      title,
      role: "agy",
      harness: "agy",
      cwd: resolvedCwd,
      source: "ghost",
    },
    database
  )

  const startedAt = Date.now()
  database.transaction((tx) => {
    tx.insert(messages)
      .values({
        id: nanoid(),
        threadId: worker.threadId,
        role: "user",
        parts: [{ type: "text", text: trimmedTask }],
        createdAt: new Date(startedAt),
      })
      .run()
    tx.update(threads)
      .set({
        preview: previewText(trimmedTask, 140),
        activeAt: new Date(startedAt),
      })
      .where(eq(threads.id, worker.threadId))
      .run()
  })

  const controller = new AbortController()
  const state = backgroundState()
  state.controllers.set(worker.threadId, controller)

  if (shouldEmit) {
    emit({
      type: "worker-updated",
      workerId: worker.id,
      threadId: worker.threadId,
      status: "working",
    })
    emit({
      type: "session-activity",
      threadId: worker.threadId,
      agentId: input.agent.id,
    })
  }

  const runPromise = (async () => {
    let resultText = ""
    let sessionId: string | null = null
    let errorMessage: string | null = null
    let ok = false

    const persistSessionId = (id: string) => {
      if (!id || id === sessionId) return
      sessionId = id
      try {
        updateWorker(worker.id, { externalSessionId: id }, database)
        database
          .update(threads)
          .set({
            externalSessionId: id,
            externalSessionHarness: "agy",
          })
          .where(eq(threads.id, worker.threadId))
          .run()
      } catch (err) {
        console.error("[xiryn] run_agy: failed to persist session id:", err)
      }
      if (shouldEmit) {
        emit({
          type: "session-activity",
          threadId: worker.threadId,
          agentId: input.agent.id,
        })
      }
    }

    try {
      const result = await runHarness({
        harness: "agy",
        binaryPath,
        model: resolvedModel,
        prompt: trimmedTask,
        cwd: resolvedCwd,
        streamInput: false,
        signal: controller.signal,
        onSessionId: persistSessionId,
        onTool: (name) => {
          if (shouldEmit && (name === "run_workflow" || name === "invoke_subagent")) {
            emit({
              type: "session-activity",
              threadId: worker.threadId,
              agentId: input.agent.id,
            })
          }
        },
      })

      if (result.sessionId) persistSessionId(result.sessionId)

      resultText = cleanHarnessImageReply(result.text, null, new Set())
      if (result.error || result.exitCode !== 0) {
        ok = false
        errorMessage =
          result.error?.trim() ||
          (controller.signal.aborted
            ? "Antigravity task was stopped."
            : `agy exited with code ${result.exitCode}`)
      } else {
        ok = true
      }
    } catch (err) {
      ok = false
      errorMessage = err instanceof Error ? err.message : String(err)
    }

    const durationMs = Date.now() - startedAt
    const status: "finished" | "failed" = ok ? "finished" : "failed"
    const modelSpec = harnessSpecString({ harness: "agy", model: resolvedModel })
    const summaryBody = ok
      ? clipReply(resultText) || "Completed with no text output."
      : clipReply(errorMessage || "Antigravity task failed.")
    const workerSummary =
      (ok ? previewText(resultText, 10_000) : errorMessage)?.slice(0, 10_000) || null

    try {
      const workerThreadExists = database
        .select({ id: threads.id })
        .from(threads)
        .where(eq(threads.id, worker.threadId))
        .get()
      if (workerThreadExists) {
        const workerReplyText = ok ? summaryBody : `Error: ${summaryBody}`
        const finishedAt = new Date()
        database.transaction((tx) => {
          tx.insert(messages)
            .values({
              id: nanoid(),
              threadId: worker.threadId,
              role: "assistant",
              parts: [{ type: "text", text: workerReplyText }],
              metadata: {
                agentId: input.agent.id,
                model: modelSpec,
                durationMs,
              },
              createdAt: finishedAt,
            })
            .run()
          tx.update(threads)
            .set({
              activeAt: finishedAt,
              preview: previewText(workerReplyText, 140),
            })
            .where(eq(threads.id, worker.threadId))
            .run()
        })
      }

      finishWorker(worker.id, { status, summary: workerSummary }, database)

      if (errorMessage && isHarnessAuthError(errorMessage)) {
        clearHarnessAuthCache("agy")
      }

      if (shouldEmit) {
        emit({
          type: "worker-updated",
          workerId: worker.id,
          threadId: worker.threadId,
          status,
        })
        emit({
          type: "session-activity",
          threadId: worker.threadId,
          agentId: input.agent.id,
        })
      }

      const originThread =
        input.threadId !== worker.threadId
          ? database
              .select({ id: threads.id, squadId: threads.squadId })
              .from(threads)
              .where(eq(threads.id, input.threadId))
              .get()
          : undefined

      const heading = worker.issueIdentifier
        ? `**Antigravity ${ok ? "finished" : "failed"}** (${worker.issueIdentifier}: ${worker.title})`
        : `**Antigravity ${ok ? "finished" : "failed"}** — ${worker.title}`
      const originText = `${heading}\n\n${summaryBody}`

      if (originThread) {
        const postedAt = new Date()
        database.transaction((tx) => {
          tx.insert(messages)
            .values({
              id: nanoid(),
              threadId: originThread.id,
              role: "assistant",
              parts: [{ type: "text", text: originText }],
              metadata: {
                agentId: input.agent.id,
                model: modelSpec,
                durationMs,
              },
              createdAt: postedAt,
            })
            .run()
          tx.update(threads)
            .set({
              activeAt: postedAt,
              preview: previewText(originText, 140),
            })
            .where(eq(threads.id, originThread.id))
            .run()
        })

        if (shouldEmit) {
          const href = originThread.squadId
            ? `/s/${originThread.squadId}/${originThread.id}`
            : `/a/${input.agent.id}/${originThread.id}`
          emit({
            type: "turn-finished",
            threadId: originThread.id,
            href,
            name: input.agent.name,
            glyph: input.agent.glyph,
            via: channel,
            preview: previewText(originText),
            ok,
            ...(errorMessage && { error: errorMessage }),
            durationMs,
            model: modelSpec,
          })
        }

        if (database === db) {
          import("@/lib/telegram/bridge")
            .then(({ notifyFinished }) =>
              notifyFinished({
                name: input.agent.name,
                agentId: input.agent.id,
                squadId: originThread.squadId,
                threadId: originThread.id,
                reply: originText,
                error: errorMessage,
                durationMs,
                always: channel === "telegram",
              })
            )
            .catch((err) =>
              console.error("[xiryn] run_agy: telegram notice failed:", err)
            )
        }
      }

      await options?.onComplete?.({
        workerId: worker.id,
        workerThreadId: worker.threadId,
        originThreadId: input.threadId,
        sessionId,
        status,
        text: resultText,
        error: errorMessage,
        durationMs,
        model: resolvedModel,
        cwd: resolvedCwd,
      })
    } catch (err) {
      console.error("[xiryn] run_agy: failed to finalize background task:", err)
    } finally {
      state.controllers.delete(worker.threadId)
    }
  })()

  state.promises.add(runPromise)
  void runPromise.finally(() => {
    state.promises.delete(runPromise)
  })

  return {
    status: "started",
    workerId: worker.id,
    workerThreadId: worker.threadId,
    issueIdentifier: worker.issueIdentifier,
    harness: "agy",
    model: resolvedModel,
    cwd: resolvedCwd,
    title: worker.title,
  }
}

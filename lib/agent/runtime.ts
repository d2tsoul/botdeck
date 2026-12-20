import {
  convertToModelMessages,
  hasToolCall,
  isStepCount,
  streamText,
  toUIMessageStream,
  type FilePart,
  type LanguageModelUsage,
  type ModelMessage,
  type TextStreamPart,
  type ToolSet,
  type UIMessageChunk,
} from "ai"
import fs from "node:fs"
import path from "node:path"

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm"
import { nanoid } from "nanoid"

import { DATA_DIR, db } from "@/db"
import {
  messageReactions,
  messages,
  pendingSteers,
  REACTION_EMOJI,
  squadMembers,
  threads,
  turns,
  type Agent,
  type HarnessId,
  type ReactionEmoji,
  type Squad,
} from "@/db/schema"
import {
  buildInstructions,
  ghostFormattingPrompt,
  markReactionsReported,
  memoryPrompt,
  reactionFeedback,
  type Capabilities,
} from "@/lib/agent/instructions"
import {
  createDelegateTool,
  createIssueTools,
  createMemoryTools,
  createMessageBotTool,
  createRoutineTools,
  createRunAgyTool,
  createWebTools,
  createVaultTools,
  createWorkstationTools,
  isDesktopAction,
  isRunAgyAvailable,
  SIGHT_TOOLS,
  type MemorySavedData,
  type SideReplyData,
  type XirynMessage,
  type ToolEnv,
} from "@/lib/agent/tools"
import { activeBackgroundAgyThreadIds } from "@/lib/agent/run-agy"
import { learnFromTurn } from "@/lib/agent/learn"
import { autoCompactThread, isModelInput } from "@/lib/agent/context"
import { batchPrompt, steerBatchMs } from "@/lib/agent/batch"
import {
  cancelTurnDelivery,
  enqueueTurnDelivery,
  failTurnDelivery,
  markDeliveryRunning,
  recoverTurnDeliveries,
  settleTurnDelivery,
} from "@/lib/agent/deliveries"
import {
  buildHandoffPacket,
  isResumeFailureError,
  prependHandoffToPrompt,
  resolveThreadSessionBinding,
} from "@/lib/agent/handoff"
import { createMessenger, createUsageMeter } from "@/lib/agent/message-bot"
import { getMaxSteps } from "@/lib/config"
import {
  HARNESS_INSTALL_INFO,
  isEffortLevel,
  type EffortLevel,
} from "@/lib/harnesses/models"
import {
  clearHarnessAuthCache,
  harnessAuthStatus,
  isHarnessAuthError,
} from "@/lib/harnesses/detect"
import { DeltaBuffer } from "@/lib/harnesses/delta-buffer"
import {
  historyRecallPrompt,
  writeHistoryMcpConfig,
} from "@/lib/harnesses/history-bridge"
import { createIssuesFromReplyText } from "@/lib/issues"
import { emit, previewText } from "@/lib/events"
import { isImageRefusal, learnedBlind, modelSight } from "@/lib/providers/capabilities"
import { parseModelSpec } from "@/lib/providers/catalog"
import {
  harnessTurnValues,
  sumHarnessUsage,
  type HarnessUsage,
} from "@/lib/harnesses/usage"
import { toMicros } from "@/lib/providers/pricing"
import {
  DEFAULT_HARNESS_MODELS,
  findHarnessBinary,
  harnessSpecString,
  isHarnessSimulatedMissing,
  isHarnessSimulatedSignedOut,
  parseHarnessSpec,
  pickInstalledHarness,
  runHarnessTurn,
  cleanHarnessImageReply,
  SIDE_REPLY_SYSTEM_NOTE,
  WARM_HARNESS_IDLE_MS,
  type HarnessImage,
  type HarnessSpec,
  type HarnessSteer,
} from "@/lib/harnesses/runner"
import { isUploadedPicturePart, uploadedPictureName } from "@/lib/attachments"
import { createModel, resolveModelSpec } from "@/lib/providers/registry"
import { frameQuote, quoteOf } from "@/lib/quote"
import { budgetBlock, getCustomPrices } from "@/lib/spend"
import { finishWorker, getWorkerByThreadId, updateWorker } from "@/lib/workers"
import { closeTakeoverLink, isWorkstationConfigured } from "@/lib/workstation"

/* ───────────────────────────── runs ───────────────────────────────
 * A run is one agent turn executing inside this process. Its output is
 * buffered so the browser can drop and re-attach (refresh, closed tab)
 * without the turn noticing. Runs are kept in memory: they survive the
 * tab, not a server restart.
 * ────────────────────────────────────────────────────────────────── */

type Run = {
  id: string
  threadId: string
  chunks: UIMessageChunk[]
  listeners: Set<ReadableStreamDefaultController<UIMessageChunk>>
  done: boolean
  controller: AbortController
  startedAt: number
  // Settles once the run has saved everything it's going to save
  ended: Promise<void>
  end: () => void
  // Messages the person sent while the run works, not yet read by the agent
  steers: Steer[]
  // Steers already written to a Claude Code run, waiting for it to read them
  sent: Steer[]
  // Claude Code only: writes a steer into the running session right away;
  // false when it can't take one any more
  pushSteer?: (steer: Steer) => boolean
  // Claude Code only: writes a silent [steer:<id>:answered] note to stdin
  pushAnsweredNote?: (id: string, text: string) => boolean
  // Claude Code only: called whenever a steer is pushed into `run.sent`
  onSteerPushed?: (steer: Steer) => void
  // Set once the run stops taking steering: what's left goes to the next turn
  closing: boolean
  // True once any assistant text-delta has streamed for this run
  hasText: boolean
  // User messages in this batch, in send order (length 1 for a normal turn)
  batch: XirynMessage[]
  // Set when aborted to restart with a larger pre-text batch: saves no reply
  batchReplaced: boolean
  // Channel and routine of this run, preserved across a pre-text batch restart
  channel: "web" | "telegram"
  routine?: { id: string; name: string }
  // Session id the run started with, preserved across a pre-text batch restart
  initialExternalSessionId: string | null
  // Post-text steers waiting in the debounce window before going out as one
  steerBuffer: Steer[]
  steerTimer: ReturnType<typeof setTimeout> | null
  // Claude Code only: maps primary steer id -> all steers pushed in that batch
  sentBatches: Map<string, Steer[]>
  // The CLI answering this run, or null for an API model
  harness: string | null
  // Coalesces high-frequency text-delta chunks before pushing to SSE/React
  deltaBuffer: DeltaBuffer
  // Who answers and on what, for a turn started from leftover steering
  next: { agentId: string; model: string | null; effort: EffortLevel | null }
  // Crash-safe turn_deliveries row owned by this run, if any
  deliveryId: string | null
  deliveryFinalized: boolean
}

// A picture sent with a steer, as stored: /api/media/uploads/<file>
export type SteerImage = { type: "file"; mediaType: string; url: string }

// Steers made before pictures could be sent have no `images`
export type Steer = { id: string; text: string; images?: SteerImage[] }

// What a steering message leaves in the reply, at the point it was read
export function steerPart(steer: Steer) {
  return {
    type: "data-steer" as const,
    id: steer.id,
    data: {
      id: steer.id,
      text: steer.text,
      ...(steer.images?.length ? { images: steer.images } : {}),
    },
  }
}

// A side reply streamed right after an unread steer while the main turn works
export function sideReplyPart(data: SideReplyData) {
  return {
    type: "data-side-reply" as const,
    id: data.id,
    data,
  }
}

export function sideReplyMessageId(steerId: string) {
  return `${steerId}:side-reply`
}

// How long a pushed Claude Code steer waits for an echo before a forked side
// reply starts; XIRYN_SIDE_REPLY_AFTER_MS overrides it for tests
export const SIDE_REPLY_AFTER_MS = 3_000

function sideReplyAfterMs() {
  const raw = process.env.XIRYN_SIDE_REPLY_AFTER_MS
  const ms = Number(raw)
  return raw && Number.isFinite(ms) && ms >= 0 ? ms : SIDE_REPLY_AFTER_MS
}

// One-line summary (<= 200 chars) sent to the main turn after a side reply
export function sideReplySummary(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim()
  if (collapsed.length <= 200) return collapsed
  return `${collapsed.slice(0, 199).trimEnd()}…`
}

export function sideReplyAnsweredNote(summary: string): string {
  return `Already answered in a side reply: ${summary}. Don't repeat it; change course only if it asked you to.`
}

const RUNNING_TURN_MAX_CHARS = 2_000
const RUNNING_TURN_MAX_TOOLS = 20

// Short note for a forked side reply so it can see what the still-running main
// turn has already streamed and which tools it has run
export function runningTurnNote(text: string, tools: string[]): string | null {
  const trimmed = text.trim()
  const uniqueTools: string[] = []
  const seen = new Set<string>()
  for (const raw of tools) {
    const name = raw.trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    uniqueTools.push(name)
    if (uniqueTools.length >= RUNNING_TURN_MAX_TOOLS) break
  }
  if (!trimmed && uniqueTools.length === 0) return null

  const sections = [
    "The main turn is still running; this forked session only includes completed turns. Here is what the main turn has produced so far:",
  ]
  if (uniqueTools.length > 0) {
    sections.push(`Tools run so far: ${uniqueTools.join(", ")}`)
  }
  if (trimmed) {
    const tail =
      trimmed.length > RUNNING_TURN_MAX_CHARS
        ? `…${trimmed.slice(-RUNNING_TURN_MAX_CHARS)}`
        : trimmed
    sections.push(`Text already shown to the person:\n${tail}`)
  }
  sections.push(
    "Treat the text above as already shown to the person, and never say a message went unanswered if that text addresses it."
  )
  return sections.join("\n\n")
}

// Several steers read at once: their text in one message, all their pictures
function joinSteers(steers: readonly Steer[]) {
  return {
    text: steers
      .map((steer) => steer.text)
      .filter(Boolean)
      .join("\n\n"),
    images: steers.flatMap((steer) => steer.images ?? []),
  }
}

// How the agent sees steering when it's read, mid-turn
export function steerPrompt(text: string) {
  return `The person sent this while you were working. Take it into account from here on:\n\n${text}`
}

type ReplyPart = XirynMessage["parts"][number]

function steerOf(part: ReplyPart): { text: string; images: SteerImage[] } | null {
  if (part.type !== "data-steer") return null
  const data = part.data as { text?: unknown; images?: unknown } | undefined
  if (typeof data?.text !== "string") return null
  const images = Array.isArray(data.images)
    ? (data.images as Record<string, unknown>[]).filter(isUploadedPicturePart)
    : []
  return { text: data.text, images: images as SteerImage[] }
}

function sideReplyOf(part: ReplyPart): SideReplyData | null {
  if (part.type !== "data-side-reply") return null
  const data = (part as { data?: Partial<SideReplyData> }).data
  const id = typeof data?.id === "string" ? data.id : (part as { id?: string }).id
  if (!id || typeof data?.text !== "string") return null
  const status =
    data.status === "streaming" || data.status === "done" || data.status === "error"
      ? data.status
      : "done"
  return {
    id,
    status,
    text: data.text,
    ...(typeof data.error === "string" ? { error: data.error } : {}),
  }
}

// A saved reply's steering, as later turns see it: a user message where it
// was read, between the reply's earlier and later content. The AI SDK drops
// data parts, so replies are split around their steering before conversion.
export function splitSteers(history: XirynMessage[]): XirynMessage[] {
  return history.flatMap((message) => {
    if (
      message.role !== "assistant" ||
      !message.parts.some((part) => steerOf(part) !== null || sideReplyOf(part) !== null)
    ) {
      return [message]
    }
    const out: XirynMessage[] = []
    let parts: ReplyPart[] = []
    const flush = () => {
      if (parts.length > 0) {
        out.push({ ...message, id: `${message.id}:${out.length}`, parts })
      }
      parts = []
    }
    for (const part of message.parts) {
      const steer = steerOf(part)
      if (steer !== null) {
        flush()
        out.push({
          id: `${message.id}:${out.length}`,
          role: "user",
          parts: [{ type: "text", text: steerPrompt(steer.text) }, ...steer.images],
        })
        continue
      }
      const side = sideReplyOf(part)
      if (side !== null) {
        flush()
        if (side.text.trim()) {
          out.push({
            ...message,
            id: `${message.id}:${out.length}`,
            role: "assistant",
            parts: [{ type: "text", text: side.text.trim() }],
          })
        }
        continue
      }
      parts.push(part)
    }
    flush()
    return out
  })
}

// Puts each read steering message before the step that read it; steering
// read before a step that never streamed goes last
export function placeSteers(
  parts: ReplyPart[],
  steered: readonly { step: number; steers: readonly Steer[] }[]
): ReplyPart[] {
  if (steered.length === 0) return parts
  const partsFor = (match: (step: number) => boolean) =>
    steered
      .filter((entry) => match(entry.step))
      .flatMap((entry) => entry.steers.map((steer) => steerPart(steer) as ReplyPart))
  const out: ReplyPart[] = []
  let step = 0
  for (const part of parts) {
    if (part.type === "step-start") {
      const at = step
      out.push(...partsFor((read) => read === at))
      step++
    }
    out.push(part)
  }
  out.push(...partsFor((read) => read >= step))
  return out
}

type PendingBatch = {
  messages: XirynMessage[]
  next: Run["next"]
  channel: "web" | "telegram"
  routine?: { id: string; name: string }
  externalSessionId: string | null
  cancelled: boolean
  started: Promise<Run | null>
  listeners: Set<ReadableStreamDefaultController<UIMessageChunk>>
}

type WarmTurnInput = {
  prompt: string
  images: HarnessImage[]
  channel: "web" | "telegram"
  next: Run["next"]
  batch: XirynMessage[]
  routine?: { id: string; name: string }
  pendingBatch?: PendingBatch
  deliveryId?: string | null
}

type LingeringHarness = {
  threadId: string
  harness: "claude" | "agy"
  agentId: string
  agentSignature: string
  model: string
  effort: EffortLevel | null
  permissionMode: string | null
  cwd: string | null
  sessionId: string | null
  lastUsedAt: number
  // Sends a follow-up turn directly into the warm process without respawning.
  // Returns null if the process is no longer reusable.
  sendTurn?: (input: WarmTurnInput) => Run | null
  endInput: () => void
  kill: () => void
  ended: Promise<void>
  draining?: Promise<void>
}

const MAX_WARM_HARNESSES = 6

const globalForRuns = globalThis as unknown as {
  __xirynRuns?: Map<string, Run>
  __xirynPendingBatches?: Map<string, PendingBatch>
  __xirynLingeringHarnesses?: Map<string, LingeringHarness>
  __xirynWarmCleanupRegistered?: boolean
}
const runs = () => (globalForRuns.__xirynRuns ??= new Map<string, Run>())
const pendingBatches = () =>
  (globalForRuns.__xirynPendingBatches ??= new Map<string, PendingBatch>())
const lingeringHarnesses = () => {
  if (!globalForRuns.__xirynWarmCleanupRegistered) {
    globalForRuns.__xirynWarmCleanupRegistered = true
    process.once("exit", () => {
      for (const entry of globalForRuns.__xirynLingeringHarnesses?.values() ?? []) {
        try {
          entry.kill()
        } catch {}
      }
    })
  }
  return (globalForRuns.__xirynLingeringHarnesses ??= new Map<string, LingeringHarness>())
}

export function getWarmHarnessCount(): number {
  return lingeringHarnesses().size
}

function agentWarmSignature(
  agent: Pick<Agent, "name" | "role" | "instructions">
): string {
  return `${agent.name}\0${agent.role}\0${agent.instructions ?? ""}`
}

function evictOverflowWarmHarnesses(keepThreadId: string) {
  const pool = lingeringHarnesses()
  if (pool.size <= MAX_WARM_HARNESSES) return
  const candidates = [...pool.entries()]
    .filter(([id, entry]) => id !== keepThreadId && !entry.draining)
    .sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)
  while (pool.size > MAX_WARM_HARNESSES && candidates.length > 0) {
    const [evictId, entry] = candidates.shift()!
    pool.delete(evictId)
    entry.endInput()
  }
}

const LINGERING_SHUTDOWN_MS = 5_000

function lingeringShutdownMs() {
  const raw = process.env.XIRYN_CLAUDE_LINGERING_SHUTDOWN_MS
  const ms = Number(raw)
  return raw && Number.isFinite(ms) && ms >= 0 ? ms : LINGERING_SHUTDOWN_MS
}

async function drainLingeringHarness(threadId: string) {
  const lingering = lingeringHarnesses().get(threadId)
  if (!lingering) return
  if (!lingering.draining) {
    lingering.endInput()
    lingering.draining = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const exited = await Promise.race([
        lingering.ended.then(() => true),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), lingeringShutdownMs())
        }),
      ])
      clearTimeout(timer)
      if (!exited) {
        lingering.kill()
        await lingering.ended
      }
    })()
  }
  await lingering.draining
}

export function getActiveRun(threadId: string) {
  const run = runs().get(threadId)
  return run && !run.done ? run : undefined
}

export async function waitForPendingBatch(threadId: string): Promise<Run | null> {
  while (true) {
    const pending = pendingBatches().get(threadId)
    if (!pending) return getActiveRun(threadId) ?? null
    const run = await pending.started.catch(() => null)
    if (!pendingBatches().has(threadId)) return run ?? getActiveRun(threadId) ?? null
  }
}

export function activeThreadIds() {
  return [
    ...new Set([
      ...[...runs().values()].filter((run) => !run.done).map((run) => run.threadId),
      ...activeBackgroundAgyThreadIds(),
    ]),
  ]
}

// Tracks which listener set currently owns a stream controller so cancel()
// removes it even after a pre-text batch handoff moves it to a newer run.
const listenerSets = new WeakMap<
  ReadableStreamDefaultController<UIMessageChunk>,
  Set<ReadableStreamDefaultController<UIMessageChunk>>
>()

// Tracks stream controllers that have already received a `start` chunk so
// pre-text batch handoffs don't emit a second `start` with a new messageId
// (which would make useChat push a duplicate empty assistant bubble).
const startedListeners = new WeakSet<ReadableStreamDefaultController<UIMessageChunk>>()

function enqueueChunk(
  controller: ReadableStreamDefaultController<UIMessageChunk>,
  chunk: UIMessageChunk
): boolean {
  if (chunk.type === "start") {
    if (startedListeners.has(controller)) return true
    startedListeners.add(controller)
  }
  try {
    controller.enqueue(chunk)
    return true
  } catch {
    return false
  }
}

function addListener(
  target: Set<ReadableStreamDefaultController<UIMessageChunk>>,
  listener: ReadableStreamDefaultController<UIMessageChunk>
) {
  const prev = listenerSets.get(listener)
  if (prev && prev !== target) prev.delete(listener)
  target.add(listener)
  listenerSets.set(listener, target)
}

function removeListener(listener: ReadableStreamDefaultController<UIMessageChunk>) {
  const set = listenerSets.get(listener)
  if (set) {
    set.delete(listener)
    listenerSets.delete(listener)
  }
}

function moveListeners(
  from: Set<ReadableStreamDefaultController<UIMessageChunk>>,
  to: Set<ReadableStreamDefaultController<UIMessageChunk>>
) {
  for (const listener of from) {
    addListener(to, listener)
  }
  from.clear()
}

function closeListeners(
  listeners: Set<ReadableStreamDefaultController<UIMessageChunk>>,
  errorText?: string | null
) {
  for (const listener of listeners) {
    listenerSets.delete(listener)
    if (errorText) {
      try {
        listener.enqueue({ type: "error", errorText })
      } catch {}
    }
    try {
      listener.close()
    } catch {}
  }
  listeners.clear()
}

function attachListener(
  run: Run,
  controller: ReadableStreamDefaultController<UIMessageChunk>
) {
  let target: Run | undefined = run
  while (target) {
    target.deltaBuffer.flush()
    if (!target.batchReplaced) {
      for (const chunk of target.chunks) {
        if (!enqueueChunk(controller, chunk)) return
      }
    }
    if (!target.done) {
      addListener(target.listeners, controller)
      return
    }
    if (target.batchReplaced) {
      const pending = pendingBatches().get(target.threadId)
      if (pending && !pending.cancelled) {
        addListener(pending.listeners, controller)
        return
      }
      const latest = runs().get(target.threadId)
      if (latest && latest !== target) {
        target = latest
        continue
      }
    }
    try {
      controller.close()
    } catch {}
    return
  }
}

function attachListeners(
  run: Run,
  listeners: Set<ReadableStreamDefaultController<UIMessageChunk>>
) {
  const pending = [...listeners]
  listeners.clear()
  for (const listener of pending) {
    listenerSets.delete(listener)
    attachListener(run, listener)
  }
}

// Replays what the run has produced so far, then follows it live
export function subscribe(run: Run) {
  let self: ReadableStreamDefaultController<UIMessageChunk>
  return new ReadableStream<UIMessageChunk>({
    start(controller) {
      self = controller
      attachListener(run, controller)
    },
    cancel() {
      // The reader left; the run carries on
      removeListener(self)
    },
  })
}

// Every step of a steer's life goes to ghost.log (stderr)
function logSteer(run: Run, event: string, ids: string, detail = "") {
  console.error(
    `[xiryn] steer: ${event} thread=${run.threadId} run=${run.id} id=${ids}${detail}`
  )
}

// How long a warm harness process stays open after a turn finishes with no
// activity; env vars override it (tests set it low)
function claudeInputIdleMs() {
  const raw =
    process.env.XIRYN_WARM_HARNESS_IDLE_MS ?? process.env.XIRYN_CLAUDE_INPUT_IDLE_MS
  const ms = Number(raw)
  return raw !== undefined && raw !== "" && Number.isFinite(ms) && ms >= 0
    ? ms
    : WARM_HARNESS_IDLE_MS
}

// Why a steer can't be written to the bot right now, or null when it can
// (an API bot reads its queue before each step, so it never waits)
type HeldReason = "no-push-yet" | "stdin-closed" | "closing" | "aborted" | "not-claude"

// Writes a Claude Code steer to stdin, or says why it's held
function pushSteer(run: Run, steer: Steer): HeldReason | null {
  if (run.closing) return "closing"
  if (run.controller.signal.aborted) return "aborted"
  if (run.harness === null) return null
  if (run.harness !== "claude") return "not-claude"
  if (!run.pushSteer) return "no-push-yet"
  return run.pushSteer(steer) ? null : "stdin-closed"
}

function saveBatchUserMessage(threadId: string, userMessage: XirynMessage) {
  const prompt = textOf(userMessage)
  db.transaction((tx) => {
    saveMessage(threadId, userMessage, new Date(), tx)
    tx.update(threads)
      .set({
        preview: prompt.slice(0, 140),
        activeAt: new Date(),
      })
      .where(eq(threads.id, threadId))
      .run()
  })
}

function canPreTextBatch(run: Run | undefined): run is Run {
  return Boolean(
    run && !run.done && !run.hasText && !run.closing && !run.controller.signal.aborted
  )
}

function handoffPendingBatch(
  threadId: string,
  run: Run,
  pendingBatch: PendingBatch | undefined
) {
  if (!pendingBatch) return
  attachListeners(run, pendingBatch.listeners)
  if (pendingBatches().get(threadId) === pendingBatch) {
    pendingBatches().delete(threadId)
  }
}

function enqueuePreTextBatch(
  threadId: string,
  userMessage: XirynMessage
): PendingBatch | null {
  const existing = pendingBatches().get(threadId)
  if (existing && !existing.cancelled) {
    if (!existing.messages.some((m) => m.id === userMessage.id)) {
      saveBatchUserMessage(threadId, userMessage)
      existing.messages.push(userMessage)
    }
    return existing
  }
  const run = getActiveRun(threadId)
  if (!canPreTextBatch(run)) return null
  if (run.batch.some((m) => m.id === userMessage.id)) return null

  saveBatchUserMessage(threadId, userMessage)
  run.batchReplaced = true
  run.closing = true
  if (run.steerTimer) {
    clearTimeout(run.steerTimer)
    run.steerTimer = null
  }

  const pending: PendingBatch = {
    messages: [...run.batch, userMessage],
    next: run.next,
    channel: run.channel,
    routine: run.routine,
    externalSessionId: run.initialExternalSessionId,
    cancelled: false,
    started: Promise.resolve(null),
    listeners: new Set(),
  }
  pendingBatches().set(threadId, pending)
  run.controller.abort()
  pending.started = (async () => {
    await run.ended
    if (pending.cancelled) {
      closeListeners(pending.listeners)
      if (pendingBatches().get(threadId) === pending) {
        pendingBatches().delete(threadId)
      }
      return null
    }
    try {
      const nextRun = await startTurn({
        threadId,
        message: pending.messages[pending.messages.length - 1],
        ...pending.next,
        channel: pending.channel,
        routine: pending.routine,
        batchMessages: pending.messages,
        overrideExternalSessionId: pending.externalSessionId,
        pendingBatch: pending,
      })
      attachListeners(nextRun, pending.listeners)
      return nextRun
    } catch (error) {
      console.error("[xiryn] batch: restarted turn failed:", error)
      closeListeners(pending.listeners, pending.cancelled ? null : describeError(error))
      return null
    } finally {
      if (pendingBatches().get(threadId) === pending) {
        pendingBatches().delete(threadId)
      }
    }
  })()
  void pending.started.catch(() => {})
  return pending
}

function flushSteerBuffer(run: Run) {
  if (run.steerTimer) {
    clearTimeout(run.steerTimer)
    run.steerTimer = null
  }
  const batch = run.steerBuffer.splice(0)
  if (batch.length === 0) return
  if (run.closing || run.controller.signal.aborted || run.done) {
    run.steers.push(...batch)
    return
  }
  if (run.harness === "claude") {
    const primaryId = batch[0].id
    const combinedText = batchPrompt(batch.map((s) => s.text).filter(Boolean))
    const combinedImages = batch.flatMap((s) => s.images ?? [])
    const combined: Steer =
      combinedImages.length > 0
        ? { id: primaryId, text: combinedText, images: combinedImages }
        : { id: primaryId, text: combinedText }
    const reason = pushSteer(run, combined)
    if (reason === null) {
      run.sent.push(...batch)
      run.sentBatches.set(primaryId, batch)
      logSteer(run, "pushed", batch.map((s) => s.id).join(","))
      run.onSteerPushed?.(combined)
    } else {
      run.steers.push(...batch)
      logSteer(run, "held", batch.map((s) => s.id).join(","), ` reason=${reason}`)
    }
    return
  }
  run.steers.push(...batch)
}

// Queues a message for the running turn. Null when no turn can take it any
// more; the caller then sends it as a normal message. `held`: it won't reach
// the bot until this answer ends. When no assistant text has streamed yet,
// aborts the run and restarts it with the full batch (`batched: true`).
export function steerRun(
  threadId: string,
  text: string,
  id = nanoid(),
  images: SteerImage[] = []
): (Steer & { held: boolean; batched?: boolean }) | null {
  const steer: Steer = images.length > 0 ? { id, text, images } : { id, text }

  const pending = pendingBatches().get(threadId)
  const run = getActiveRun(threadId)

  // Pre-text batching: abort the run and restart with every message in the batch
  if ((pending && !pending.cancelled) || canPreTextBatch(run)) {
    const userMessage: XirynMessage = {
      id,
      role: "user",
      parts: [...(text ? [{ type: "text" as const, text }] : []), ...images],
    }
    const existing =
      pending?.messages.some((m) => m.id === id) || run?.batch.some((m) => m.id === id)
    if (existing) return { ...steer, held: false, batched: true }
    if (enqueuePreTextBatch(threadId, userMessage)) {
      return { ...steer, held: false, batched: true }
    }
  }

  if (!run || run.done) return null
  // A retried PATCH gets the same answer, and nothing is queued twice
  const queued = [...run.sent, ...run.steers, ...run.steerBuffer].find(
    (item) => item.id === id
  )
  if (queued) {
    // Still queued: held, unless it only waits for claude's push to be ready
    const waitsForPush =
      run.harness === "claude" &&
      !run.pushSteer &&
      !run.closing &&
      !run.controller.signal.aborted
    return {
      ...queued,
      held: run.harness !== null && run.steers.includes(queued) && !waitsForPush,
    }
  }
  // Persist before queuing in memory so a restart before the bot reads it
  // never drops the message. If this throws, nothing is queued in memory.
  const inserted = db
    .insert(pendingSteers)
    .values({
      id: steer.id,
      threadId,
      text: steer.text,
      images: images.length > 0 ? images : null,
      agentId: run.next.agentId,
      model: run.next.model,
      effort: run.next.effort,
    })
    .onConflictDoNothing({ target: pendingSteers.id })
    .run()
  if (inserted.changes === 0) {
    return { ...steer, held: false }
  }
  logSteer(run, "queued", id, ` harness=${run.harness ?? "api"}`)

  // agy, closing, or aborted runs hold steers immediately without debouncing
  if (
    run.closing ||
    run.controller.signal.aborted ||
    (run.harness !== null && run.harness !== "claude")
  ) {
    const reason: HeldReason = run.closing
      ? "closing"
      : run.controller.signal.aborted
        ? "aborted"
        : "not-claude"
    run.steers.push(steer)
    logSteer(run, "held", id, ` reason=${reason}`)
    return { ...steer, held: true }
  }

  const delay = steerBatchMs()
  if (delay === 0) {
    run.steerBuffer.push(steer)
    flushSteerBuffer(run)
    const held =
      run.harness === "claude" && run.steers.includes(steer) && Boolean(run.pushSteer)
    return { ...steer, held }
  }

  run.steerBuffer.push(steer)
  if (run.steerTimer) clearTimeout(run.steerTimer)
  run.steerTimer = setTimeout(() => flushSteerBuffer(run), delay)
  return { ...steer, held: false }
}

function markSteersRead(steers: readonly Steer[]) {
  if (steers.length === 0) return
  const ids = steers.map((steer) => steer.id)
  try {
    db.update(pendingSteers)
      .set({ readAt: new Date() })
      .where(inArray(pendingSteers.id, ids))
      .run()
  } catch (error) {
    console.error("[xiryn] steering: couldn't mark steers read:", error)
  }
}

async function dispatchSteersToNextTurn({
  threadId,
  steers,
  next,
}: {
  threadId: string
  steers: readonly Steer[]
  next: Run["next"]
}) {
  if (steers.length === 0) return
  const steerIds = steers.map((steer) => steer.id)
  const { text, images } = joinSteers(steers)
  const message: XirynMessage = {
    id: nanoid(),
    role: "user",
    parts: [...(text ? [{ type: "text" as const, text }] : []), ...images],
  }
  try {
    await startTurn({ threadId, message, ...next, settledSteerIds: steerIds })
  } catch (error) {
    console.error("[xiryn] steering: the follow-up turn didn't start:", error)
    // Kept as a message, unless the turn saved it before failing
    try {
      db.transaction((tx) => {
        const exists = tx
          .select({ id: messages.id })
          .from(messages)
          .where(eq(messages.id, message.id))
          .get()
        if (!exists) {
          saveMessage(threadId, message, new Date(), tx)
        }
        tx.delete(pendingSteers).where(inArray(pendingSteers.id, steerIds)).run()
      })
    } catch (saveError) {
      console.error("[xiryn] steering: couldn't save leftover steering:", saveError)
    }
  }
}

// Ends steering for a run, however it ended (completed, failed or stopped).
// Steering nobody read is never lost: it becomes the next turn's message.
export function settleSteers(run: Run) {
  run.closing = true
  if (run.steerTimer) {
    clearTimeout(run.steerTimer)
    run.steerTimer = null
  }
  run.pushSteer = undefined
  run.pushAnsweredNote = undefined
  run.onSteerPushed = undefined
  if (run.batchReplaced) {
    run.sent.splice(0)
    run.steers.splice(0)
    run.steerBuffer.splice(0)
    run.sentBatches.clear()
    return
  }
  // Once finish() has freed the thread for the new turn; steering that
  // came in meanwhile goes along
  setTimeout(() => {
    const left = [
      ...run.sent.splice(0),
      ...run.steers.splice(0),
      ...run.steerBuffer.splice(0),
    ]
    run.sentBatches.clear()
    if (left.length === 0) return
    logSteer(run, "settled", left.map((steer) => steer.id).join(","), " into=next-turn")
    void dispatchSteersToNextTurn({
      threadId: run.threadId,
      steers: left,
      next: run.next,
    })
  }, 0)
}

// Recovers any steering rows left in pending_steers after a restart or crash.
// Read rows not yet in any saved message become plain user messages (never
// re-sent to the bot). Unread rows are joined oldest-first and dispatched
// through the same next-turn path as settleSteers().
export async function recoverSteers(): Promise<void> {
  const rows = db
    .select()
    .from(pendingSteers)
    .orderBy(asc(pendingSteers.createdAt), asc(sql`rowid`))
    .all()
  if (rows.length === 0) return

  const byThread = new Map<string, (typeof rows)[number][]>()
  for (const row of rows) {
    const group = byThread.get(row.threadId)
    if (group) group.push(row)
    else byThread.set(row.threadId, [row])
  }

  for (const [threadId, threadRows] of byThread) {
    try {
      const readRows = threadRows.filter(
        (row) => row.readAt !== null || row.sideReplyStatus === "done"
      )
      const unreadRows = threadRows.filter(
        (row) => row.readAt === null && row.sideReplyStatus !== "done"
      )

      if (readRows.length > 0) {
        const saved = loadMessages(threadId)
        const hasMessage = (id: string) => saved.some((message) => message.id === id)
        const hasSteer = (id: string) =>
          hasMessage(id) ||
          saved.some((message) =>
            message.parts.some(
              (part) =>
                part.type === "data-steer" &&
                ((part as { id?: unknown }).id === id ||
                  (part.data as { id?: unknown } | undefined)?.id === id)
            )
          )
        db.transaction((tx) => {
          for (const row of readRows) {
            if (!hasSteer(row.id)) {
              const images = row.images ?? []
              const message: XirynMessage = {
                id: row.id,
                role: "user",
                parts: [
                  ...(row.text ? [{ type: "text" as const, text: row.text }] : []),
                  ...images,
                ],
              }
              saveMessage(threadId, message, row.createdAt, tx)
            }
            if (
              row.sideReplyStatus === "done" &&
              row.sideReplyText?.trim() &&
              !hasMessage(sideReplyMessageId(row.id))
            ) {
              const sideMessage: XirynMessage = {
                id: sideReplyMessageId(row.id),
                role: "assistant",
                parts: [{ type: "text", text: row.sideReplyText.trim() }],
                metadata: {
                  agentId: row.agentId,
                  ...(row.model ? { model: row.model } : {}),
                  sideReply: true,
                },
              }
              saveMessage(
                threadId,
                sideMessage,
                new Date(row.createdAt.getTime() + 1),
                tx
              )
            }
          }
          tx.delete(pendingSteers)
            .where(
              inArray(
                pendingSteers.id,
                readRows.map((row) => row.id)
              )
            )
            .run()
        })
      }

      if (unreadRows.length > 0) {
        const steers: Steer[] = unreadRows.map((row) => ({
          id: row.id,
          text: row.text,
          ...(row.images?.length ? { images: row.images } : {}),
        }))
        const last = unreadRows[unreadRows.length - 1]
        await dispatchSteersToNextTurn({
          threadId,
          steers,
          next: {
            agentId: last.agentId,
            model: last.model,
            effort: (last.effort as EffortLevel | null) ?? null,
          },
        })
      }
    } catch (error) {
      console.error(
        `[xiryn] steering: couldn't recover steers for thread ${threadId}:`,
        error
      )
    }
  }
}

function finalizeDeliveryById(
  deliveryId: string | null | undefined,
  outcome:
    | { status: "settled" }
    | { status: "cancelled"; reason?: string }
    | { status: "failed"; error: string }
) {
  if (!deliveryId) return
  try {
    if (outcome.status === "settled") {
      settleTurnDelivery(deliveryId)
    } else if (outcome.status === "cancelled") {
      cancelTurnDelivery(deliveryId, outcome.reason)
    } else {
      failTurnDelivery(deliveryId, outcome.error)
    }
  } catch (error) {
    console.error(
      `[xiryn] deliveries: failed to mark delivery ${deliveryId} as ${outcome.status}:`,
      error
    )
  }
}

function finalizeRunDelivery(
  run: Run,
  outcome:
    | { status: "settled" }
    | { status: "cancelled"; reason?: string }
    | { status: "failed"; error: string }
) {
  if (!run.deliveryId || run.deliveryFinalized) return
  run.deliveryFinalized = true
  finalizeDeliveryById(run.deliveryId, outcome)
}

// Reconciles turn_deliveries rows left in `running` after a server crash/restart
// and replays queued user turns in strict FIFO order per thread through startTurn,
// without re-inserting user messages already saved in `messages`.
export async function recoverTurnDeliveriesOnBoot(): Promise<void> {
  const inFlight = [...runs().values()].filter((run) => !run.done).map((run) => run.ended)
  if (inFlight.length > 0) {
    await Promise.allSettled(inFlight)
  }
  await recoverTurnDeliveries(async (delivery) => {
    const rawMsg = delivery.payload?.userMessage as Partial<XirynMessage> | undefined
    let userMessage: XirynMessage | null =
      rawMsg && Array.isArray(rawMsg.parts)
        ? ({
            ...rawMsg,
            id:
              typeof rawMsg.id === "string" && rawMsg.id
                ? rawMsg.id
                : delivery.userMessageId,
            role: "user",
            parts: rawMsg.parts,
          } as XirynMessage)
        : null

    if (!userMessage) {
      const existing = db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, delivery.userMessageId),
            eq(messages.threadId, delivery.threadId)
          )
        )
        .get()
      if (existing) {
        userMessage = {
          id: existing.id,
          role: "user",
          parts: (Array.isArray(existing.parts)
            ? existing.parts
            : []) as XirynMessage["parts"],
          ...(existing.metadata
            ? { metadata: existing.metadata as XirynMessage["metadata"] }
            : {}),
        }
      }
    }

    if (!userMessage) {
      const fallbackText =
        typeof (rawMsg as { text?: unknown } | undefined)?.text === "string"
          ? ((rawMsg as { text: string }).text ?? "")
          : ""
      userMessage = {
        id: delivery.userMessageId,
        role: "user",
        parts: fallbackText ? [{ type: "text", text: fallbackText }] : [],
      }
    }

    const channel = delivery.payload?.channel === "telegram" ? "telegram" : "web"
    const run = await startTurn({
      threadId: delivery.threadId,
      message: userMessage,
      agentId: delivery.agentId ?? undefined,
      channel,
      model: delivery.payload?.requestedModel ?? null,
      effort: (delivery.payload?.effort as EffortLevel | null) ?? null,
      routine: delivery.payload?.routine
        ? { id: delivery.id, name: delivery.payload.routine }
        : undefined,
      deliveryId: delivery.id,
      skipUserMessageSave: true,
    })
    await run.ended
  })
}

export function stopRun(threadId: string) {
  const pending = pendingBatches().get(threadId)
  if (pending) {
    pending.cancelled = true
    closeListeners(pending.listeners)
  }
  const run = getActiveRun(threadId)
  if (run) {
    run.controller.abort()
    return true
  }
  const lingering = lingeringHarnesses().get(threadId)
  if (lingering) {
    lingeringHarnesses().delete(threadId)
    lingering.kill()
    return true
  }
  return Boolean(pending)
}

// Stops a run and waits until it has written its last row, so nothing lands
// in a thread that's about to be deleted
export async function stopRunAndWait(threadId: string, timeoutMs = 20_000) {
  const pending = pendingBatches().get(threadId)
  if (pending) {
    pending.cancelled = true
    closeListeners(pending.listeners)
  }
  const run = getActiveRun(threadId)
  if (run) {
    run.controller.abort()
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      run.ended,
      new Promise((resolve) => (timer = setTimeout(resolve, timeoutMs))),
    ])
    clearTimeout(timer)
  }
  const lingering = lingeringHarnesses().get(threadId)
  if (lingering) {
    lingeringHarnesses().delete(threadId)
    lingering.kill()
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      lingering.ended,
      new Promise((resolve) => (timer = setTimeout(resolve, timeoutMs))),
    ])
    clearTimeout(timer)
  }
  if (pending) {
    await pending.started.catch(() => null)
  }
}

function publishNow(run: Run, chunk: UIMessageChunk) {
  if (run.batchReplaced && (chunk.type === "finish" || chunk.type === "abort")) {
    return
  }
  if (chunk.type === "text-delta" && chunk.delta.length > 0) {
    run.hasText = true
  }
  run.chunks.push(chunk)
  for (const listener of run.listeners) {
    if (!enqueueChunk(listener, chunk)) {
      removeListener(listener)
    }
  }
}

function publish(run: Run, chunk: UIMessageChunk) {
  if (chunk.type === "text-delta" && chunk.delta.length > 0) {
    run.hasText = true
    run.deltaBuffer.push(chunk.id, chunk.delta)
    return
  }
  run.deltaBuffer.flush()
  publishNow(run, chunk)
}

function finish(run: Run) {
  run.deltaBuffer.dispose()
  run.done = true
  const pending = run.batchReplaced ? pendingBatches().get(run.threadId) : undefined
  if (pending && !pending.cancelled) {
    moveListeners(run.listeners, pending.listeners)
  } else {
    closeListeners(run.listeners)
  }
  run.end()
  try {
    autoCompactThread(run.threadId)
  } catch (error) {
    console.error("[xiryn] auto-compact failed:", error)
  }
  // Late reconnects get a 204 and read the saved message instead
  setTimeout(() => {
    if (runs().get(run.threadId) === run) runs().delete(run.threadId)
  }, 30_000)
}

/* ──────────────────────────── loading ──────────────────────────── */

export class TurnError extends Error {
  constructor(
    message: string,
    public status = 400,
    // Set when the turn needs a CLI harness that isn't installed
    public missingHarness?: HarnessId,
    // Set when the turn needs a CLI harness that isn't signed in
    public signInHarness?: HarnessId
  ) {
    super(message)
    this.name = "TurnError"
  }
}

function loadThread(threadId: string) {
  const thread = db.query.threads
    .findFirst({
      where: eq(threads.id, threadId),
      with: {
        agent: true,
        squad: {
          with: {
            members: { orderBy: [asc(squadMembers.position)], with: { agent: true } },
          },
        },
      },
    })
    .sync()
  if (!thread) throw new TurnError("Thread not found", 404)
  return thread
}

// A long chat opens on its latest messages; older ones load on scroll
export const MESSAGE_PAGE_SIZE = 100

// The thread's messages, oldest first. With a limit, only the latest ones
// (before `beforeId` when given).
export function loadMessages(
  threadId: string,
  page: { limit?: number; beforeId?: string } = {}
) {
  const where = [eq(messages.threadId, threadId)]
  if (page.beforeId) {
    const before = db
      .select({ createdAt: messages.createdAt, rowid: sql<number>`rowid` })
      .from(messages)
      .where(and(eq(messages.id, page.beforeId), eq(messages.threadId, threadId)))
      .get()
    if (!before) return []
    where.push(
      sql`(${messages.createdAt}, rowid) < (${before.createdAt.getTime()}, ${before.rowid})`
    )
  }
  const query = db
    .select()
    .from(messages)
    .where(and(...where))
  const rows = page.limit
    ? query
        .orderBy(desc(messages.createdAt), desc(sql`rowid`))
        .limit(page.limit)
        .all()
        .reverse()
    : query.orderBy(asc(messages.createdAt), asc(sql`rowid`)).all()
  const reactionsByMessage = new Map<string, ReactionEmoji[]>()
  if (rows.length > 0) {
    const reactionRows = db
      .select({
        messageId: messageReactions.messageId,
        emoji: messageReactions.emoji,
      })
      .from(messageReactions)
      .where(
        inArray(
          messageReactions.messageId,
          rows.map((row) => row.id)
        )
      )
      .all()
    for (const r of reactionRows) {
      const list = reactionsByMessage.get(r.messageId)
      if (list) list.push(r.emoji)
      else reactionsByMessage.set(r.messageId, [r.emoji])
    }
    for (const list of reactionsByMessage.values()) {
      list.sort((a, b) => REACTION_EMOJI.indexOf(a) - REACTION_EMOJI.indexOf(b))
    }
  }
  return rows.map((row) => {
    const { reactions: _ignored, ...restMetadata } = (row.metadata ?? {}) as Record<
      string,
      unknown
    >
    void _ignored
    const reactions = reactionsByMessage.get(row.id)
    return {
      id: row.id,
      role: row.role,
      parts: row.parts,
      // When it was sent, so the transcript can draw time dividers
      metadata: {
        ...restMetadata,
        createdAt: row.createdAt.toISOString(),
        ...(reactions && reactions.length > 0 ? { reactions } : {}),
      },
    } as XirynMessage
  })
}

export function saveMessage(
  threadId: string,
  message: XirynMessage,
  createdAt = new Date(),
  conn: Pick<typeof db, "insert"> = db
) {
  conn
    .insert(messages)
    .values({
      id: message.id,
      threadId,
      role: message.role,
      parts: message.parts,
      metadata: message.metadata ?? null,
      createdAt,
    })
    .onConflictDoUpdate({
      target: messages.id,
      set: { parts: message.parts, metadata: message.metadata ?? null },
    })
    .run()
}

// A finished reply, as the conversation keeps it: what the person sent while
// the bot answered becomes their own message where the bot read it, between
// the reply's earlier and later text. Each message is 1 ms after the one
// before, so loadMessages returns them in send order.
export function replyMessages(reply: XirynMessage): XirynMessage[] {
  // Earlier stretches name who wrote them; the totals stay on the last one
  const brief = { agentId: reply.metadata?.agentId, model: reply.metadata?.model }
  const out: XirynMessage[] = []
  let parts: ReplyPart[] = []
  const flush = () => {
    if (parts.length === 0) return
    out.push({
      ...reply,
      id: out.length === 0 ? reply.id : `${reply.id}:${out.length}`,
      parts,
      metadata: brief,
    } as XirynMessage)
    parts = []
  }
  for (const part of reply.parts) {
    const steer = steerOf(part)
    if (steer !== null) {
      flush()
      out.push({
        id: (part as { id?: string }).id ?? nanoid(),
        role: "user",
        parts: [
          ...(steer.text ? [{ type: "text" as const, text: steer.text }] : []),
          ...steer.images,
        ],
      })
      continue
    }
    const side = sideReplyOf(part)
    if (side !== null) {
      flush()
      const sideText = side.text.trim()
      if (sideText || side.error) {
        const sideParts: ReplyPart[] = side.error
          ? [
              ...(sideText ? [{ type: "text" as const, text: sideText }] : []),
              {
                type: "data-side-reply" as const,
                id: side.id,
                data: side,
              } as ReplyPart,
            ]
          : [{ type: "text" as const, text: sideText }]
        out.push({
          id: sideReplyMessageId(side.id),
          role: "assistant",
          parts: sideParts,
          metadata: { ...brief, sideReply: true },
        } as XirynMessage)
      }
      continue
    }
    parts.push(part)
  }
  flush()
  const last =
    [...out]
      .reverse()
      .find((message) => message.role === "assistant" && !message.metadata?.sideReply) ??
    [...out].reverse().find((message) => message.role === "assistant")
  if (last) last.metadata = reply.metadata
  return out
}

function saveReply(
  threadId: string,
  reply: XirynMessage,
  skipPendingDeleteIds?: ReadonlySet<string>
): string | null {
  const at = Date.now()
  const rows = replyMessages(reply)
  const steerIds = reply.parts.flatMap((part) => {
    if (part.type !== "data-steer") return []
    const id =
      (part as { id?: unknown }).id ?? (part.data as { id?: unknown } | undefined)?.id
    return typeof id === "string" && id.length > 0 && !skipPendingDeleteIds?.has(id)
      ? [id]
      : []
  })
  db.transaction((tx) => {
    rows.forEach((message, index) =>
      saveMessage(threadId, message, new Date(at + index), tx)
    )
    if (steerIds.length > 0) {
      tx.delete(pendingSteers).where(inArray(pendingSteers.id, steerIds)).run()
    }
  })
  const lastAssistant =
    [...rows]
      .reverse()
      .find((message) => message.role === "assistant" && !message.metadata?.sideReply) ??
    [...rows].reverse().find((message) => message.role === "assistant")
  return lastAssistant?.id ?? null
}

function appendMemorySavedPart(messageId: string, saved: MemorySavedData) {
  const row = db
    .select({ parts: messages.parts })
    .from(messages)
    .where(eq(messages.id, messageId))
    .get()
  if (!row) return
  const parts = Array.isArray(row.parts) ? row.parts : []
  db.update(messages)
    .set({
      parts: [
        ...parts,
        {
          type: "data-memory-saved",
          data: { memoryId: saved.memoryId, content: saved.content },
        },
      ],
    })
    .where(eq(messages.id, messageId))
    .run()
}

function textOf(message: XirynMessage) {
  return message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
}

function promptTextOf(message: XirynMessage) {
  const text = textOf(message)
  const quote = quoteOf(message)
  return quote ? frameQuote(text, quote) : text
}

// The file under data/uploads/ for a picture the person attached, if it's there
function uploadedPicturePath(url: string): string | null {
  const name = uploadedPictureName(url)
  if (!name) return null
  const file = path.join(DATA_DIR, "uploads", name)
  return fs.existsSync(file) ? file : null
}

// The pictures on the person's message, for Claude Code and agy
function attachedPictures(message: XirynMessage): HarnessImage[] {
  return message.parts.flatMap((part) => {
    if (part.type !== "file") return []
    const file = uploadedPicturePath(part.url)
    return file ? [{ path: file, mediaType: part.mediaType }] : []
  })
}

// API models get the person's pictures as data URLs read from data/uploads/;
// the stored messages keep their /api/media/uploads/ URLs
function inlineUploads(history: XirynMessage[]): XirynMessage[] {
  return history.map((message) =>
    message.role !== "user"
      ? message
      : ({
          ...message,
          parts: message.parts.flatMap((part) => {
            if (part.type !== "file" || !part.url.startsWith("/api/media/uploads/"))
              return [part]
            const url = uploadDataUrl(part)
            return url ? [{ ...part, url }] : []
          }),
        } as XirynMessage)
  )
}

// An uploaded picture as a data URL, or null when its file is gone
function uploadDataUrl(part: { url: string; mediaType: string }) {
  const file = uploadedPicturePath(part.url)
  if (!file) return null
  return `data:${part.mediaType};base64,${fs.readFileSync(file).toString("base64")}`
}

// A steer's pictures as files Claude Code can read
function steerHarnessImages(images: readonly SteerImage[]): HarnessImage[] {
  return attachedPictures({ id: "", role: "user", parts: [...images] })
}

// Added to the instructions for the last step a turn is allowed
const LAST_STEP = `

# Step limit reached
This is your last step in this turn, and your tools are switched off. Tell the person what you have found or done so far, with the concrete details (names, times, prices, links, file paths), and what is still left. They can reply to have you carry on.`

const NO_ANSWER = `

# Your reply
Your last step ended without a reply to the person. Write your answer to them now, from what you have already found. Your tools are switched off.`

// Some models, small local ones especially, end a turn with reasoning and
// no reply. When the last step has neither text nor tool calls, one more
// call asks for the answer, and it streams into the same reply.
type Streamed = {
  stream: AsyncIterable<TextStreamPart<ToolSet>>
  responseMessages: PromiseLike<ModelMessage[]>
}

function answerIfSilent(
  result: Streamed,
  followUp: (responseMessages: ModelMessage[]) => Streamed | null
): ReadableStream<TextStreamPart<ToolSet>> {
  const parts = (async function* () {
    let text = ""
    let toolCalls = 0
    for await (const part of result.stream) {
      if (part.type === "start-step") {
        text = ""
        toolCalls = 0
      } else if (part.type === "text-delta") {
        text += part.text
      } else if (part.type === "tool-call") {
        toolCalls++
      }
      if (part.type !== "finish") {
        yield part
        continue
      }
      const silent = part.finishReason === "stop" && !text.trim() && toolCalls === 0
      const next = silent ? followUp(await result.responseMessages) : null
      if (!next) {
        yield part
        continue
      }
      for await (const more of next.stream) {
        // One reply: the follow-up's own start would open a second message
        if (more.type !== "start") yield more
      }
    }
  })()
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await parts.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    async cancel() {
      await parts.return(undefined)
    },
  })
}

// Screenshots are heavy. Only the most recent few go back to the model.
const SCREENS_IN_CONTEXT = 2

type Part = XirynMessage["parts"][number]

// Tool results that carry a screenshot: looks, and every desktop action
function hasScreen(part: Part): part is Part & { output: { image: string | null } } {
  if (!part.type.startsWith("tool-") || !("state" in part)) return false
  if (part.state !== "output-available") return false
  const output = (part as { output?: unknown }).output
  return typeof output === "object" && output !== null && "image" in output
}

// Keeps the image of the newest `keep` screenshots, newest first
function keepNewestScreens(parts: Part[], keep: number, counter = { kept: 0 }) {
  return parts
    .slice()
    .reverse()
    .map((part) => {
      if (!hasScreen(part) || !part.output.image) return part
      if (counter.kept < keep) {
        counter.kept++
        return part
      }
      return { ...part, output: { ...part.output, image: null } } as Part
    })
    .reverse()
}

function pruneScreens(history: XirynMessage[]) {
  const counter = { kept: 0 }
  return history
    .slice()
    .reverse()
    .map((message) =>
      message.role === "assistant"
        ? ({
            ...message,
            parts: keepNewestScreens(message.parts, SCREENS_IN_CONTEXT, counter),
          } as XirynMessage)
        : message
    )
    .reverse()
}

// A routine's message is shown as the plain task, but the model reads it as
// what it is: a run that's due now, to be done and answered with the result
function frameRoutineRuns(history: XirynMessage[]) {
  return history.map((message) => {
    const routine = message.role === "user" ? message.metadata?.routine : undefined
    if (!routine) return message
    return {
      ...message,
      parts: message.parts.map((part) =>
        part.type === "text"
          ? {
              ...part,
              text: `[Scheduled run of the routine "${routine.name}", due now. Do this task right now and reply with the result itself; don't schedule anything or promise it for later.]

${part.text}`,
            }
          : part
      ),
    } as XirynMessage
  })
}

// A message carrying a quoted passage stays plain in the database and UI,
// while the model reads the quote right before the person's text
export function frameQuotes(history: XirynMessage[]): XirynMessage[] {
  return history.map((message) => {
    if (message.role !== "user") return message
    const quote = quoteOf(message)
    if (!quote) return message
    let framed = false
    const parts = message.parts.map((part) => {
      if (!framed && part.type === "text") {
        framed = true
        return { ...part, text: frameQuote(part.text, quote) }
      }
      return part
    })
    if (!framed) {
      parts.unshift({ type: "text" as const, text: frameQuote("", quote) })
    }
    return { ...message, parts } as XirynMessage
  })
}

// Desktop actions each return a screenshot. Saving all of them would grow
// the database by megabytes per task, so a saved reply keeps the images of
// what the agent chose to show or look at, plus the latest action's.
function trimActionScreens(reply: XirynMessage): XirynMessage {
  let latestAction = true
  const parts = reply.parts
    .slice()
    .reverse()
    .map((part) => {
      if (!hasScreen(part) || !isDesktopAction(part.type.slice("tool-".length))) {
        return part
      }
      if (latestAction) {
        latestAction = false
        return part
      }
      return { ...part, output: { ...part.output, image: null } } as Part
    })
    .reverse()
  return { ...reply, parts }
}

/* ─────────────────────── context compaction ─────────────────────
 * Every step of a tool loop resends the whole conversation. A desktop
 * task can take dozens of steps, each adding a screenshot or a fetched
 * page, so without care the input grows quadratically. Before each step
 * only the newest screenshots stay as images and only the newest tool
 * outputs stay whole; older ones shrink to a short stub.
 * ────────────────────────────────────────────────────────────────── */

const IMAGES_KEPT = 2
const OUTPUTS_KEPT = 6
const STUB_CHARS = 600

type ToolOutput = { type: string; value?: unknown }

function hasImage(output: ToolOutput) {
  return (
    output.type === "content" &&
    Array.isArray(output.value) &&
    (output.value as { type: string }[]).some((part) => part.type === "file")
  )
}

function shrink(output: ToolOutput, keepImage: boolean, keepFull: boolean): ToolOutput {
  if (hasImage(output)) {
    if (keepImage) return output
    const text = (output.value as { type: string; text?: string }[])
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join(" ")
    return { type: "text", value: `${text} [earlier screenshot omitted]`.trim() }
  }
  if (keepFull) return output
  const raw =
    typeof output.value === "string" ? output.value : JSON.stringify(output.value ?? "")
  if (raw.length <= STUB_CHARS) return output
  const kept = raw.slice(0, STUB_CHARS)
  // Web text stays inside its untrusted marker when cut short
  const unclosed =
    (kept.match(/<untrusted /g)?.length ?? 0) >
    (kept.match(/<\/untrusted>/g)?.length ?? 0)
  return {
    type: "text",
    value: `${kept}… [${raw.length - STUB_CHARS} more characters of an earlier result trimmed]${unclosed ? "\n</untrusted>" : ""}`,
  }
}

function compactContext(input: ModelMessage[]): ModelMessage[] {
  let images = 0
  let outputs = 0
  return input
    .slice()
    .reverse()
    .map((message) => {
      // A screenshot sent as a message of its own (see liftToolImages)
      if (isScreenshotMessage(message) && message.role === "user") {
        if (images++ < IMAGES_KEPT) return message
        return {
          ...message,
          content: [{ type: "text" as const, text: "[Earlier screenshot omitted.]" }],
        }
      }
      if (message.role !== "tool") return message
      const content = message.content
        .slice()
        .reverse()
        .map((part) => {
          if (part.type !== "tool-result") return part
          const output = part.output as ToolOutput
          const isImage = hasImage(output)
          const keepImage = isImage && images < IMAGES_KEPT
          const keepFull = outputs < OUTPUTS_KEPT
          if (isImage) images++
          outputs++
          return {
            ...part,
            output: shrink(output, keepImage, keepFull) as typeof part.output,
          }
        })
        .reverse()
      return { ...message, content }
    })
    .reverse()
}

/* ─────────────────────── per provider ──────────────────────────── */

// Providers whose APIs take images inside tool results. For the others
// (OpenAI-style chat APIs among them) a screenshot would arrive as base64
// text the model can't see, so it travels in a message of its own instead.
const IMAGES_IN_TOOL_RESULTS = new Set([
  "openai",
  "anthropic",
  "google",
  "xai",
  "deepseek",
  "ollama",
])
const LIFTED = "[The screenshot is in the next message.]"

function isScreenshotMessage(message: ModelMessage) {
  const xiryn = message.providerOptions?.xiryn as { screenshot?: boolean } | undefined
  return message.role === "user" && !!xiryn?.screenshot
}

function liftToolImages(messages: ModelMessage[]): ModelMessage[] {
  return messages.flatMap((message): ModelMessage[] => {
    if (message.role !== "tool") return [message]
    const images: { mediaType: string; data: FilePart["data"] }[] = []
    const content = message.content.map((part) => {
      if (part.type !== "tool-result" || part.output.type !== "content") return part
      const value = part.output.value.map((item) => {
        if (item.type !== "file" || !item.mediaType.startsWith("image/")) return item
        images.push({ mediaType: item.mediaType, data: item.data })
        return { type: "text" as const, text: LIFTED }
      })
      return { ...part, output: { ...part.output, value } }
    })
    if (!images.length) return [{ ...message, content }]
    return [
      { ...message, content },
      // Mistral and many chat templates refuse a user turn right after a tool turn
      { role: "assistant" as const, content: "Let me look at the screenshot." },
      {
        role: "user" as const,
        content: [
          { type: "text" as const, text: "The screenshot from your last action:" },
          ...images.map((image) => ({
            type: "file" as const,
            mediaType: image.mediaType,
            data: image.data,
          })),
        ],
        providerOptions: { xiryn: { screenshot: true } },
      },
    ]
  })
}

// Ollama's own API would hand a model its earlier reasoning back as text
function withoutReasoning(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((message) =>
    message.role === "assistant" && Array.isArray(message.content)
      ? {
          ...message,
          content: message.content.filter((part) => part.type !== "reasoning"),
        }
      : message
  )
}

// The history, shaped for what the provider of `spec` accepts
function forProvider(spec: string, messages: ModelMessage[]) {
  const provider = parseModelSpec(spec)?.provider
  let shaped = messages
  if (provider === "ollama") shaped = withoutReasoning(shaped)
  if (provider && !IMAGES_IN_TOOL_RESULTS.has(provider)) shaped = liftToolImages(shaped)
  return shaped
}

// Settings for a call that must answer rather than act. Ollama's API has no
// tool choice, so there the only way is to offer no tools at all.
function answerOnly(spec: string) {
  return parseModelSpec(spec)?.provider === "ollama"
    ? { toolChoice: "none" as const, activeTools: [] }
    : { toolChoice: "none" as const }
}

// The composer's effort, for the providers whose models take one. Others get
// nothing, so no provider is sent a setting it would refuse.
export function effortProviderOptions(
  spec: string,
  effort?: EffortLevel | null
): { providerOptions: Record<string, Record<string, string>> } | Record<string, never> {
  if (!effort) return {}
  const parsed = parseModelSpec(spec)
  if (!parsed) return {}
  if (parsed.provider === "openai" && /^(o\d|gpt-[5-9])/i.test(parsed.model)) {
    return {
      providerOptions: {
        openai: {
          reasoningEffort: effort === "max" || effort === "xhigh" ? "high" : effort,
        },
      },
    }
  }
  if (
    parsed.provider === "anthropic" &&
    /claude-(fable|opus|sonnet|haiku)-[5-9]|opus-4-[5-9]/i.test(parsed.model)
  ) {
    return {
      providerOptions: { anthropic: { effort: effort === "xhigh" ? "high" : effort } },
    }
  }
  return {}
}

/* ───────────────────────────── turns ───────────────────────────── */

function loadMembers(thread: ReturnType<typeof loadThread>): Agent[] {
  return thread.squad
    ? thread.squad.members.map((member) => member.agent)
    : thread.agent
      ? [thread.agent]
      : []
}

// A model that can't see images can't use a screen: its agent works the
// machine through the shell, and isn't offered the tools that need one
async function sightOf(members: Agent[]) {
  const sight = new Map<string, boolean>()
  for (const member of members) {
    const spec = resolveModelSpec(member.model)
    if (parseHarnessSpec(spec)) continue
    sight.set(member.id, !spec || (await modelSight(spec)) !== false)
  }
  return sight
}

// A turn runs through a native CLI harness when the agent asks for one
// ("harness:claude"), or when no BYOK model is set up but `claude` / `agy`
// is installed on this computer
export function resolveHarness(agent: Pick<Agent, "model">): HarnessSpec | null {
  const spec = resolveModelSpec(agent.model)
  const explicit = parseHarnessSpec(spec)
  if (explicit) return explicit
  if (spec) return null
  const installed = pickInstalledHarness()
  return installed ? { harness: installed } : null
}

function createRun(
  threadId: string,
  next: Run["next"],
  opts: {
    batch: XirynMessage[]
    channel: "web" | "telegram"
    routine?: { id: string; name: string }
    initialExternalSessionId?: string | null
    deliveryId?: string | null
  }
): Run {
  let end = () => {}
  const run: Run = {
    steers: [],
    sent: [],
    closing: false,
    hasText: false,
    batch: opts.batch,
    batchReplaced: false,
    channel: opts.channel,
    routine: opts.routine,
    initialExternalSessionId: opts.initialExternalSessionId ?? null,
    steerBuffer: [],
    steerTimer: null,
    sentBatches: new Map(),
    harness: null,
    deltaBuffer: new DeltaBuffer((item) => {
      publishNow(run, { type: "text-delta", id: item.id, delta: item.delta })
    }),
    next,
    deliveryId: opts.deliveryId ?? null,
    deliveryFinalized: false,
    id: nanoid(),
    threadId,
    chunks: [],
    listeners: new Set(),
    done: false,
    controller: new AbortController(),
    startedAt: Date.now(),
    ended: new Promise<void>((resolve) => (end = resolve)),
    end: () => end(),
  }
  runs().set(threadId, run)
  return run
}

// For API models: when a turn was restarted with a batch of consecutive user
// messages, keep them as separate rows in the DB but show them to the model
// as one user message formatted with batchPrompt().
function collapseBatchForModel(
  history: XirynMessage[],
  batch: readonly XirynMessage[]
): XirynMessage[] {
  if (batch.length < 2) return history
  const batchIds = new Set(batch.map((m) => m.id))
  const prompt = batchPrompt(batch.map(promptTextOf).filter(Boolean))
  const images = batch.flatMap((m) => m.parts.filter((part) => part.type === "file"))
  const combined: XirynMessage = {
    id: batch[batch.length - 1].id,
    role: "user",
    parts: [...(prompt ? [{ type: "text" as const, text: prompt }] : []), ...images],
  }
  const out: XirynMessage[] = []
  let inserted = false
  for (const msg of history) {
    if (batchIds.has(msg.id)) {
      if (!inserted) {
        out.push(combined)
        inserted = true
      }
      continue
    }
    out.push(msg)
  }
  return out
}

export async function startTurn({
  threadId,
  message,
  agentId,
  channel = "web",
  routine,
  model,
  effort,
  settledSteerIds,
  batchMessages,
  overrideExternalSessionId,
  pendingBatch,
  deliveryId,
  skipUserMessageSave,
}: {
  threadId: string
  message: XirynMessage
  agentId?: string
  channel?: "web" | "telegram"
  routine?: { id: string; name: string }
  // The composer's pick for this turn only; the agent's saved model stays
  model?: string | null
  effort?: EffortLevel | null
  // Pending steer rows settled into this user message, deleted in the same tx
  settledSteerIds?: string[]
  // Internal: consecutive user messages already saved for a pre-text batch restart
  batchMessages?: XirynMessage[]
  overrideExternalSessionId?: string | null
  pendingBatch?: PendingBatch
  // Internal: existing running turn_deliveries row (from BootRecovery)
  deliveryId?: string | null
  // Internal: do not re-insert userMessage when already saved in messages
  skipUserMessageSave?: boolean
}) {
  if (getWorkerByThreadId(threadId)?.source === "orchestrator") {
    throw new TurnError("This worker runs outside Ghost.", 409)
  }
  // A new POST while a run is active before any assistant text has streamed
  // aborts that run and restarts it with the full batch. Returns null
  // synchronously when no turn is active so callers register `ownPending`
  // before their first `await`.
  const tryJoinPreTextBatch = (): Promise<Run> | null => {
    const existingPending = pendingBatches().get(threadId)
    const active = getActiveRun(threadId)
    if ((existingPending && !existingPending.cancelled) || canPreTextBatch(active)) {
      const quote = quoteOf(message)
      const userMessage: XirynMessage = {
        ...message,
        role: "user",
        metadata: {
          ...(channel === "telegram" && { via: "telegram" as const }),
          ...(routine && { routine }),
          ...(message.metadata?.handback && { handback: message.metadata.handback }),
          ...(message.metadata?.vault && { vault: message.metadata.vault }),
          ...(quote && { quote }),
        },
      }
      const batch = enqueuePreTextBatch(threadId, userMessage)
      if (batch) {
        return batch.started.then((restarted) => {
          if (!restarted) {
            throw new TurnError("Could not start the turn.", 500)
          }
          return restarted
        })
      }
    }
    if (active) {
      throw new TurnError("An agent is already working in this thread.", 409)
    }
    return null
  }

  if (!pendingBatch) {
    const joined = tryJoinPreTextBatch()
    if (joined) return await joined
  }

  const thread = loadThread(threadId)
  const members = loadMembers(thread)
  const first = members.find((member) => member.id === agentId) ?? members[0]
  if (!first) throw new TurnError("This thread has no agents left in it.", 410)

  const capabilities: Capabilities = {
    workstation: isWorkstationConfigured(),
    // Search works without Firecrawl too (Exa MCP), so web tools are always on
    web: true,
    runAgy: isRunAgyAvailable(),
    channel,
    routine: routine?.name,
  }

  // The person's message is on disk before the agent starts
  const quote = quoteOf(message)
  const userMessage: XirynMessage = {
    ...message,
    role: "user",
    metadata: {
      ...(thread.squad && { agentId: first.id }),
      ...(channel === "telegram" && { via: "telegram" as const }),
      ...(routine && { routine }),
      ...(message.metadata?.handback && { handback: message.metadata.handback }),
      ...(message.metadata?.vault && { vault: message.metadata.vault }),
      ...(quote && { quote }),
    },
  }
  const prompt = textOf(userMessage)
  const saveUserMessage = () => {
    if (batchMessages) return
    if (skipUserMessageSave) {
      const existing = db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.id, userMessage.id))
        .get()
      if (existing) return
    }
    db.transaction((tx) => {
      saveMessage(threadId, userMessage, new Date(), tx)
      if (settledSteerIds && settledSteerIds.length > 0) {
        tx.delete(pendingSteers).where(inArray(pendingSteers.id, settledSteerIds)).run()
      }
      tx.update(threads)
        .set({
          title: thread.title ?? (prompt.slice(0, 80) || "Untitled"),
          preview: prompt.slice(0, 140),
          activeAt: new Date(),
        })
        .where(eq(threads.id, threadId))
        .run()
    })
    // The person took the desktop back: the phone link has done its job
    if (userMessage.metadata?.handback) void closeTakeoverLink(first.id)
  }
  // Where this thread lives in the app, for notifications
  const href = thread.squadId
    ? `/s/${thread.squadId}/${threadId}`
    : `/a/${first.id}/${threadId}`

  const requestedModel = model?.trim() || null
  const resolvedEffort: EffortLevel | null =
    effort ?? (isEffortLevel(first.effort) ? first.effort : null)
  const ensureRunningDelivery = (): string | null => {
    if (deliveryId) return deliveryId
    try {
      const row = enqueueTurnDelivery({
        threadId,
        agentId: first.id,
        userMessageId: userMessage.id,
        payload: {
          userMessage: userMessage as unknown as Record<string, unknown>,
          channel,
          href,
          requestedModel,
          effort: resolvedEffort,
          routine: routine?.name ?? null,
        },
      })
      markDeliveryRunning(row.id)
      return row.id
    } catch (error) {
      console.error("[xiryn] deliveries: failed to enqueue turn delivery:", error)
      return null
    }
  }
  // Leftover steering continues with the same agent, model and effort
  const next: Run["next"] = {
    agentId: first.id,
    model: requestedModel,
    effort: resolvedEffort,
  }
  // Only the agent answering first runs on the composer's pick
  const modelOf = (agent: Agent) =>
    requestedModel && agent.id === first.id ? requestedModel : agent.model

  // Registers a pending batch only after validation passes and m1 is persisted
  // to SQLite, so startup failures never silently drop a joined PATCH and Stop
  // during async startup (`sightOf`, `drainLingeringHarness`) never loses a
  // message.
  const registerOwnPending = () => {
    let resolveStarted!: (run: Run | null) => void
    const started = new Promise<Run | null>((resolve) => {
      resolveStarted = resolve
    })
    const pending: PendingBatch = {
      messages: [userMessage],
      next,
      channel,
      routine,
      externalSessionId: thread.externalSessionId,
      cancelled: false,
      started,
      listeners: new Set(),
    }
    pendingBatches().set(threadId, pending)
    return {
      pending,
      complete(run: Run) {
        handoffPendingBatch(threadId, run, pending)
        resolveStarted(run)
      },
      abort() {
        if (pendingBatches().get(threadId) === pending) {
          pendingBatches().delete(threadId)
        }
        closeListeners(pending.listeners)
        resolveStarted(null)
      },
    }
  }

  const harness = resolveHarness({ model: modelOf(first) })
  if (harness) {
    const simulatedMissing = isHarnessSimulatedMissing(harness.harness)
    const simulatedSignedOut =
      !simulatedMissing && isHarnessSimulatedSignedOut(harness.harness)
    const binaryPath = simulatedMissing ? null : findHarnessBinary(harness.harness)
    if (!binaryPath && !simulatedSignedOut) {
      throw new TurnError(
        `The \`${harness.harness}\` CLI isn't installed.`,
        428,
        harness.harness
      )
    }
    const auth = await harnessAuthStatus(harness.harness, { binaryPath })
    if (!auth.signedIn) {
      throw new TurnError(
        `Sign in to ${HARNESS_INSTALL_INFO[harness.harness].name} to continue.`,
        428,
        undefined,
        harness.harness
      )
    }
    if (pendingBatch?.cancelled) {
      throw new TurnError("Turn was stopped.", 409)
    }
    if (!pendingBatch) {
      const joined = tryJoinPreTextBatch()
      if (joined) return await joined
    }
    saveUserMessage()
    const activeDeliveryId = ensureRunningDelivery()
    const own = !pendingBatch ? registerOwnPending() : undefined
    const activePending = pendingBatch ?? own?.pending
    let deliveryOwnedByRun = false
    try {
      // Exact (harness, sessionId) binding prevents cross-harness --resume collisions
      const agentDefaultHarness = resolveHarness(first)?.harness ?? null
      const binding = resolveThreadSessionBinding({
        thread: {
          externalSessionId: thread.externalSessionId,
          externalSessionHarness: thread.externalSessionHarness ?? null,
        },
        targetHarness: harness.harness,
        agentDefaultHarness,
        overrideExternalSessionId,
      })
      const resolvedHarnessModel =
        harness.model?.trim() || DEFAULT_HARNESS_MODELS[harness.harness]
      const workerCwd = getWorkerByThreadId(threadId)?.cwd ?? null
      const sessionId = binding.sessionId

      // Reuse an already-warm persistent CLI process for this thread when its
      // config matches, skipping process boot, CLI init, and session reload.
      const existingWarm = lingeringHarnesses().get(threadId)
      const sessionMatches =
        overrideExternalSessionId === undefined
          ? !sessionId || existingWarm?.sessionId === sessionId
          : existingWarm?.sessionId === overrideExternalSessionId
      const canReuseWarm = Boolean(
        existingWarm &&
        !existingWarm.draining &&
        existingWarm.sendTurn &&
        existingWarm.harness === harness.harness &&
        existingWarm.agentId === first.id &&
        existingWarm.agentSignature === agentWarmSignature(first) &&
        existingWarm.model === resolvedHarnessModel &&
        existingWarm.effort === resolvedEffort &&
        existingWarm.permissionMode === (first.permissionMode ?? null) &&
        existingWarm.cwd === workerCwd &&
        sessionMatches
      )
      if (canReuseWarm && existingWarm?.sendTurn) {
        if (activePending?.cancelled) {
          throw new TurnError("Turn was stopped.", 409)
        }
        if (getActiveRun(threadId)) {
          throw new TurnError("An agent is already working in this thread.", 409)
        }
        const batch = activePending
          ? [...activePending.messages]
          : batchMessages
            ? [...batchMessages]
            : [userMessage]
        const harnessPrompt = batchPrompt(batch.map(promptTextOf).filter(Boolean))
        const harnessImages = batch.flatMap(attachedPictures)
        const reused = existingWarm.sendTurn({
          prompt: harnessPrompt,
          images: harnessImages,
          channel,
          next,
          batch,
          routine,
          pendingBatch: activePending,
          deliveryId: activeDeliveryId,
        })
        if (reused) {
          deliveryOwnedByRun = true
          own?.complete(reused)
          return reused
        }
      }

      await drainLingeringHarness(threadId)
      if (activePending?.cancelled) {
        throw new TurnError("Turn was stopped.", 409)
      }
      if (getActiveRun(threadId)) {
        throw new TurnError("An agent is already working in this thread.", 409)
      }
      const batch = activePending
        ? [...activePending.messages]
        : batchMessages
          ? [...batchMessages]
          : [userMessage]
      const harnessPrompt = batchPrompt(batch.map(promptTextOf).filter(Boolean))
      const harnessImages = batch.flatMap(attachedPictures)
      const handoff = !binding.canResume
        ? buildHandoffPacket(threadId, {
            excludeMessageIds: batch.map((m) => m.id),
            reason: binding.reason,
          })
        : null
      const effectivePrompt = prependHandoffToPrompt(handoff, harnessPrompt)
      const run = startHarnessRun({
        threadId,
        agent: first,
        harness,
        prompt: effectivePrompt,
        rawPrompt: harnessPrompt,
        images: harnessImages,
        externalSessionId: sessionId,
        href,
        channel,
        effort: resolvedEffort,
        next,
        batch,
        routine,
        pendingBatch: activePending,
        deliveryId: activeDeliveryId,
      })
      deliveryOwnedByRun = true
      own?.complete(run)
      return run
    } catch (error) {
      if (!deliveryOwnedByRun) {
        finalizeDeliveryById(
          activeDeliveryId,
          activePending?.cancelled
            ? { status: "cancelled", reason: "Turn was stopped." }
            : { status: "failed", error: describeError(error) }
        )
      }
      own?.abort()
      throw error
    }
  }

  // Fail synchronously before anything is saved when the model can't be reached
  const specFor = (agent: Agent) => {
    const spec = resolveModelSpec(modelOf(agent))
    if (!spec) {
      throw new TurnError(
        "No model is configured. Add a provider key to .env or open Settings → Providers."
      )
    }
    return spec
  }
  const firstSpec = specFor(first)
  // A monthly budget holds turns on paid models once it's spent
  const blocked = budgetBlock(firstSpec)
  if (blocked) throw new TurnError(blocked, 402)
  const firstModel = (() => {
    try {
      return createModel(firstSpec)
    } catch (error) {
      throw new TurnError(error instanceof Error ? error.message : String(error))
    }
  })()

  saveUserMessage()
  const activeDeliveryId = ensureRunningDelivery()
  const own = !pendingBatch ? registerOwnPending() : undefined
  const activePending = pendingBatch ?? own?.pending

  let sight: Map<string, boolean>
  let batch: XirynMessage[]
  let history: XirynMessage[]
  let run: Run
  let deliveryOwnedByRun = false
  try {
    // Asked first: from the check below until the run is registered nothing
    // may wait, or two messages at once could both start a turn
    sight = await sightOf(members)
    await drainLingeringHarness(threadId)
    if (activePending?.cancelled) {
      throw new TurnError("Turn was stopped.", 409)
    }
    if (getActiveRun(threadId)) {
      throw new TurnError("An agent is already working in this thread.", 409)
    }
    batch = activePending
      ? [...activePending.messages]
      : batchMessages
        ? [...batchMessages]
        : [userMessage]
    history = loadMessages(threadId)
    run = createRun(threadId, next, {
      batch,
      channel,
      routine,
      deliveryId: activeDeliveryId,
    })
    deliveryOwnedByRun = true
    if (own) {
      own.complete(run)
    } else {
      handoffPendingBatch(threadId, run, activePending)
    }
  } catch (error) {
    if (!deliveryOwnedByRun) {
      finalizeDeliveryById(
        activeDeliveryId,
        activePending?.cancelled
          ? { status: "cancelled", reason: "Turn was stopped." }
          : { status: "failed", error: describeError(error) }
      )
    }
    own?.abort()
    throw error
  }
  const latestMessageId = batch[batch.length - 1]?.id ?? userMessage.id

  /* Delegation: whoever holds the turn owns the tools and the prompt */
  let current = first
  const held = [first.id]
  let brief: string | undefined
  const attention = (
    type: "takeover" | "payment" | "secret",
    agent: Agent,
    reason: string
  ) =>
    emit({
      type,
      threadId,
      href,
      name: agent.name,
      glyph: agent.glyph,
      via: channel,
      reason,
    })
  // Loaded lazily: the bridge itself depends on this module
  const bridge = () => import("@/lib/telegram/bridge")
  const telegramFailed = (error: unknown) =>
    console.error("[xiryn] telegram: notice failed:", error)

  const env: ToolEnv = {
    current: () => current,
    threadId,
    sourceMessageId: latestMessageId,
    onTakeoverRequested: async (agent, reason) => {
      attention("takeover", agent, reason)
      const { notifyTakeover } = await bridge()
      await notifyTakeover({ agent, threadId, squadId: thread.squadId, reason }).catch(
        telegramFailed
      )
    },
    onApprovalRequested: async (agent, approval, methods) => {
      attention(
        "payment",
        agent,
        `Wants to pay ${approval.amount} to ${approval.merchant}: ${approval.purpose ?? ""}`.trim()
      )
      const { notifyPayment } = await bridge()
      await notifyPayment({ agent, squadId: thread.squadId, approval, methods }).catch(
        telegramFailed
      )
    },
    onSecretRequested: async (agent, request) => {
      attention("secret", agent, request.reason)
      const { notifySecret } = await bridge()
      await notifySecret({ agent, threadId, squadId: thread.squadId, request }).catch(
        telegramFailed
      )
    },
  }

  const squadContext = (agent: Agent) =>
    thread.squad
      ? {
          squad: thread.squad as Squad,
          members,
          delegatedFrom: held.filter((id) => id !== agent.id),
          brief,
        }
      : undefined

  const capabilitiesFor = (agent: Agent): Capabilities => ({
    ...capabilities,
    sight: sight.get(agent.id) ?? true,
  })

  // Accumulated across steps so stopped and failed turns are still metered.
  // Priced call by call, at the rate of whichever model made the call: a
  // squad can hand the turn to an agent on another model, and a bot can
  // message one on another model.
  const usage = createUsageMeter(getCustomPrices())
  let activeSpec = firstSpec
  const addUsage = (step: LanguageModelUsage, spec = activeSpec) => usage.add(step, spec)
  // One counter for the whole turn, messages sent by recipients included
  const messenger = createMessenger({
    channel,
    addUsage,
    abortSignal: run.controller.signal,
    describeError,
  })

  const tools: ToolSet = {
    ...(capabilities.workstation
      ? { ...createWorkstationTools(env), ...createVaultTools(env) }
      : {}),
    ...createMemoryTools(env),
    ...(capabilities.web ? createWebTools() : {}),
    // A routine's own runs don't schedule more routines
    ...(routine ? {} : createRoutineTools(env)),
    ...createIssueTools(env),
    ...(capabilities.runAgy ? createRunAgyTool(env, { channel }) : {}),
    ...(thread.squad
      ? createDelegateTool((targetId, handoverBrief) => {
          const target = members.find((member) => member.id === targetId)
          if (!target) throw new Error("No agent in this squad has that id.")
          if (held.includes(target.id)) {
            throw new Error(
              `${target.name} already had this request. Handle it yourself.`
            )
          }
          // Validate the target's model now, so a broken config fails the call
          createModel(specFor(target))
          current = target
          held.push(target.id)
          brief = handoverBrief
          return { agentId: target.id, name: target.name }
        })
      : {}),
    ...createMessageBotTool((to, text) => messenger.send(current, to, text)),
  }
  const blindTools = Object.keys(tools).filter((name) => !SIGHT_TOOLS.includes(name))
  const toolsFor = (agent: Agent) =>
    sight.get(agent.id) === false ? blindTools : Object.keys(tools)

  emit({
    type: "turn-started",
    threadId,
    href,
    name: first.name,
    glyph: first.glyph,
    via: channel,
  })

  let failure: string | null = null
  let appliedAgentId = first.id
  const maxSteps = getMaxSteps()

  // Steering read so far: before which step, and the message it became at
  // which point of the step history (which only ever grows at the end)
  const steered: { step: number; at: number; steers: Steer[]; message: ModelMessage }[] =
    []
  const withSteering = (stepMessages: ModelMessage[]) => {
    if (steered.length === 0) return stepMessages
    const out = [...stepMessages]
    steered.forEach((entry, offset) => out.splice(entry.at + offset, 0, entry.message))
    return out
  }

  try {
    const baseHistory =
      skipUserMessageSave && history.at(-1)?.id !== userMessage.id
        ? [...history.filter((m) => m.id !== userMessage.id), userMessage]
        : history
    const modelHistory = collapseBatchForModel(baseHistory, batch)
    const initialMessages = await convertToModelMessages(
      inlineUploads(
        splitSteers(
          pruneScreens(frameQuotes(frameRoutineRuns(modelHistory.filter(isModelInput))))
        )
      ),
      { tools, ignoreIncompleteToolCalls: true }
    )
    if (run.batchReplaced || run.controller.signal.aborted) {
      finalizeRunDelivery(run, {
        status: "cancelled",
        reason: run.batchReplaced ? "Replaced by pre-text batch" : "Turn stopped",
      })
      settleSteers(run)
      finish(run)
      return run
    }
    const feedback = reactionFeedback(threadId)
    if (feedback) markReactionsReported(threadId)
    const instructionsFor = (agent: Agent, suffix = "") =>
      [buildInstructions(agent, capabilitiesFor(agent), squadContext(agent)), feedback]
        .filter(Boolean)
        .join("\n\n") + suffix

    const result = streamText({
      model: firstModel,
      instructions: instructionsFor(first),
      messages: forProvider(firstSpec, initialMessages),
      tools,
      activeTools: toolsFor(first),
      ...effortProviderOptions(firstSpec, resolvedEffort),
      // The turn also ends when the agent needs the person: its screen,
      // a payment decision or a detail only they have
      stopWhen: [
        isStepCount(maxSteps),
        hasToolCall("request_takeover"),
        hasToolCall("request_payment_approval"),
        hasToolCall("request_secret"),
      ],
      abortSignal: run.controller.signal,
      prepareStep: ({ messages: stepMessages, stepNumber }) => {
        // The last step answers instead of acting, so a long task always
        // ends with what was found and what's left
        const lastStep = stepNumber === maxSteps - 1
        const delegated = current.id !== appliedAgentId
        if (delegated) activeSpec = specFor(current)
        // What the person sent meanwhile is read before this step, and stays
        // in the history of every step after it
        const steers = run.steers.splice(0)
        if (steers.length > 0) {
          markSteersRead(steers)
          const { images } = joinSteers(steers)
          const text = batchPrompt(steers.map((steer) => steer.text).filter(Boolean))
          steered.push({
            step: stepNumber,
            at: stepMessages.length,
            steers,
            message: {
              role: "user",
              content: [
                { type: "text", text: steerPrompt(text) },
                ...images.flatMap((image) => {
                  const url = uploadDataUrl(image)
                  return url
                    ? [
                        {
                          type: "file" as const,
                          mediaType: image.mediaType,
                          data: new URL(url),
                        },
                      ]
                    : []
                }),
              ],
            },
          })
        }
        // Long tool loops resend everything each step; keep it lean
        const compacted = forProvider(
          activeSpec,
          compactContext(withSteering(stepMessages))
        )
        // Whoever holds the turn gets the tools their model can use
        const activeTools = toolsFor(current)
        if (!delegated && !lastStep) return { messages: compacted, activeTools }
        appliedAgentId = current.id
        return {
          messages: compacted,
          activeTools,
          // After a delegation the next step runs as the new agent, on its model
          ...(delegated && { model: createModel(specFor(current)) }),
          instructions: instructionsFor(current, lastStep ? LAST_STEP : ""),
          ...(lastStep && answerOnly(activeSpec)),
        }
      },
      // Counted per model call, so a turn stopped mid-tool is still metered
      onLanguageModelCallEnd: (call) => addUsage(call.usage),
      onStepEnd: (step) => {
        usage.steps++
        usage.toolCalls += step.toolCalls.length
      },
      onError: ({ error }) => {
        failure = describeError(error, activeSpec)
        console.error(`[xiryn] turn failed in thread ${threadId}:`, error)
      },
    })

    const answered = answerIfSilent(result, (responseMessages) => {
      if (failure || run.controller.signal.aborted) return null
      return streamText({
        model: createModel(activeSpec),
        instructions: instructionsFor(current, NO_ANSWER),
        messages: forProvider(
          activeSpec,
          compactContext([
            ...initialMessages,
            ...responseMessages,
            // Only the model sees this; it isn't saved to the thread
            { role: "user", content: "Reply with your answer now." },
          ])
        ),
        tools,
        ...answerOnly(activeSpec),
        abortSignal: run.controller.signal,
        onLanguageModelCallEnd: (call) => addUsage(call.usage),
        onStepEnd: () => {
          usage.steps++
        },
        onError: ({ error }) => {
          failure = describeError(error, activeSpec)
          console.error(`[xiryn] turn failed in thread ${threadId}:`, error)
        },
      })
    })

    const stream = toUIMessageStream<ToolSet, XirynMessage>({
      stream: answered,
      originalMessages: baseHistory,
      generateMessageId: () => nanoid(),
      messageMetadata: ({ part }) => {
        if (part.type === "start") return { agentId: first.id, model: firstSpec }
        if (part.type === "finish") {
          return {
            agentId: first.id,
            model: firstSpec,
            usage: { input: usage.input, output: usage.output, cached: usage.cached },
            cost: usage.cost,
            durationMs: Date.now() - run.startedAt,
          }
        }
        return undefined
      },
      onError: (error) => describeError(error, activeSpec),
      onEnd: ({ responseMessage, isAborted }) => {
        if (run.batchReplaced) {
          finalizeRunDelivery(run, {
            status: "cancelled",
            reason: "Replaced by pre-text batch",
          })
          return
        }
        const durationMs = Date.now() - run.startedAt
        const reply = {
          ...responseMessage,
          // A model that wrote ```ghost-task blocks instead of calling
          // issue_create still gets real issues and task cards
          parts: placeSteers(responseMessage.parts, steered).map((part) =>
            part.type === "text" && part.text.includes("```")
              ? { ...part, text: createIssuesFromReplyText(part.text, current.id).text }
              : part
          ),
          metadata: {
            ...responseMessage.metadata,
            agentId: first.id,
            model: firstSpec,
            usage: { input: usage.input, output: usage.output, cached: usage.cached },
            cost: usage.cost,
            durationMs,
          },
        } as XirynMessage

        const savedReplyId =
          reply.parts.length > 0 ? saveReply(threadId, trimActionScreens(reply)) : null

        const replyPlainText = textOf(reply)
        const preview = previewText(replyPlainText, 140)
        db.update(threads)
          .set({
            activeAt: new Date(),
            ...(preview && { preview }),
          })
          .where(eq(threads.id, threadId))
          .run()

        const turnStatus = failure ? "failed" : isAborted ? "stopped" : "completed"
        if (failure) {
          finalizeRunDelivery(run, { status: "failed", error: failure })
        } else if (isAborted) {
          finalizeRunDelivery(run, { status: "cancelled", reason: "Turn stopped" })
        } else {
          finalizeRunDelivery(run, { status: "settled" })
        }
        db.insert(turns)
          .values({
            // Shares the run's id, so a routine's history can find it
            id: run.id,
            threadId,
            agentId: first.id,
            model: firstSpec,
            inputTokens: usage.input,
            outputTokens: usage.output,
            reasoningTokens: usage.reasoning,
            cachedTokens: usage.cached,
            steps: usage.steps,
            toolCalls: usage.toolCalls,
            durationMs,
            costMicros: usage.cost === null ? null : toMicros(usage.cost),
            status: turnStatus,
            error: failure,
          })
          .run()

        // Tell the person, wherever they are. Stopping a turn yourself needs
        // no news, and a hand-off has already sent its own.
        const handedOver = reply.parts.some((part) =>
          [
            "tool-request_takeover",
            "tool-request_payment_approval",
            "tool-request_secret",
          ].includes(part.type)
        )
        if (!isAborted && !handedOver) {
          emit({
            type: "turn-finished",
            threadId,
            href,
            name: current.name,
            glyph: current.glyph,
            via: channel,
            preview: previewText(
              reply.parts
                .flatMap((part) => (part.type === "text" ? [part.text] : []))
                .join("\n\n")
            ),
            ok: !failure,
            ...(failure && { error: failure }),
            durationMs,
            model: firstSpec,
          })
          if (channel !== "telegram") {
            import("@/lib/telegram/bridge")
              .then(({ notifyFinished }) =>
                notifyFinished({
                  name: current.name,
                  agentId: current.id,
                  squadId: thread.squadId,
                  threadId,
                  // Line breaks kept, so tables and lists format on Telegram
                  reply: reply.parts
                    .flatMap((part) => (part.type === "text" ? [part.text] : []))
                    .join("\n\n")
                    .trim(),
                  error: failure,
                  durationMs,
                  always: !!routine,
                })
              )
              .catch((error) =>
                console.error("[xiryn] telegram: finished notice failed:", error)
              )
          }
        }

        // Background memory learning: fire-and-forget so the reply never waits
        const userPlainText = batch.map(textOf).filter(Boolean).join("\n")
        if (
          turnStatus === "completed" &&
          !run.batchReplaced &&
          savedReplyId &&
          replyPlainText.length > 0
        ) {
          void learnFromTurn({
            threadId,
            agentId: current.id,
            sourceMessageId: latestMessageId,
            userText: userPlainText,
            replyText: replyPlainText,
            modelSpec: firstSpec,
            via: channel,
            turnStatus,
            batchReplaced: run.batchReplaced,
            onMemorySaved: (saved) => {
              appendMemorySavedPart(savedReplyId, saved)
            },
          }).catch((error) => {
            console.error(`[xiryn] memory learning failed in thread ${threadId}:`, error)
          })
        }
      },
    })

    // Drain the stream in the background, whoever is (or isn't) listening
    void (async () => {
      const reader = stream.getReader()
      // Steering shows in the reply right before the step that read it
      let stepsStarted = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (run.batchReplaced) continue
          if (value.type === "start-step") {
            for (const entry of steered) {
              if (entry.step !== stepsStarted) continue
              for (const steer of entry.steers) publish(run, steerPart(steer))
            }
            stepsStarted++
          }
          publish(run, value)
        }
      } catch (error) {
        if (!run.batchReplaced) {
          const detail = describeError(error)
          publish(run, { type: "error", errorText: detail })
          finalizeRunDelivery(
            run,
            run.controller.signal.aborted
              ? { status: "cancelled", reason: "Turn stopped" }
              : { status: "failed", error: detail }
          )
        } else {
          finalizeRunDelivery(run, {
            status: "cancelled",
            reason: "Replaced by pre-text batch",
          })
        }
      } finally {
        if (run.batchReplaced) {
          finalizeRunDelivery(run, {
            status: "cancelled",
            reason: "Replaced by pre-text batch",
          })
        } else if (run.controller.signal.aborted) {
          finalizeRunDelivery(run, { status: "cancelled", reason: "Turn stopped" })
        } else if (failure) {
          finalizeRunDelivery(run, { status: "failed", error: failure })
        } else {
          finalizeRunDelivery(run, { status: "settled" })
        }
        settleSteers(run)
        finish(run)
      }
    })()
  } catch (error) {
    finalizeRunDelivery(
      run,
      run.batchReplaced
        ? { status: "cancelled", reason: "Replaced by pre-text batch" }
        : run.controller.signal.aborted
          ? { status: "cancelled", reason: "Turn stopped" }
          : { status: "failed", error: describeError(error) }
    )
    settleSteers(run)
    finish(run)
    throw error
  }

  return run
}

/* ───────────────────────── harness turns ─────────────────────────
 * A turn on a native CLI harness: `claude` / `agy` does the work (its own
 * tools, its own model) and its output streams through the same run
 * buffer as a BYOK turn. Its session id is kept so the next message in
 * this thread resumes the same session.
 * ────────────────────────────────────────────────────────────────── */

// Agents already told their Claude Code can't take their permission mode
const permissionFallbackNoted = new Set<string>()

// The one-time note for a turn that fell back to Ask mode; null once the
// agent has had it in this server process
export function permissionFallbackNote(agent: Pick<Agent, "id" | "name">) {
  if (permissionFallbackNoted.has(agent.id)) return null
  permissionFallbackNoted.add(agent.id)
  return `This version of Claude Code doesn't support auto permissions, so ${agent.name} is running in Ask mode. Update Claude Code to fix this.`
}

export function harnessSystemPrompt(
  agent: Agent,
  query?: string,
  options?: { threadId?: string; hasMcpTool?: boolean }
) {
  return [
    `You are ${agent.name}, ${agent.role}.`,
    agent.instructions?.trim(),
    memoryPrompt(agent.id, undefined, query ? { query } : undefined),
    options?.threadId
      ? historyRecallPrompt({
          threadId: options.threadId,
          hasMcpTool: options.hasMcpTool ?? true,
        })
      : null,
    ghostFormattingPrompt(),
  ]
    .filter(Boolean)
    .join("\n\n")
}

function resolveHistoryMcpConfigPath(
  harness: HarnessId,
  threadId: string,
  agentId: string
): string | null {
  if (harness !== "claude") return null
  try {
    return writeHistoryMcpConfig({ threadId, agentId })
  } catch (error) {
    console.error("[xiryn] history-mcp: failed to write config:", error)
    return null
  }
}

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
}

// Copies an image a harness tool wrote (agy's `generate_image`) into
// data/generated/, so /api/media serves it and it outlives the CLI's temp files
export function registerGeneratedImage(
  source: string,
  dir = path.join(DATA_DIR, "generated")
): { url: string; mediaType: string; filename: string } | null {
  const ext = path.extname(source).toLowerCase()
  const mediaType = IMAGE_TYPES[ext]
  if (!mediaType) return null
  try {
    if (!fs.statSync(source).isFile()) return null
    fs.mkdirSync(dir, { recursive: true })
    const filename = `${nanoid()}${ext}`
    fs.copyFileSync(source, path.join(dir, filename))
    return { url: `/api/media/generated/${filename}`, mediaType, filename }
  } catch {
    return null
  }
}

function startHarnessRun({
  threadId,
  agent,
  harness,
  prompt,
  rawPrompt,
  images,
  externalSessionId,
  href,
  channel,
  effort = null,
  next,
  batch,
  routine,
  pendingBatch,
  deliveryId = null,
}: {
  threadId: string
  agent: Agent
  harness: HarnessSpec
  prompt: string
  rawPrompt?: string
  images?: HarnessImage[]
  externalSessionId: string | null
  href: string
  channel: "web" | "telegram"
  effort?: EffortLevel | null
  next: Run["next"]
  batch: XirynMessage[]
  routine?: { id: string; name: string }
  pendingBatch?: PendingBatch
  deliveryId?: string | null
}): Run {
  const model = harnessSpecString(harness)
  const rawTurnPrompt = rawPrompt ?? prompt
  const mcpConfigPath = resolveHistoryMcpConfigPath(harness.harness, threadId, agent.id)
  const harnessSystem = harnessSystemPrompt(agent, rawTurnPrompt, {
    threadId,
    hasMcpTool: Boolean(mcpConfigPath),
  })
  const worker = getWorkerByThreadId(threadId)
  if (worker && worker.status !== "working")
    updateWorker(worker.id, { status: "working" })

  const run = createRun(threadId, next, {
    batch,
    channel,
    routine,
    initialExternalSessionId: externalSessionId,
    deliveryId,
  })
  run.harness = harness.harness
  handoffPendingBatch(threadId, run, pendingBatch)
  emit({
    type: "turn-started",
    threadId,
    href,
    name: agent.name,
    glyph: agent.glyph,
    via: channel,
  })

  const messageId = nanoid()
  // An image tool closes the open text part; text after it streams under a
  // fresh id, so the pre-image narration never merges with the real reply
  const textId = nanoid()
  publish(run, {
    type: "start",
    messageId,
    messageMetadata: { agentId: agent.id, model },
  })
  publish(run, { type: "text-start", id: textId })

  // Current session id; side replies and warm reuse track this
  let currentRun = run
  let currentChannel = channel
  let currentRoutine = routine
  let currentNext = next
  let activeSessionId: string | null = externalSessionId
  let onSessionReady: (() => void) | null = null
  const resolvedHarnessModel =
    harness.model?.trim() || DEFAULT_HARNESS_MODELS[harness.harness]
  let lingeringEntry: LingeringHarness | null = null
  const keepSession = (sessionId: string) => {
    if (currentRun.batchReplaced) return
    activeSessionId = sessionId
    if (lingeringEntry) lingeringEntry.sessionId = sessionId
    db.update(threads)
      .set({
        externalSessionId: sessionId,
        externalSessionHarness: harness.harness,
      })
      .where(eq(threads.id, threadId))
      .run()
    if (worker) updateWorker(worker.id, { externalSessionId: sessionId })
    onSessionReady?.()
  }
  const clearSession = () => {
    activeSessionId = null
    if (lingeringEntry) lingeringEntry.sessionId = null
    db.update(threads)
      .set({
        externalSessionId: null,
        externalSessionHarness: null,
      })
      .where(eq(threads.id, threadId))
      .run()
    if (worker) updateWorker(worker.id, { externalSessionId: null })
  }

  void (async () => {
    let failure: string | null = null
    let exitCode = 1
    let usage: HarnessUsage | null = null
    // With steering and side replies, the reply is saved in order: text,
    // what the person sent, its side reply (if any), and the later text
    type Piece =
      | { kind: "text"; text: string }
      | { kind: "steer"; steer: Steer }
      | { kind: "side-reply"; data: SideReplyData }
    type TurnState = {
      run: Run
      messageId: string
      textId: string | null
      preImageText: string
      postImageText: string | null
      imageParts: {
        type: "file"
        mediaType: string
        url: string
        filename: string
      }[]
      capturedSources: Set<string>
      forming: { id: string; prompt?: string } | null
      pieces: Piece[]
      pieceText: string
      usage: HarnessUsage | null
      settled: boolean
      isLate: boolean
      onAbort: () => void
    }
    const processController = new AbortController()
    let processControls: {
      endInput: () => void
      kill: () => void
      sendMessage: (content: string, images?: HarnessImage[]) => boolean
      streamInput: boolean
    } | null = null
    let endProcess!: () => void
    const processEnded = new Promise<void>((resolve) => (endProcess = resolve))
    let suppressLateWake = false
    let permissionFallback = false
    let permissionNoteAdded = false
    let activeTurn: TurnState | null = null
    let rawPushSteer: ((steer: HarnessSteer) => boolean) | null = null
    const attachAbort = (targetRun: Run) => {
      const onAbort = () => {
        if (activeTurn?.run === targetRun && !activeTurn.settled) {
          processController.abort()
        }
      }
      if (targetRun.controller.signal.aborted) onAbort()
      else targetRun.controller.signal.addEventListener("abort", onAbort, { once: true })
      return onAbort
    }
    const createTurnState = (
      targetRun: Run,
      targetMessageId: string,
      targetTextId: string,
      isLate = false
    ): TurnState => {
      const state: TurnState = {
        run: targetRun,
        messageId: targetMessageId,
        textId: targetTextId,
        preImageText: "",
        postImageText: null,
        imageParts: [],
        capturedSources: new Set<string>(),
        forming: null,
        pieces: [],
        pieceText: "",
        usage: null,
        settled: false,
        isLate,
        onAbort: () => {},
      }
      state.onAbort = attachAbort(targetRun)
      return state
    }
    let currentTurn: TurnState = createTurnState(run, messageId, textId, false)
    activeTurn = currentTurn
    // Steers whose `data-steer` bubble was already emitted (normal read or side reply)
    const shownSteerIds = new Set<string>()
    // Steers whose side reply succeeded (main echo should not duplicate or re-answer)
    const sideRepliedIds = new Set<string>()
    // Ends the text so far and shows the steering the agent just read
    const markRead = (steers: Steer[]) => {
      markSteersRead(steers)
      if (currentTurn.textId)
        publish(currentRun, { type: "text-end", id: currentTurn.textId })
      currentTurn.textId = null
      currentTurn.pieces.push({ kind: "text", text: currentTurn.pieceText })
      currentTurn.pieceText = ""
      for (const steer of steers) {
        shownSteerIds.add(steer.id)
        logSteer(currentRun, "read", steer.id)
        publish(currentRun, steerPart(steer))
        currentTurn.pieces.push({ kind: "steer", steer })
      }
    }
    // Claude Code gets steering written to its stdin right away and reads it
    // at its next step, for as long as it may still be working (background
    // tasks included). If a pushed steer is not echoed within SIDE_REPLY_AFTER_MS,
    // a forked side reply answers it while the main turn keeps running.
    // agy has no fork-capable resume and cannot take stdin steers mid-turn.
    const claude = harness.harness === "claude"
    let mainText = ""
    const mainTools: string[] = []
    let mainEnded = false
    const sideReplyTimers = new Map<string, ReturnType<typeof setTimeout>>()
    const sideReplyQueue: Steer[] = []
    let sideReplyActive: Promise<void> | null = null
    let runningSideReply: {
      id: string
      controller: AbortController
      cancelled: boolean
    } | null = null

    const clearSideReplyTimer = (id: string) => {
      const timer = sideReplyTimers.get(id)
      if (timer) clearTimeout(timer)
      sideReplyTimers.delete(id)
    }
    const clearAllSideReplyTimers = () => {
      for (const timer of sideReplyTimers.values()) clearTimeout(timer)
      sideReplyTimers.clear()
    }
    const updatePendingSideReply = (
      ids: string | readonly string[],
      values: {
        sideReplyStatus: "running" | "done" | "failed" | null
        sideReplyText?: string | null
        sideReplySummary?: string | null
        readAt?: Date
      }
    ) => {
      const list = typeof ids === "string" ? [ids] : [...ids]
      if (list.length === 0) return
      try {
        db.update(pendingSteers).set(values).where(inArray(pendingSteers.id, list)).run()
      } catch (error) {
        console.error("[xiryn] side-reply: couldn't update pending_steers:", error)
      }
    }

    const batchMembers = (primaryId: string, fallback?: Steer): Steer[] => {
      const grouped = currentRun.sentBatches.get(primaryId)
      if (grouped && grouped.length > 0) return grouped
      const found = currentRun.sent.find((s) => s.id === primaryId)
      if (found) return [found]
      return fallback ? [fallback] : []
    }

    const removeSentMembers = (primaryId: string, members: readonly Steer[]) => {
      const ids = new Set(members.map((m) => m.id))
      for (let i = currentRun.sent.length - 1; i >= 0; i--) {
        if (ids.has(currentRun.sent[i].id)) currentRun.sent.splice(i, 1)
      }
      currentRun.sentBatches.delete(primaryId)
    }

    const drainSideReplies = async () => {
      const targetRun = currentRun
      const targetTurn = currentTurn
      while (sideReplyQueue.length > 0) {
        if (targetRun.controller.signal.aborted || !activeSessionId) break
        const steer = sideReplyQueue.shift()!
        if (
          shownSteerIds.has(steer.id) ||
          !targetRun.sent.some((s) => s.id === steer.id)
        ) {
          continue
        }
        const members = batchMembers(steer.id, steer)
        const memberIds = members.map((m) => m.id)
        const sessionId = activeSessionId
        for (const member of members) shownSteerIds.add(member.id)
        updatePendingSideReply(memberIds, { sideReplyStatus: "running" })
        logSteer(
          targetRun,
          "side-reply-start",
          memberIds.join(","),
          ` session=${sessionId}`
        )

        if (targetTurn.textId)
          publish(targetRun, { type: "text-end", id: targetTurn.textId })
        targetTurn.textId = null
        if (targetTurn.pieceText) {
          targetTurn.pieces.push({ kind: "text", text: targetTurn.pieceText })
          targetTurn.pieceText = ""
        }
        for (const member of members) {
          publish(targetRun, steerPart(member))
          targetTurn.pieces.push({ kind: "steer", steer: member })
        }

        const sideData: SideReplyData = {
          id: steer.id,
          status: "streaming",
          text: "",
        }
        const sidePiece: Piece = { kind: "side-reply", data: sideData }
        targetTurn.pieces.push(sidePiece)
        publish(targetRun, sideReplyPart({ ...sideData }))

        const sideController = new AbortController()
        const onRunAbort = () => sideController.abort()
        if (targetRun.controller.signal.aborted) sideController.abort()
        else
          targetRun.controller.signal.addEventListener("abort", onRunAbort, {
            once: true,
          })
        const currentSide = {
          id: steer.id,
          controller: sideController,
          cancelled: false,
        }
        runningSideReply = currentSide

        let sideError: string | null = null
        let sideResult: Awaited<ReturnType<typeof runHarnessTurn>> | null = null
        try {
          const turnNote = runningTurnNote(mainText, mainTools)
          sideResult = await runHarnessTurn({
            harness: "claude",
            model: harness.model,
            prompt: steer.text,
            images: steerHarnessImages(steer.images ?? []),
            systemPrompt: [
              harnessSystemPrompt(agent, steer.text, {
                threadId,
                hasMcpTool: Boolean(mcpConfigPath),
              }),
              SIDE_REPLY_SYSTEM_NOTE,
              turnNote,
            ]
              .filter(Boolean)
              .join("\n\n"),
            externalSessionId: sessionId,
            forkSession: true,
            effort,
            permissionMode: agent.permissionMode,
            mcpConfigPath,
            cwd: worker?.cwd,
            signal: sideController.signal,
            inputIdleMs: 0,
            onText: (delta) => {
              if (currentSide.cancelled) return
              sideData.text += delta
              publish(targetRun, sideReplyPart({ ...sideData }))
            },
          })
        } catch (error) {
          if (!currentSide.cancelled && !targetRun.controller.signal.aborted) {
            sideError = error instanceof Error ? error.message : String(error)
          }
        } finally {
          targetRun.controller.signal.removeEventListener("abort", onRunAbort)
          if (runningSideReply === currentSide) runningSideReply = null
        }

        if (currentSide.cancelled) {
          const pieceIdx = targetTurn.pieces.indexOf(sidePiece)
          if (pieceIdx !== -1) targetTurn.pieces.splice(pieceIdx, 1)
          sideData.status = "done"
          sideData.text = ""
          publish(targetRun, sideReplyPart({ id: steer.id, status: "done", text: "" }))
          continue
        }

        if (targetRun.controller.signal.aborted) break

        if (sideResult && (sideResult.error || sideResult.exitCode !== 0)) {
          sideError = sideResult.error ?? `claude exited with code ${sideResult.exitCode}`
        } else if (sideResult && !sideError) {
          const finalText = cleanHarnessImageReply(
            sideData.text || sideResult.text,
            null,
            new Set()
          )
          sideData.text = finalText
          sideData.status = "done"
          publish(targetRun, sideReplyPart({ ...sideData }))

          const summary = sideReplySummary(finalText)
          for (const member of members) sideRepliedIds.add(member.id)
          removeSentMembers(steer.id, members)
          const now = new Date()
          updatePendingSideReply(steer.id, {
            readAt: now,
            sideReplyStatus: "done",
            sideReplyText: finalText,
            sideReplySummary: summary,
          })
          const otherIds = memberIds.filter((memberId) => memberId !== steer.id)
          if (otherIds.length > 0) {
            updatePendingSideReply(otherIds, {
              readAt: now,
              sideReplyStatus: "done",
              sideReplyText: null,
              sideReplySummary: summary,
            })
          }
          logSteer(targetRun, "side-reply-done", memberIds.join(","))
          const noteSent = targetRun.pushAnsweredNote?.(
            steer.id,
            sideReplyAnsweredNote(summary)
          )
          logSteer(targetRun, "answered-note", steer.id, ` sent=${Boolean(noteSent)}`)
        }

        if (sideError && !targetRun.controller.signal.aborted) {
          sideData.status = "error"
          sideData.error = `Couldn't reply right now (${sideError.slice(0, 120)}). Your message is still queued for the main reply.`
          publish(targetRun, sideReplyPart({ ...sideData }))
          updatePendingSideReply(memberIds, { sideReplyStatus: "failed" })
          logSteer(
            targetRun,
            "side-reply-failed",
            memberIds.join(","),
            ` error=${JSON.stringify(sideError.slice(0, 120))}`
          )
        }
      }
    }

    const kickSideReplies = () => {
      if (sideReplyActive) return
      if (
        sideReplyQueue.length === 0 ||
        !activeSessionId ||
        currentRun.controller.signal.aborted
      )
        return
      sideReplyActive = drainSideReplies().finally(() => {
        sideReplyActive = null
        if (
          sideReplyQueue.length > 0 &&
          activeSessionId &&
          !currentRun.controller.signal.aborted &&
          !mainEnded
        ) {
          kickSideReplies()
        }
      })
    }

    const scheduleSideReply = (steer: Steer) => {
      if (
        !claude ||
        mainEnded ||
        currentRun.closing ||
        currentRun.controller.signal.aborted
      )
        return
      if (sideReplyTimers.has(steer.id) || shownSteerIds.has(steer.id)) return
      const targetRun = currentRun
      const timer = setTimeout(() => {
        sideReplyTimers.delete(steer.id)
        if (
          mainEnded ||
          currentRun !== targetRun ||
          targetRun.closing ||
          targetRun.controller.signal.aborted ||
          shownSteerIds.has(steer.id)
        ) {
          return
        }
        if (!targetRun.sent.some((s) => s.id === steer.id)) return
        sideReplyQueue.push(steer)
        kickSideReplies()
      }, sideReplyAfterMs())
      sideReplyTimers.set(steer.id, timer)
    }

    const attachClaudeRunHooks = (targetRun: Run) => {
      if (!claude) return
      targetRun.onSteerPushed = scheduleSideReply
      onSessionReady = kickSideReplies
      targetRun.controller.signal.addEventListener(
        "abort",
        () => {
          clearAllSideReplyTimers()
          sideReplyQueue.length = 0
        },
        { once: true }
      )
    }
    attachClaudeRunHooks(currentRun)

    const nextMessage = claude
      ? () => {
          if (currentRun.controller.signal.aborted) return null
          const steers = currentRun.steers.splice(0)
          if (steers.length === 0) return null
          const ids = steers.map((steer) => steer.id).join(",")
          logSteer(currentRun, "settled", ids, " into=follow-up")
          markRead(steers)
          const { text, images } = joinSteers(steers)
          return { text: steerPrompt(text), images: steerHarnessImages(images) }
        }
      : undefined
    const attachSteerPush = (targetRun: Run, push: (steer: HarnessSteer) => boolean) => {
      targetRun.pushSteer = (steer) =>
        push({
          id: steer.id,
          text: steerPrompt(steer.text),
          images: steerHarnessImages(steer.images ?? []),
        })
      targetRun.pushAnsweredNote = (id, noteText) =>
        push({ id, text: noteText, answered: true })
      const queued = targetRun.steers.splice(0)
      if (queued.length > 0) {
        const primaryId = queued[0].id
        const combinedText = batchPrompt(queued.map((s) => s.text).filter(Boolean))
        const combinedImages = queued.flatMap((s) => s.images ?? [])
        const combined: Steer =
          combinedImages.length > 0
            ? { id: primaryId, text: combinedText, images: combinedImages }
            : { id: primaryId, text: combinedText }
        const reason = pushSteer(targetRun, combined)
        if (reason === null) {
          targetRun.sent.push(...queued)
          targetRun.sentBatches.set(primaryId, queued)
          scheduleSideReply(combined)
        } else {
          targetRun.steers.push(...queued)
        }
        logSteer(
          targetRun,
          reason ? "held" : "pushed",
          queued.map((s) => s.id).join(","),
          reason ? ` reason=${reason}` : ""
        )
      }
    }
    // Steering that came before the push was ready is written now, once
    const onSteerReady = claude
      ? (push: (steer: HarnessSteer) => boolean) => {
          rawPushSteer = push
          attachSteerPush(currentRun, push)
        }
      : undefined
    // Shown only once claude echoes it back, never when it's written
    const onSteerRead = (id: string) => {
      clearSideReplyTimer(id)
      const queuedIdx = sideReplyQueue.findIndex((steer) => steer.id === id)
      if (queuedIdx !== -1) {
        sideReplyQueue.splice(queuedIdx, 1)
        logSteer(currentRun, "side-reply-skipped", id, " reason=main-read")
      }
      const members = batchMembers(id)
      const memberIds = members.map((m) => m.id)
      if (sideRepliedIds.has(id)) {
        removeSentMembers(id, members)
        return
      }
      if (runningSideReply && runningSideReply.id === id) {
        runningSideReply.cancelled = true
        runningSideReply.controller.abort()
        logSteer(
          currentRun,
          "side-reply-cancelled",
          memberIds.join(","),
          " reason=main-read"
        )
        removeSentMembers(id, members)
        updatePendingSideReply(memberIds, {
          readAt: new Date(),
          sideReplyStatus: null,
        })
        logSteer(currentRun, "read", memberIds.join(","))
        return
      }
      if (members.length === 0) return
      removeSentMembers(id, members)
      if (shownSteerIds.has(id)) {
        // Side reply failed, so the user bubble is already shown; mark read only
        markSteersRead(members)
        logSteer(currentRun, "read", memberIds.join(","))
        return
      }
      markRead(members)
    }
    const publishForming = (
      targetRun: Run,
      id: string,
      data: { prompt?: string; status: "forming" | "done"; url?: string }
    ) => publish(targetRun, { type: "data-image-forming", id, data: { id, ...data } })
    const ensureActiveTurn = (): TurnState | null => {
      if (activeTurn && !activeTurn.settled) return activeTurn
      if (suppressLateWake || processController.signal.aborted) return null
      if (lingeringEntry && lingeringHarnesses().get(threadId) === lingeringEntry) {
        lingeringHarnesses().delete(threadId)
      }
      if (worker && worker.status !== "working") {
        updateWorker(worker.id, { status: "working" })
      }
      const lateRun = createRun(threadId, currentNext, {
        batch: [],
        channel: currentChannel,
        routine: currentRoutine,
        initialExternalSessionId: activeSessionId,
      })
      lateRun.harness = harness.harness
      emit({
        type: "turn-started",
        threadId,
        href,
        name: agent.name,
        glyph: agent.glyph,
        via: currentChannel,
      })
      const lateMessageId = nanoid()
      const lateTextId = nanoid()
      publish(lateRun, {
        type: "start",
        messageId: lateMessageId,
        messageMetadata: { agentId: agent.id, model },
      })
      publish(lateRun, { type: "text-start", id: lateTextId })
      const state = createTurnState(lateRun, lateMessageId, lateTextId, true)
      activeTurn = state
      return state
    }
    const onText = (delta: string) => {
      const state = ensureActiveTurn()
      if (!state) return
      const cleanDelta =
        state.isLate && !state.preImageText && state.postImageText === null
          ? delta.replace(/^\n+/, "")
          : delta
      if (!cleanDelta) return
      if (claude && state.run === currentRun) mainText += cleanDelta
      state.pieceText += cleanDelta
      if (state.postImageText === null) state.preImageText += cleanDelta
      else state.postImageText += cleanDelta
      if (!state.textId) {
        state.textId = nanoid()
        publish(state.run, { type: "text-start", id: state.textId })
      }
      publish(state.run, { type: "text-delta", id: state.textId, delta: cleanDelta })
    }
    const settleTurn = (
      state: TurnState,
      opts: {
        exitCode: number
        failure: string | null
        aborted: boolean
        usage: HarnessUsage | null
      }
    ) => {
      if (state.settled) return
      state.settled = true
      state.run.controller.signal.removeEventListener("abort", state.onAbort)
      if (activeTurn === state) activeTurn = null
      const {
        run: targetRun,
        messageId: targetMessageId,
        textId: targetTextId,
        preImageText,
        postImageText,
        imageParts,
        capturedSources,
        pieces,
        pieceText,
      } = state
      const { exitCode: code, failure: turnFailure, aborted, usage: turnUsage } = opts
      const durationMs = Date.now() - targetRun.startedAt
      try {
        if (targetRun.batchReplaced) {
          if (targetTextId) publish(targetRun, { type: "text-end", id: targetTextId })
          finalizeRunDelivery(targetRun, {
            status: "cancelled",
            reason: "Replaced by pre-text batch",
          })
          return
        }
        if (targetTextId) publish(targetRun, { type: "text-end", id: targetTextId })
        if (turnFailure) publish(targetRun, { type: "error", errorText: turnFailure })
        const spent = harnessTurnValues(turnUsage)
        const metadata = { agentId: agent.id, model, cost: spent.costUsd, durationMs }
        publish(targetRun, { type: "finish", messageMetadata: metadata })

        // The image cards show the pictures: drop the pre-image narration and
        // agy's raw local links / "Saved at" filenames
        // ```ghost-task blocks become real issues, shown as task cards
        const cleaned = (raw: string, postImage: string | null = null) =>
          createIssuesFromReplyText(
            cleanHarnessImageReply(raw, postImage, capturedSources),
            agent.id
          ).text
        let text: string
        let parts: ReplyPart[]
        if (pieces.length === 0) {
          text = cleaned(preImageText, postImageText)
          parts = text ? [{ type: "text", text }] : []
        } else {
          if (pieceText) pieces.push({ kind: "text", text: pieceText })
          parts = pieces.flatMap((piece): ReplyPart[] => {
            if (piece.kind === "steer") return [steerPart(piece.steer) as ReplyPart]
            if (piece.kind === "side-reply") {
              if (!piece.data.text.trim() && !piece.data.error) return []
              return [sideReplyPart(piece.data) as ReplyPart]
            }
            const pieceClean = cleaned(piece.text)
            return pieceClean ? [{ type: "text", text: pieceClean }] : []
          })
          text = parts
            .flatMap((part) => (part.type === "text" ? [part.text] : []))
            .join("\n\n")
        }
        if (parts.length || imageParts.length) {
          const unansweredIds = new Set(targetRun.sent.map((steer) => steer.id))
          saveReply(
            threadId,
            {
              id: targetMessageId,
              role: "assistant",
              parts: [...parts, ...imageParts],
              metadata,
            } as XirynMessage,
            unansweredIds
          )
        }
        const preview = previewText(text, 140)
        db.update(threads)
          .set({ activeAt: new Date(), ...(preview && { preview }) })
          .where(eq(threads.id, threadId))
          .run()
        db.insert(turns)
          .values({
            id: targetRun.id,
            threadId,
            agentId: agent.id,
            model,
            inputTokens: spent.inputTokens,
            outputTokens: spent.outputTokens,
            reasoningTokens: 0,
            cachedTokens: spent.cachedTokens,
            steps: 1,
            toolCalls: 0,
            durationMs,
            costMicros: spent.costMicros,
            contextTokens: spent.contextTokens,
            contextWindow: spent.contextWindow,
            status: turnFailure ? "failed" : aborted ? "stopped" : "completed",
            error: turnFailure,
          })
          .run()

        if (turnFailure) {
          finalizeRunDelivery(targetRun, { status: "failed", error: turnFailure })
        } else if (aborted) {
          finalizeRunDelivery(targetRun, { status: "cancelled", reason: "Turn stopped" })
        } else {
          finalizeRunDelivery(targetRun, { status: "settled" })
        }
        if (worker) {
          finishWorker(worker.id, {
            status: code === 0 && !turnFailure ? "finished" : "failed",
            summary: (turnFailure ?? previewText(text, 10_000)).slice(0, 10_000) || null,
          })
        }
        if (turnFailure && isHarnessAuthError(turnFailure)) {
          clearHarnessAuthCache(harness.harness)
        }
        if (!aborted) {
          emit({
            type: "turn-finished",
            threadId,
            href,
            name: agent.name,
            glyph: agent.glyph,
            via: currentChannel,
            preview: previewText(text),
            ok: !turnFailure,
            ...(turnFailure && { error: turnFailure }),
            durationMs,
            model,
          })
        }
      } catch (error) {
        console.error("[xiryn] harness turn: saving failed:", error)
      } finally {
        finalizeRunDelivery(
          targetRun,
          targetRun.batchReplaced
            ? { status: "cancelled", reason: "Replaced by pre-text batch" }
            : turnFailure
              ? { status: "failed", error: turnFailure }
              : aborted
                ? { status: "cancelled", reason: "Turn stopped" }
                : { status: "settled" }
        )
        settleSteers(targetRun)
        finish(targetRun)
      }
    }
    let pendingSettle: Promise<void> | null = null
    const startWarmTurn = (warmInput: WarmTurnInput): Run | null => {
      if (
        !processControls?.streamInput ||
        suppressLateWake ||
        processController.signal.aborted ||
        (activeTurn && !activeTurn.settled)
      ) {
        return null
      }
      if (lingeringEntry && lingeringHarnesses().get(threadId) === lingeringEntry) {
        lingeringHarnesses().delete(threadId)
      }
      if (worker && worker.status !== "working") {
        updateWorker(worker.id, { status: "working" })
      }
      const warmRun = createRun(threadId, warmInput.next, {
        batch: warmInput.batch,
        channel: warmInput.channel,
        routine: warmInput.routine,
        initialExternalSessionId: activeSessionId,
        deliveryId: warmInput.deliveryId ?? null,
      })
      warmRun.harness = harness.harness
      const warmMessageId = nanoid()
      const warmTextId = nanoid()

      const prevRun = currentRun
      const prevTurn = currentTurn
      const prevChannel = currentChannel
      const prevRoutine = currentRoutine
      const prevNext = currentNext

      currentRun = warmRun
      currentChannel = warmInput.channel
      currentRoutine = warmInput.routine
      currentNext = warmInput.next
      const warmTurn = createTurnState(warmRun, warmMessageId, warmTextId, false)
      currentTurn = warmTurn
      activeTurn = warmTurn
      mainText = ""
      mainTools.length = 0
      mainEnded = false
      shownSteerIds.clear()
      sideRepliedIds.clear()
      clearAllSideReplyTimers()
      sideReplyQueue.length = 0
      attachClaudeRunHooks(warmRun)
      if (claude && rawPushSteer) attachSteerPush(warmRun, rawPushSteer)

      if (!processControls.sendMessage(warmInput.prompt, warmInput.images)) {
        // Stdin closed before we could write: roll back so caller drains & respawns
        warmTurn.settled = true
        warmRun.controller.signal.removeEventListener("abort", warmTurn.onAbort)
        if (runs().get(threadId) === warmRun) runs().delete(threadId)
        currentRun = prevRun
        currentTurn = prevTurn
        currentChannel = prevChannel
        currentRoutine = prevRoutine
        currentNext = prevNext
        activeTurn = null
        return null
      }
      handoffPendingBatch(threadId, warmRun, warmInput.pendingBatch)
      emit({
        type: "turn-started",
        threadId,
        href,
        name: agent.name,
        glyph: agent.glyph,
        via: warmInput.channel,
      })
      publish(warmRun, {
        type: "start",
        messageId: warmMessageId,
        messageMetadata: { agentId: agent.id, model },
      })
      publish(warmRun, { type: "text-start", id: warmTextId })
      return warmRun
    }
    const registerLingering = () => {
      if (suppressLateWake || processController.signal.aborted) return
      if (!lingeringEntry) {
        lingeringEntry = {
          threadId,
          harness: harness.harness,
          agentId: agent.id,
          agentSignature: agentWarmSignature(agent),
          model: resolvedHarnessModel,
          effort,
          permissionMode: agent.permissionMode ?? null,
          cwd: worker?.cwd ?? null,
          sessionId: activeSessionId,
          lastUsedAt: Date.now(),
          sendTurn: processControls?.streamInput ? startWarmTurn : undefined,
          endInput: () => {
            suppressLateWake = true
            processControls?.endInput()
          },
          kill: () => {
            suppressLateWake = true
            processController.abort()
            processControls?.kill()
          },
          ended: processEnded,
        }
      } else {
        lingeringEntry.lastUsedAt = Date.now()
        lingeringEntry.sessionId = activeSessionId
        lingeringEntry.sendTurn = processControls?.streamInput ? startWarmTurn : undefined
      }
      lingeringHarnesses().set(threadId, lingeringEntry)
      evictOverflowWarmHarnesses(threadId)
    }
    const onSettled = () => {
      const state = activeTurn
      if (!state || state.settled) return
      if (state.run === currentRun) {
        mainEnded = true
        clearAllSideReplyTimers()
      }
      const finalize = () => {
        if (state.settled) return
        if (permissionFallback && !permissionNoteAdded) {
          permissionNoteAdded = true
          const note = permissionFallbackNote(agent)
          if (note) onText(`${state.pieceText ? "\n\n" : ""}${note}`)
        }
        registerLingering()
        settleTurn(state, {
          exitCode: 0,
          failure: null,
          aborted: state.run.controller.signal.aborted,
          usage: state.usage,
        })
      }
      if (state.run === currentRun && sideReplyActive) {
        pendingSettle = sideReplyActive.then(finalize)
      } else {
        finalize()
      }
    }
    const executeAttempt = async (
      attemptPrompt: string,
      attemptSessionId: string | null
    ) => {
      failure = null
      exitCode = 1
      usage = null
      try {
        const result = await runHarnessTurn({
          harness: harness.harness,
          model: harness.model,
          prompt: attemptPrompt,
          images,
          systemPrompt: harnessSystem,
          externalSessionId: attemptSessionId,
          effort,
          permissionMode: agent.permissionMode,
          mcpConfigPath,
          cwd: worker?.cwd,
          signal: processController.signal,
          nextMessage,
          inputIdleMs: claudeInputIdleMs(),
          onSteerReady,
          onSteerRead,
          onText,
          onTool: (name) => {
            if (claude) {
              mainTools.push(name)
            } else if (name === "run_workflow" || name === "invoke_subagent") {
              emit({ type: "session-activity", threadId, agentId: agent.id })
            }
          },
          onSessionId: keepSession,
          onResult: (_text, eventUsage) => {
            if (eventUsage && activeTurn && !activeTurn.settled) {
              activeTurn.usage = sumHarnessUsage(activeTurn.usage, eventUsage)
            }
          },
          onSettled,
          onProcessReady: (controls) => {
            processControls = controls
          },
          onPermissionFallback: () => {
            permissionFallback = true
          },
          onImageStart: (imagePrompt) => {
            const state = ensureActiveTurn()
            if (!state) return
            if (state.postImageText === null) {
              state.postImageText = ""
              if (state.textId) publish(state.run, { type: "text-end", id: state.textId })
              state.textId = null
            }
            if (state.forming) return
            state.forming = { id: nanoid(), ...(imagePrompt && { prompt: imagePrompt }) }
            publishForming(state.run, state.forming.id, {
              prompt: state.forming.prompt,
              status: "forming",
            })
          },
          onImage: (source) => {
            const state = ensureActiveTurn()
            if (!state) return
            const image = registerGeneratedImage(source)
            if (!image) return
            state.capturedSources.add(source)
            // Land the picture in the forming card first, so it isn't shown twice
            if (state.forming) {
              publishForming(state.run, state.forming.id, {
                prompt: state.forming.prompt,
                status: "done",
                url: image.url,
              })
              state.forming = null
            }
            const part = { type: "file" as const, ...image }
            state.imageParts.push(part)
            publish(state.run, {
              type: "file",
              mediaType: image.mediaType,
              url: image.url,
            })
          },
        })
        exitCode = result.exitCode
        failure = result.error
        usage = result.usage ?? null
        if (result.permissionFallback) permissionFallback = true
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error)
      }
    }

    await executeAttempt(prompt, externalSessionId)

    const shouldRetryAfterResumeFailure =
      Boolean(externalSessionId) &&
      !currentTurn.settled &&
      !currentRun.batchReplaced &&
      !currentRun.controller.signal.aborted &&
      !processController.signal.aborted &&
      !currentRun.hasText &&
      !currentTurn.preImageText &&
      currentTurn.postImageText === null &&
      currentTurn.imageParts.length === 0 &&
      (Boolean(failure) || exitCode !== 0) &&
      isResumeFailureError(failure)

    if (shouldRetryAfterResumeFailure) {
      console.error(
        `[xiryn] harness: --resume failed for thread=${threadId} harness=${harness.harness}; clearing session and retrying with handoff`
      )
      if (lingeringEntry && lingeringHarnesses().get(threadId) === lingeringEntry) {
        lingeringHarnesses().delete(threadId)
      }
      lingeringEntry = null
      processControls = null
      rawPushSteer = null
      currentRun.pushSteer = undefined
      currentRun.pushAnsweredNote = undefined
      currentRun.initialExternalSessionId = null
      clearSession()
      const retryHandoff = buildHandoffPacket(threadId, {
        excludeMessageIds: batch.map((m) => m.id),
        reason: "resume_failed",
      })
      const retryPrompt = prependHandoffToPrompt(retryHandoff, rawTurnPrompt)
      await executeAttempt(retryPrompt, null)
    }
    mainEnded = true
    clearAllSideReplyTimers()
    // Keep the run active until any in-flight side reply has also finished
    if (sideReplyActive) await sideReplyActive
    if (pendingSettle) await pendingSettle
    if (lingeringEntry && lingeringHarnesses().get(threadId) === lingeringEntry) {
      lingeringHarnesses().delete(threadId)
    }
    if (activeTurn && !activeTurn.settled) {
      if (permissionFallback && !permissionNoteAdded) {
        permissionNoteAdded = true
        const note = permissionFallbackNote(agent)
        if (note) onText(`${activeTurn.pieceText ? "\n\n" : ""}${note}`)
      }
      settleTurn(activeTurn, {
        exitCode,
        failure,
        aborted:
          activeTurn.run.controller.signal.aborted || processController.signal.aborted,
        usage: activeTurn.isLate ? activeTurn.usage : (usage ?? activeTurn.usage),
      })
    }
    endProcess()
  })()

  return run
}

function describeError(error: unknown, spec?: string): string {
  const message = rawError(error)
  // Said in terms of what to do: the provider only says what it refused
  if (spec && isImageRefusal(message)) {
    learnedBlind(spec)
    return `${spec} can't see images, and every desktop action shows the agent a screenshot. From the next message on, this agent works through its shell and files only. For desktop tasks, pick a model with vision for it (Edit agent → Model) or as the default (Settings → Model).`
  }
  return message
}

function rawError(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { responseBody?: string }).responseBody
    if (cause) {
      try {
        const parsed = JSON.parse(cause)
        const detail = parsed?.error?.message ?? parsed?.message
        if (typeof detail === "string") return `${error.message} — ${detail}`
      } catch {}
    }
    return error.message
  }
  return String(error)
}

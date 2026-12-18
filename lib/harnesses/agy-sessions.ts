import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// Reads live Antigravity CLI (`agy`) workflow tasks and subagent sessions from
// `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/`.
// Every path lookup enforces strict UUID / task-id validation plus realpath
// containment inside the brain directory, and outputs are redacted & bounded.

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const TASK_ID_RE = /^task-\d+$/

const MAX_TRANSCRIPT_BYTES = 8 * 1024 * 1024
const DEFAULT_TAIL_BYTES = 256 * 1024
const DEFAULT_CHUNK_BYTES = 256 * 1024
const DEFAULT_STEP_LIMIT = 200
const DEFAULT_GRACE_MS = 60_000
const MAX_THINKING_CHARS = 2000
const MAX_CONTENT_CHARS = 4000
const MAX_SUMMARY_CHARS = 180

const RESTART_NOTICE_RE = /stopped due to server restart/i
const TASK_ID_LINE_RE = /task id:\s*([0-9a-f-]{36})\/(task-\d+)/i
const TASK_DESC_LINE_RE = /Task Description:\s*(.+)/
const SYS_MSG_SENDER_RE = /\bsender=([^\s]+)/
const WORKFLOW_PHASE_RE = /^- \[phase\]\s+(.+)$/
const WORKFLOW_AGENT_RE =
  /^- \[agent:([^\]]+)\]\s+(.+?)(?:\s+\(([^()]+)\))?:\s+(running|done|failed|error|cancelled|stopped)\s+\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)(?::\s*(.*))?$/i
const TASK_COMPLETE_RE = /(?:^|\n)Task is complete\.(?:\s+Summarize what you did.*)?\s*$/

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [redacted]"],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}\b/g, "sk-[redacted]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "gh_[redacted]"],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "AIza[redacted]"],
  [
    /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|authorization)\s*[:=]\s*["']?)[^\s"',;}]{8,}/gi,
    "$1[redacted]",
  ],
]

export type LiveSessionStatus = "working" | "finished" | "failed"
export type LiveSessionKind = "workflow" | "subagent"

export type LiveSession = {
  id: string
  kind: LiveSessionKind
  parentSessionId: string
  conversationId: string
  taskId: string | null
  role: string
  model: string | null
  title: string
  phase: string | null
  status: LiveSessionStatus
  startedAt: string
  updatedAt: string
}

export type AgyToolCallSummary = {
  name: string
  summary: string | null
}

export type AgySessionStep = {
  stepIndex: number
  source: string
  type: string
  status: string
  timestamp: string | null
  model: string | null
  thinking: string | null
  toolCalls: AgyToolCallSummary[]
  content: string | null
  exitCode: number | null
}

export type AgyWorkflowAgent = {
  type: string
  role: string
  model: string | null
  status: "running" | "done" | "failed"
  conversationId: string
  phase: string | null
}

export type AgyWorkflowInfo = {
  taskId: string
  title: string | null
  phase: string | null
  agents: AgyWorkflowAgent[]
  hasWorkflowMarkers: boolean
}

export type AgySessionSnapshot = {
  conversationId: string
  taskId: string | null
  status: LiveSessionStatus
  phase: string | null
  workflow: AgyWorkflowInfo | null
  steps: AgySessionStep[]
  byteOffset: number
  updatedAt: string | null
}

export function defaultAgyBrainDir(): string {
  return path.join(os.homedir(), ".gemini", "antigravity-cli", "brain")
}

export function isValidConversationId(id: string | null | undefined): id is string {
  return typeof id === "string" && UUID_RE.test(id)
}

export function isValidTaskId(id: string | null | undefined): id is string {
  return typeof id === "string" && TASK_ID_RE.test(id)
}

function isContained(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate)
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)
}

// Resolves `<brainDir>/<conversationId>/<...rest>` while rejecting traversal,
// invalid UUIDs, and symlinks pointing outside `brainDir`.
export function resolveBrainPath(
  brainDir: string,
  conversationId: string,
  ...rest: string[]
): string | null {
  if (!isValidConversationId(conversationId)) return null
  for (const segment of rest) {
    if (
      !segment ||
      segment === "." ||
      segment === ".." ||
      segment.includes("/") ||
      segment.includes("\\") ||
      segment.includes("\0")
    ) {
      return null
    }
  }
  let realRoot: string
  try {
    realRoot = fs.realpathSync(brainDir)
  } catch {
    return null
  }
  const target = path.join(realRoot, conversationId, ...rest)
  if (!isContained(realRoot, target)) return null
  try {
    const realTarget = fs.realpathSync(target)
    return isContained(realRoot, realTarget) ? realTarget : null
  } catch {
    return null
  }
}

export function redactSecrets(text: string): string {
  let out = text
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement)
  }
  return out
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}…`
}

function parseMs(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

function safeMtimeMs(filePath: string): number | null {
  try {
    return fs.statSync(filePath).mtimeMs
  } catch {
    return null
  }
}

function safeJsonParse(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith("{")) return null
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function readTextSlice(
  filePath: string,
  offset: number,
  maxBytes: number
): { text: string; nextOffset: number; startOffset: number; size: number } {
  let fd: number | null = null
  try {
    fd = fs.openSync(filePath, "r")
    const size = fs.fstatSync(fd).size
    const startOffset = Math.max(0, Math.min(offset, size))
    const remaining = size - startOffset
    if (remaining <= 0) {
      return { text: "", nextOffset: size, startOffset, size }
    }
    const readLen = Math.min(remaining, maxBytes)
    const buffer = Buffer.allocUnsafe(readLen)
    const bytesRead = fs.readSync(fd, buffer, 0, readLen, startOffset)
    return {
      text: buffer.subarray(0, bytesRead).toString("utf8"),
      nextOffset: startOffset + bytesRead,
      startOffset,
      size,
    }
  } catch {
    return { text: "", nextOffset: offset, startOffset: offset, size: 0 }
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {}
    }
  }
}

function readBoundedFile(filePath: string, maxBytes = MAX_TRANSCRIPT_BYTES): string {
  try {
    const stat = fs.statSync(filePath)
    const offset = stat.size > maxBytes ? stat.size - maxBytes : 0
    const slice = readTextSlice(filePath, offset, maxBytes)
    if (offset > 0) {
      const nl = slice.text.indexOf("\n")
      return nl === -1 ? "" : slice.text.slice(nl + 1)
    }
    return slice.text
  } catch {
    return ""
  }
}

function parseLines(raw: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  for (const line of raw.split("\n")) {
    const obj = safeJsonParse(line)
    if (obj) out.push(obj)
  }
  return out
}

type GenericTaskEntry = {
  stepIndex: number
  parentSessionId: string
  taskId: string
  description: string
  createdAt: string
  createdAtMs: number
  isWorkflowTool: boolean
}

type ParentTranscriptSummary = {
  stepCreatedAt: Map<number, string>
  genericTasks: GenericTaskEntry[]
  completedSenders: Map<string, number>
  lastRestartAt: number | null
  lastStepAt: number | null
  lastModel: string | null
  completedByMarker: boolean
}

function recordMax(map: Map<string, number>, key: string, ms: number) {
  const prev = map.get(key)
  if (prev === undefined || ms > prev) map.set(key, ms)
}

function parseTranscriptSummary(filePath: string): ParentTranscriptSummary {
  const summary: ParentTranscriptSummary = {
    stepCreatedAt: new Map(),
    genericTasks: [],
    completedSenders: new Map(),
    lastRestartAt: null,
    lastStepAt: null,
    lastModel: null,
    completedByMarker: false,
  }
  const entries = parseLines(readBoundedFile(filePath))
  let recentPlannerTools: string[] = []
  let lastGenericContent = ""
  let lastGenericStatus = ""
  let lastStepType = ""

  for (const entry of entries) {
    const stepIndex =
      typeof entry.step_index === "number" && Number.isInteger(entry.step_index)
        ? entry.step_index
        : null
    const type = typeof entry.type === "string" ? entry.type : ""
    const status = typeof entry.status === "string" ? entry.status : ""
    const createdAt = typeof entry.created_at === "string" ? entry.created_at : null
    const createdAtMs = parseMs(createdAt)
    const content = typeof entry.content === "string" ? entry.content : ""

    if (stepIndex !== null && createdAt) {
      summary.stepCreatedAt.set(stepIndex, createdAt)
    }
    if (
      createdAtMs !== null &&
      (summary.lastStepAt === null || createdAtMs > summary.lastStepAt)
    ) {
      summary.lastStepAt = createdAtMs
    }
    if (typeof entry.model === "string" && entry.model.trim()) {
      summary.lastModel = entry.model.trim()
    }

    lastStepType = type
    if (type === "GENERIC") {
      lastGenericContent = content
      lastGenericStatus = status
    }

    if (type === "PLANNER_RESPONSE") {
      const toolCalls = Array.isArray(entry.tool_calls) ? entry.tool_calls : []
      recentPlannerTools = toolCalls
        .map((call) =>
          call &&
          typeof call === "object" &&
          typeof (call as { name?: unknown }).name === "string"
            ? (call as { name: string }).name
            : ""
        )
        .filter(Boolean)
    }

    if (type === "GENERIC" && status === "RUNNING" && stepIndex !== null) {
      const match = TASK_ID_LINE_RE.exec(content)
      if (match && isValidConversationId(match[1]) && isValidTaskId(match[2])) {
        const descMatch = TASK_DESC_LINE_RE.exec(content)
        summary.genericTasks.push({
          stepIndex,
          parentSessionId: match[1].toLowerCase(),
          taskId: match[2],
          description: descMatch ? descMatch[1].trim() : "",
          createdAt:
            createdAt ?? new Date(safeMtimeMs(filePath) ?? Date.now()).toISOString(),
          createdAtMs: createdAtMs ?? safeMtimeMs(filePath) ?? 0,
          isWorkflowTool: recentPlannerTools.includes("run_workflow"),
        })
      }
    }

    if (type === "SYSTEM_MESSAGE" && createdAtMs !== null) {
      const senderMatch = SYS_MSG_SENDER_RE.exec(content)
      const sender = senderMatch?.[1]
      if (sender === "system" && RESTART_NOTICE_RE.test(content)) {
        if (summary.lastRestartAt === null || createdAtMs > summary.lastRestartAt) {
          summary.lastRestartAt = createdAtMs
        }
      } else if (sender) {
        recordMax(summary.completedSenders, sender.toLowerCase(), createdAtMs)
      }
    }
  }

  if (
    lastStepType === "GENERIC" &&
    lastGenericStatus === "DONE" &&
    TASK_COMPLETE_RE.test(lastGenericContent)
  ) {
    summary.completedByMarker = true
  } else if (
    lastStepType === "PLANNER_RESPONSE" &&
    lastGenericStatus === "DONE" &&
    TASK_COMPLETE_RE.test(lastGenericContent)
  ) {
    summary.completedByMarker = true
  }

  return summary
}

function readMessagesSummary(
  messagesDir: string | null,
  completedSenders: Map<string, number>,
  initialRestartAt: number | null
): number | null {
  let lastRestartAt = initialRestartAt
  if (!messagesDir) return lastRestartAt
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(messagesDir, { withFileTypes: true })
  } catch {
    return lastRestartAt
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json") || entry.name === "read.json") {
      continue
    }
    const raw = readBoundedFile(path.join(messagesDir, entry.name), 256 * 1024)
    const msg = safeJsonParse(raw)
    if (!msg) continue
    const sender = typeof msg.sender === "string" ? msg.sender.trim() : ""
    const ts = parseMs(msg.timestamp)
    if (!sender || ts === null) continue
    const content = typeof msg.content === "string" ? msg.content : ""
    if (sender === "system" && RESTART_NOTICE_RE.test(content)) {
      if (lastRestartAt === null || ts > lastRestartAt) lastRestartAt = ts
    } else {
      recordMax(completedSenders, sender.toLowerCase(), ts)
    }
  }
  return lastRestartAt
}

export function parseWorkflowLog(
  taskId: string,
  content: string,
  title: string | null = null
): AgyWorkflowInfo {
  let currentPhase: string | null = null
  let hasWorkflowMarkers = false
  const agentsMap = new Map<string, AgyWorkflowAgent>()

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    const phaseMatch = WORKFLOW_PHASE_RE.exec(line)
    if (phaseMatch) {
      hasWorkflowMarkers = true
      currentPhase = redactSecrets(phaseMatch[1].trim())
      continue
    }
    const agentMatch = WORKFLOW_AGENT_RE.exec(line)
    if (!agentMatch) continue
    hasWorkflowMarkers = true
    const type = agentMatch[1].trim()
    const role = redactSecrets(agentMatch[2].trim())
    const model = agentMatch[3]?.trim() || null
    const rawStatus = agentMatch[4].toLowerCase()
    const conversationId = agentMatch[5].toLowerCase()
    const status: AgyWorkflowAgent["status"] =
      rawStatus === "running" ? "running" : rawStatus === "done" ? "done" : "failed"
    const existing = agentsMap.get(conversationId)
    agentsMap.set(conversationId, {
      type,
      role,
      model: model ?? existing?.model ?? null,
      status,
      conversationId,
      phase: currentPhase ?? existing?.phase ?? null,
    })
  }

  return {
    taskId,
    title: title ? redactSecrets(title) : null,
    phase: currentPhase,
    agents: [...agentsMap.values()],
    hasWorkflowMarkers,
  }
}

function readChildMeta(brainDir: string, conversationId: string) {
  const transcriptPath = resolveBrainPath(
    brainDir,
    conversationId,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  )
  if (!transcriptPath) {
    return {
      lastStepAt: null as number | null,
      mtimeMs: null as number | null,
      lastModel: null as string | null,
      completedByMarker: false,
    }
  }
  const summary = parseTranscriptSummary(transcriptPath)
  return {
    lastStepAt: summary.lastStepAt,
    mtimeMs: safeMtimeMs(transcriptPath),
    lastModel: summary.lastModel,
    completedByMarker: summary.completedByMarker,
  }
}

function isoFromMs(ms: number | null | undefined, fallbackMs: number): string {
  const value = typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? ms : fallbackMs
  return new Date(value).toISOString()
}

// Discovers currently active `agy` `run_workflow` tasks and `invoke_subagent`
// children for the given parent conversation UUIDs. Stale `SUBAGENT_STATE_ALIVE`
// files, completed tasks/subagents, and server-restarted runs are excluded.
export function listActiveAgySessions(options: {
  parentSessionIds: readonly string[]
  activeParentSessionIds?: ReadonlySet<string>
  brainDir?: string
  now?: number
  graceMs?: number
}): LiveSession[] {
  const brainDir = options.brainDir ?? defaultAgyBrainDir()
  const now = options.now ?? Date.now()
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS
  const activeParents = options.activeParentSessionIds
    ? new Set([...options.activeParentSessionIds].map((id) => id.toLowerCase()))
    : null
  const uniqueParents = [
    ...new Set(
      options.parentSessionIds
        .filter((id) => isValidConversationId(id))
        .map((id) => id.toLowerCase())
    ),
  ]

  const live: LiveSession[] = []
  const seenChildIds = new Set<string>()

  for (const parentId of uniqueParents) {
    const transcriptPath = resolveBrainPath(
      brainDir,
      parentId,
      ".system_generated",
      "logs",
      "transcript.jsonl"
    )
    if (!transcriptPath) continue

    const parentTranscript = parseTranscriptSummary(transcriptPath)
    const messagesDir = resolveBrainPath(
      brainDir,
      parentId,
      ".system_generated",
      "messages"
    )
    const lastRestartAt = readMessagesSummary(
      messagesDir,
      parentTranscript.completedSenders,
      parentTranscript.lastRestartAt
    )
    const parentTranscriptMtime = safeMtimeMs(transcriptPath)
    const parentAlive = activeParents
      ? activeParents.has(parentId)
      : parentTranscriptMtime !== null && now - parentTranscriptMtime <= graceMs

    if (!parentAlive) continue

    // 1. Active `run_workflow` tasks and their running child agents
    for (const task of parentTranscript.genericTasks) {
      const fullTaskKey = `${parentId}/${task.taskId}`.toLowerCase()
      const taskCompletedAt = parentTranscript.completedSenders.get(fullTaskKey)
      if (taskCompletedAt !== undefined && taskCompletedAt >= task.createdAtMs - 1000) {
        continue
      }
      if (lastRestartAt !== null && lastRestartAt >= task.createdAtMs) {
        continue
      }

      const taskLogPath = resolveBrainPath(
        brainDir,
        parentId,
        ".system_generated",
        "tasks",
        `${task.taskId}.log`
      )
      const taskLogContent = taskLogPath ? readBoundedFile(taskLogPath, 512 * 1024) : ""
      const taskLogMtime = taskLogPath ? safeMtimeMs(taskLogPath) : null
      const workflow = parseWorkflowLog(
        task.taskId,
        taskLogContent,
        task.description || null
      )

      if (!task.isWorkflowTool && !workflow.hasWorkflowMarkers) continue

      const runningChildren = workflow.agents.filter(
        (agent) => agent.status === "running"
      )
      let activeChildCount = 0

      for (const child of runningChildren) {
        const childMeta = readChildMeta(brainDir, child.conversationId)
        if (childMeta.completedByMarker) continue
        const childCompletedAt = parentTranscript.completedSenders.get(
          child.conversationId
        )
        if (
          childCompletedAt !== undefined &&
          childCompletedAt >= task.createdAtMs - 1000
        ) {
          continue
        }
        seenChildIds.add(child.conversationId)
        activeChildCount++
        live.push({
          id: `sub:${task.taskId}:${child.conversationId}`,
          kind: "subagent",
          parentSessionId: parentId,
          conversationId: child.conversationId,
          taskId: task.taskId,
          role: child.role || child.type || "Subagent",
          model: child.model ?? childMeta.lastModel,
          title: child.role || task.description || "Subagent",
          phase: child.phase ?? workflow.phase,
          status: "working",
          startedAt: task.createdAt,
          updatedAt: isoFromMs(
            childMeta.lastStepAt ?? childMeta.mtimeMs ?? taskLogMtime,
            task.createdAtMs || now
          ),
        })
      }

      if (activeChildCount === 0) {
        live.push({
          id: `wf:${parentId}:${task.taskId}`,
          kind: "workflow",
          parentSessionId: parentId,
          conversationId: parentId,
          taskId: task.taskId,
          role: "Workflow",
          model: parentTranscript.lastModel,
          title: task.description || workflow.phase || `Workflow ${task.taskId}`,
          phase: workflow.phase,
          status: "working",
          startedAt: task.createdAt,
          updatedAt: isoFromMs(
            taskLogMtime ?? parentTranscriptMtime,
            task.createdAtMs || now
          ),
        })
      }
    }

    // 2. Active `invoke_subagent` sessions
    const subagentsDir = resolveBrainPath(
      brainDir,
      parentId,
      ".system_generated",
      "subagents"
    )
    if (!subagentsDir) continue
    let subEntries: fs.Dirent[]
    try {
      subEntries = fs.readdirSync(subagentsDir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of subEntries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue
      const fileId = entry.name.slice(0, -".json".length).toLowerCase()
      if (!isValidConversationId(fileId) || seenChildIds.has(fileId)) continue

      const subFilePath = path.join(subagentsDir, entry.name)
      const data = safeJsonParse(readBoundedFile(subFilePath, 64 * 1024))
      if (!data) continue
      const childId =
        typeof data.conversationId === "string" &&
        isValidConversationId(data.conversationId)
          ? data.conversationId.toLowerCase()
          : fileId
      if (seenChildIds.has(childId)) continue

      const spawnStepIndex =
        typeof data.spawnStepIndex === "number" && Number.isInteger(data.spawnStepIndex)
          ? data.spawnStepIndex
          : null
      const spawnIso =
        (spawnStepIndex !== null
          ? parentTranscript.stepCreatedAt.get(spawnStepIndex)
          : null) ?? isoFromMs(safeMtimeMs(subFilePath), now)
      const spawnAtMs = parseMs(spawnIso) ?? safeMtimeMs(subFilePath) ?? 0

      // Reply recorded in messages/*.json or parent SYSTEM_MESSAGE
      const repliedAt = parentTranscript.completedSenders.get(childId)
      if (repliedAt !== undefined && repliedAt >= spawnAtMs - 1000) continue

      const childMeta = readChildMeta(brainDir, childId)
      if (childMeta.completedByMarker) continue

      // Server restart stopped this subagent unless its transcript moved forward after restart
      if (lastRestartAt !== null && lastRestartAt >= spawnAtMs) {
        if (childMeta.lastStepAt === null || childMeta.lastStepAt <= lastRestartAt) {
          continue
        }
      }

      const descriptor =
        data.subagentDescriptor && typeof data.subagentDescriptor === "object"
          ? (data.subagentDescriptor as Record<string, unknown>)
          : {}
      const role =
        (typeof descriptor.role === "string" && descriptor.role.trim()) ||
        (typeof descriptor.typeName === "string" && descriptor.typeName.trim()) ||
        "Subagent"

      seenChildIds.add(childId)
      live.push({
        id: `sub:${childId}`,
        kind: "subagent",
        parentSessionId: parentId,
        conversationId: childId,
        taskId: null,
        role: redactSecrets(role),
        model: childMeta.lastModel,
        title: redactSecrets(role),
        phase: null,
        status: "working",
        startedAt: spawnIso,
        updatedAt: isoFromMs(childMeta.lastStepAt ?? childMeta.mtimeMs, spawnAtMs || now),
      })
    }
  }

  return live.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
}

function unquoteArg(value: unknown): string {
  if (typeof value !== "string") return ""
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

function summarizeToolCall(call: unknown): AgyToolCallSummary | null {
  if (!call || typeof call !== "object") return null
  const record = call as Record<string, unknown>
  const name = typeof record.name === "string" ? record.name.trim() : ""
  if (!name) return null
  const args =
    record.args && typeof record.args === "object"
      ? (record.args as Record<string, unknown>)
      : {}
  const candidate =
    unquoteArg(args.toolSummary) ||
    unquoteArg(args.Description) ||
    unquoteArg(args.Role) ||
    unquoteArg(args.Path) ||
    unquoteArg(args.CommandLine) ||
    unquoteArg(args.query) ||
    unquoteArg(args.Recipient)
  return {
    name,
    summary: candidate
      ? truncate(redactSecrets(candidate.replace(/\s+/g, " ").trim()), MAX_SUMMARY_CHARS)
      : null,
  }
}

function toSessionStep(
  entry: Record<string, unknown>,
  fallbackIndex: number
): AgySessionStep {
  const stepIndex =
    typeof entry.step_index === "number" && Number.isInteger(entry.step_index)
      ? entry.step_index
      : fallbackIndex
  const source = typeof entry.source === "string" ? entry.source : ""
  const type = typeof entry.type === "string" ? entry.type : ""
  const status = typeof entry.status === "string" ? entry.status : ""
  const timestamp = typeof entry.created_at === "string" ? entry.created_at : null
  const model =
    typeof entry.model === "string" && entry.model.trim() ? entry.model.trim() : null
  const thinking =
    typeof entry.thinking === "string" && entry.thinking.trim()
      ? truncate(redactSecrets(entry.thinking.trim()), MAX_THINKING_CHARS)
      : null
  const rawCalls = Array.isArray(entry.tool_calls) ? entry.tool_calls : []
  const toolCalls = rawCalls
    .map(summarizeToolCall)
    .filter((item): item is AgyToolCallSummary => item !== null)
  const content =
    typeof entry.content === "string" && entry.content.trim()
      ? truncate(redactSecrets(entry.content.trim()), MAX_CONTENT_CHARS)
      : null
  const exitCode =
    typeof entry.exit_code === "number" && Number.isFinite(entry.exit_code)
      ? entry.exit_code
      : null

  return {
    stepIndex,
    source,
    type,
    status,
    timestamp,
    model,
    thinking,
    toolCalls,
    content,
    exitCode,
  }
}

export function getAgySessionStatus(options: {
  conversationId: string
  taskId?: string | null
  parentSessionId?: string | null
  activeParentSessionIds?: ReadonlySet<string>
  brainDir?: string
}): {
  status: LiveSessionStatus
  workflow: AgyWorkflowInfo | null
  phase: string | null
} {
  const brainDir = options.brainDir ?? defaultAgyBrainDir()
  const conversationId = options.conversationId.toLowerCase()
  const taskId = options.taskId && isValidTaskId(options.taskId) ? options.taskId : null
  const parentId =
    options.parentSessionId && isValidConversationId(options.parentSessionId)
      ? options.parentSessionId.toLowerCase()
      : conversationId

  const activeParents = options.activeParentSessionIds
    ? new Set([...options.activeParentSessionIds].map((id) => id.toLowerCase()))
    : null

  let workflow: AgyWorkflowInfo | null = null
  if (taskId) {
    const logPath = resolveBrainPath(
      brainDir,
      parentId,
      ".system_generated",
      "tasks",
      `${taskId}.log`
    )
    if (logPath) {
      workflow = parseWorkflowLog(taskId, readBoundedFile(logPath, 512 * 1024))
    }
  }

  // Fill workflow title from the parent's transcript entry when available
  const parentTranscriptPath = resolveBrainPath(
    brainDir,
    parentId,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  )
  const parentTranscript = parentTranscriptPath
    ? parseTranscriptSummary(parentTranscriptPath)
    : null
  const matchingTask = taskId
    ? parentTranscript?.genericTasks.find((t) => t.taskId === taskId)
    : undefined
  if (workflow && !workflow.title && matchingTask?.description) {
    workflow = { ...workflow, title: redactSecrets(matchingTask.description) }
  }

  const phase =
    workflow?.agents.find((a) => a.conversationId === conversationId)?.phase ??
    workflow?.phase ??
    null

  if (activeParents && !activeParents.has(parentId)) {
    // Parent run/process is gone: determine final status from workflow/transcript
    const wfAgent = workflow?.agents.find((a) => a.conversationId === conversationId)
    return {
      status: wfAgent?.status === "failed" ? "failed" : "finished",
      workflow,
      phase,
    }
  }

  // If this is a workflow child, its status line in task-<N>.log is authoritative
  if (workflow && parentId !== conversationId) {
    const wfAgent = workflow.agents.find((a) => a.conversationId === conversationId)
    if (wfAgent?.status === "failed") return { status: "failed", workflow, phase }
    if (wfAgent?.status === "done") return { status: "finished", workflow, phase }
  }

  if (parentTranscript) {
    const messagesDir = resolveBrainPath(
      brainDir,
      parentId,
      ".system_generated",
      "messages"
    )
    const lastRestartAt = readMessagesSummary(
      messagesDir,
      parentTranscript.completedSenders,
      parentTranscript.lastRestartAt
    )

    if (taskId) {
      const fullTaskKey = `${parentId}/${taskId}`.toLowerCase()
      const taskDoneAt = parentTranscript.completedSenders.get(fullTaskKey)
      if (
        taskDoneAt !== undefined &&
        (!matchingTask || taskDoneAt >= matchingTask.createdAtMs - 1000)
      ) {
        return { status: "finished", workflow, phase }
      }
      if (
        lastRestartAt !== null &&
        matchingTask &&
        lastRestartAt >= matchingTask.createdAtMs
      ) {
        return { status: "finished", workflow, phase }
      }
    } else if (parentId !== conversationId) {
      const subFilePath = resolveBrainPath(
        brainDir,
        parentId,
        ".system_generated",
        "subagents",
        `${conversationId}.json`
      )
      const subData = subFilePath
        ? safeJsonParse(readBoundedFile(subFilePath, 64 * 1024))
        : null
      const spawnStepIndex =
        subData && typeof subData.spawnStepIndex === "number"
          ? subData.spawnStepIndex
          : null
      const spawnIso =
        spawnStepIndex !== null
          ? parentTranscript.stepCreatedAt.get(spawnStepIndex)
          : null
      const spawnAtMs =
        parseMs(spawnIso) ?? (subFilePath ? safeMtimeMs(subFilePath) : null) ?? 0
      const repliedAt = parentTranscript.completedSenders.get(conversationId)
      if (repliedAt !== undefined && repliedAt >= spawnAtMs - 1000) {
        return { status: "finished", workflow, phase }
      }
      if (lastRestartAt !== null && lastRestartAt >= spawnAtMs) {
        const childMeta = readChildMeta(brainDir, conversationId)
        if (childMeta.lastStepAt === null || childMeta.lastStepAt <= lastRestartAt) {
          return { status: "finished", workflow, phase }
        }
      }
    }
  }

  // Own transcript completion marker
  const childMeta = readChildMeta(brainDir, conversationId)
  if (childMeta.completedByMarker && parentId !== conversationId) {
    return { status: "finished", workflow, phase }
  }

  return { status: "working", workflow, phase }
}

// Reads transcript steps (bounded and redacted) starting at `offset` bytes.
// When `offset` is omitted on a large transcript, tails the last 256 KB aligned
// to a newline boundary so initial inspector opens stay instant.
export function readAgySessionEvents(
  conversationId: string,
  options?: {
    offset?: number
    limit?: number
    taskId?: string | null
    parentSessionId?: string | null
    activeParentSessionIds?: ReadonlySet<string>
    brainDir?: string
  }
): AgySessionSnapshot | null {
  const brainDir = options?.brainDir ?? defaultAgyBrainDir()
  if (!isValidConversationId(conversationId)) return null
  if (options?.taskId && !isValidTaskId(options.taskId)) return null
  if (options?.parentSessionId && !isValidConversationId(options.parentSessionId)) {
    return null
  }

  const normalizedId = conversationId.toLowerCase()
  const sessionDir = resolveBrainPath(brainDir, normalizedId)
  if (!sessionDir) return null

  const transcriptPath = resolveBrainPath(
    brainDir,
    normalizedId,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  )
  const limit = Math.max(1, Math.min(options?.limit ?? DEFAULT_STEP_LIMIT, 500))

  let steps: AgySessionStep[] = []
  let byteOffset = Math.max(0, options?.offset ?? 0)
  let updatedAt: string | null = null

  if (transcriptPath) {
    let size = 0
    try {
      const stat = fs.statSync(transcriptPath)
      size = stat.size
      updatedAt = new Date(stat.mtimeMs).toISOString()
    } catch {
      size = 0
    }

    const startOffset =
      options?.offset !== undefined
        ? Math.min(Math.max(0, options.offset), size)
        : size > DEFAULT_TAIL_BYTES
          ? size - DEFAULT_TAIL_BYTES
          : 0
    const slice = readTextSlice(transcriptPath, startOffset, DEFAULT_CHUNK_BYTES)
    let raw = slice.text
    let consumedOffset = slice.startOffset
    if (options?.offset === undefined && startOffset > 0) {
      const nl = raw.indexOf("\n")
      if (nl !== -1) {
        consumedOffset += Buffer.byteLength(raw.slice(0, nl + 1), "utf8")
        raw = raw.slice(nl + 1)
      }
    }
    // Only consume complete newline-terminated lines so partial concurrent writes
    // are re-read cleanly on the next poll
    const lastNl = raw.lastIndexOf("\n")
    if (lastNl !== -1) {
      const complete = raw.slice(0, lastNl + 1)
      byteOffset = consumedOffset + Buffer.byteLength(complete, "utf8")
      const lines = complete.split("\n")
      for (let i = 0; i < lines.length; i++) {
        const obj = safeJsonParse(lines[i])
        if (obj) steps.push(toSessionStep(obj, i))
      }
      if (steps.length > limit) {
        steps = steps.slice(-limit)
      }
    } else {
      byteOffset = consumedOffset
    }
  }

  const { status, workflow, phase } = getAgySessionStatus({
    conversationId: normalizedId,
    taskId: options?.taskId,
    parentSessionId: options?.parentSessionId,
    activeParentSessionIds: options?.activeParentSessionIds,
    brainDir,
  })

  return {
    conversationId: normalizedId,
    taskId: options?.taskId ?? null,
    status,
    phase,
    workflow,
    steps,
    byteOffset,
    updatedAt,
  }
}

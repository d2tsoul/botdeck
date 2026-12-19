"use client"

import * as React from "react"
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  BrainIcon,
  CheckIcon,
  ChevronRightIcon,
  TerminalIcon,
  TriangleAlertIcon,
  WrenchIcon,
} from "lucide-react"

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation"
import { Badge } from "@/components/ui/badge"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Spinner } from "@/components/ui/spinner"
import type { LiveSessionView, WorkerStatus } from "@/components/workbench/activity-panel"
import { cn } from "@/lib/utils"

/* ───────────────────────────── types ────────────────────────────── */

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
  status: WorkerStatus
  phase: string | null
  workflow: AgyWorkflowInfo | null
  steps: AgySessionStep[]
  byteOffset: number
  updatedAt: string | null
}

export type LiveSessionMeta = {
  status: WorkerStatus
  phase: string | null
  title: string | null
  model: string | null
  role: string | null
}

/* ─────────────────────────── pure helpers ───────────────────────── */

export function liveSessionStreamUrl(
  conversationId: string,
  options?: { taskId?: string | null; parentSessionId?: string | null; format?: "json" }
): string {
  const params = new URLSearchParams()
  if (options?.taskId) params.set("taskId", options.taskId)
  if (options?.parentSessionId && options.parentSessionId !== conversationId) {
    params.set("parent", options.parentSessionId)
  }
  if (options?.format === "json") params.set("format", "json")
  const query = params.toString()
  return `/api/sessions/${encodeURIComponent(conversationId)}/stream${query ? `?${query}` : ""}`
}

export function mergeAgySteps(
  existing: readonly AgySessionStep[],
  incoming: readonly AgySessionStep[]
): AgySessionStep[] {
  if (incoming.length === 0) return existing as AgySessionStep[]
  const byIndex = new Map<number, AgySessionStep>()
  for (const step of existing) byIndex.set(step.stepIndex, step)
  for (const step of incoming) byIndex.set(step.stepIndex, step)
  return [...byIndex.values()].sort((a, b) => a.stepIndex - b.stepIndex)
}

export function humanizeAgyToolName(name: string): string {
  const words = name.replace(/[_-]+/g, " ").trim()
  return words ? words[0].toUpperCase() + words.slice(1) : "Tool"
}

function formatStepTime(iso: string | null): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

/* ─────────────────────────── subcomponents ──────────────────────── */

function WorkflowSummaryCard({ workflow }: { workflow: AgyWorkflowInfo }) {
  return (
    <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="h-5 rounded-full px-2 text-[11px]">
              Workflow
            </Badge>
            <span className="font-mono text-[11px] text-[var(--ink-faint)]">
              {workflow.taskId}
            </span>
          </div>
          {workflow.title && (
            <p className="mt-1.5 text-[13px] font-medium text-[var(--ink)]">
              {workflow.title}
            </p>
          )}
        </div>
        {workflow.phase && (
          <span className="rounded-full bg-[var(--fill-active)] px-2.5 py-0.5 text-[11.5px] text-[var(--ink-muted)]">
            {workflow.phase}
          </span>
        )}
      </div>
      {workflow.agents.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {workflow.agents.map((agent) => (
            <span
              key={agent.conversationId}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--line)] bg-background/60 px-2.5 py-0.5 text-[11.5px] text-[var(--ink-muted)]"
            >
              {agent.status === "running" ? (
                <Spinner className="size-3 shrink-0" />
              ) : agent.status === "failed" ? (
                <AlertCircleIcon className="size-3 shrink-0 text-[var(--down)]" />
              ) : (
                <CheckIcon className="size-3 shrink-0 text-emerald-400" />
              )}
              <span className="truncate">{agent.role}</span>
              {agent.model && (
                <span className="shrink-0 text-[10.5px] text-[var(--ink-faint)]">
                  · {agent.model}
                </span>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function ExpandableBlock({
  icon,
  label,
  meta,
  body,
  mono = false,
  defaultOpen = false,
}: {
  icon: React.ReactNode
  label: string
  meta?: string | null
  body: string
  mono?: boolean
  defaultOpen?: boolean
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="group">
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-2 rounded-[10px] px-2 py-1.5 text-left text-[12px] text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--ink)]">
        <ChevronRightIcon className="size-3.5 shrink-0 transition-transform group-data-open:rotate-90" />
        <span className="shrink-0">{icon}</span>
        <span className="truncate font-medium">{label}</span>
        {meta && (
          <span className="ml-auto shrink-0 font-mono text-[11px] text-[var(--ink-faint)] tabular-nums">
            {meta}
          </span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-1 px-2">
        <pre
          className={cn(
            "max-h-72 overflow-auto rounded-[10px] border border-[var(--line)] bg-[var(--surface)]/60 p-2.5 text-[12px] leading-relaxed break-words whitespace-pre-wrap text-[var(--ink-muted)]",
            mono && "font-mono text-[11.5px]"
          )}
        >
          {body}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  )
}

function StepCard({ step }: { step: AgySessionStep }) {
  const time = formatStepTime(step.timestamp)
  const isPrompt = step.type === "USER_INPUT"
  const isResponse = step.type === "PLANNER_RESPONSE"
  const isOutput = step.type === "GENERIC" || step.type === "SYSTEM_MESSAGE"

  const hasContent = Boolean(step.content)
  const hasThinking = Boolean(step.thinking)
  const hasTools = step.toolCalls.length > 0
  if (!hasContent && !hasThinking && !hasTools) return null

  if (isPrompt && step.content) {
    return (
      <ExpandableBlock
        icon={<TerminalIcon className="size-3.5" />}
        label="Task prompt"
        meta={time}
        body={step.content}
        defaultOpen={false}
      />
    )
  }

  return (
    <div
      data-testid="live-session-step"
      data-step-index={step.stepIndex}
      className="flex flex-col gap-1.5 rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/40 px-3 py-2.5"
    >
      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-faint)]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-mono tabular-nums">#{step.stepIndex}</span>
          {step.type && <span className="truncate">{step.type}</span>}
          {step.model && (
            <span className="truncate text-[var(--ink-faint)]">· {step.model}</span>
          )}
          {step.exitCode !== null && (
            <Badge
              variant={step.exitCode === 0 ? "secondary" : "destructive"}
              className="h-4 rounded-full px-1.5 font-mono text-[10px]"
            >
              exit {step.exitCode}
            </Badge>
          )}
        </div>
        {time && <span className="shrink-0 font-mono tabular-nums">{time}</span>}
      </div>

      {step.thinking && (
        <ExpandableBlock
          icon={<BrainIcon className="size-3.5" />}
          label="Thinking"
          body={step.thinking}
          defaultOpen={false}
        />
      )}

      {step.toolCalls.length > 0 && (
        <div className="flex flex-col gap-1">
          {step.toolCalls.map((call, idx) => (
            <div
              key={`${step.stepIndex}-${call.name}-${idx}`}
              className="flex min-w-0 items-start gap-2 rounded-[8px] bg-background/50 px-2.5 py-1.5 text-[12px]"
            >
              <WrenchIcon className="mt-0.5 size-3.5 shrink-0 text-[var(--ink-muted)]" />
              <span className="shrink-0 font-medium text-[var(--ink)]">
                {humanizeAgyToolName(call.name)}
              </span>
              {call.summary && (
                <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--ink-muted)]">
                  {call.summary}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {step.content && isResponse && (
        <div className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-[var(--ink)]">
          {step.content}
        </div>
      )}

      {step.content && isOutput && (
        <ExpandableBlock
          icon={<TerminalIcon className="size-3.5" />}
          label={step.type === "SYSTEM_MESSAGE" ? "System message" : "Tool output"}
          body={step.content}
          mono
          defaultOpen={step.content.length <= 280}
        />
      )}
    </div>
  )
}

/* ─────────────────────────── main view ──────────────────────────── */

// Read-only inspector for an active (or recently completed) `agy` workflow or
// subagent session. Tails `~/.gemini/antigravity-cli/brain/<id>` over SSE.
export function LiveSessionView({
  conversationId,
  taskId = null,
  parentSessionId = null,
  initialSession = null,
  onStatusChange,
  onReturnToMain,
}: {
  conversationId: string
  taskId?: string | null
  parentSessionId?: string | null
  initialSession?: LiveSessionView | null
  onStatusChange?: (meta: LiveSessionMeta) => void
  onReturnToMain: () => void
}) {
  const [steps, setSteps] = React.useState<AgySessionStep[]>([])
  const [status, setStatus] = React.useState<WorkerStatus>(
    initialSession?.status ?? "working"
  )
  const [workflow, setWorkflow] = React.useState<AgyWorkflowInfo | null>(null)
  const [phase, setPhase] = React.useState<string | null>(initialSession?.phase ?? null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const onStatusChangeRef = React.useRef(onStatusChange)
  React.useEffect(() => {
    onStatusChangeRef.current = onStatusChange
  })

  const reportMeta = React.useCallback(
    (
      nextStatus: WorkerStatus,
      nextPhase: string | null,
      nextWorkflow: AgyWorkflowInfo | null,
      nextSteps: readonly AgySessionStep[]
    ) => {
      const matchedAgent = nextWorkflow?.agents.find(
        (agent) => agent.conversationId.toLowerCase() === conversationId.toLowerCase()
      )
      const latestModel =
        [...nextSteps].reverse().find((s) => s.model)?.model ??
        matchedAgent?.model ??
        initialSession?.model ??
        null
      onStatusChangeRef.current?.({
        status: nextStatus,
        phase: nextPhase ?? matchedAgent?.phase ?? nextWorkflow?.phase ?? null,
        title:
          matchedAgent?.role ??
          initialSession?.title ??
          nextWorkflow?.title ??
          (taskId ? `Workflow ${taskId}` : null),
        model: latestModel,
        role:
          matchedAgent?.role ??
          initialSession?.role ??
          (taskId ? "Workflow" : "Subagent"),
      })
    },
    [
      conversationId,
      initialSession?.model,
      initialSession?.role,
      initialSession?.title,
      taskId,
    ]
  )

  React.useEffect(() => {
    let closed = false
    let receivedSnapshot = false
    let latestSteps: AgySessionStep[] = []
    let latestWorkflow: AgyWorkflowInfo | null = null
    let latestPhase: string | null = null

    const streamUrl = liveSessionStreamUrl(conversationId, { taskId, parentSessionId })
    const source = new EventSource(streamUrl)

    source.addEventListener("snapshot", (event) => {
      if (closed) return
      try {
        const snapshot = JSON.parse((event as MessageEvent).data) as AgySessionSnapshot
        receivedSnapshot = true
        latestSteps = snapshot.steps ?? []
        latestWorkflow = snapshot.workflow ?? null
        latestPhase = snapshot.phase ?? null
        setSteps(latestSteps)
        setWorkflow(latestWorkflow)
        setPhase(latestPhase)
        setStatus(snapshot.status)
        setError(null)
        setLoading(false)
        reportMeta(snapshot.status, latestPhase, latestWorkflow, latestSteps)
      } catch {
        setError("Couldn't read live session snapshot.")
        setLoading(false)
      }
    })

    source.addEventListener("step", (event) => {
      if (closed) return
      try {
        const payload = JSON.parse((event as MessageEvent).data) as {
          steps?: AgySessionStep[]
        }
        if (payload.steps?.length) {
          latestSteps = mergeAgySteps(latestSteps, payload.steps)
          setSteps(latestSteps)
          reportMeta("working", latestPhase, latestWorkflow, latestSteps)
        }
      } catch {}
    })

    source.addEventListener("phase", (event) => {
      if (closed) return
      try {
        const payload = JSON.parse((event as MessageEvent).data) as {
          phase?: string | null
          workflow?: AgyWorkflowInfo | null
        }
        latestPhase = payload.phase ?? null
        latestWorkflow = payload.workflow ?? null
        setPhase(latestPhase)
        setWorkflow(latestWorkflow)
        reportMeta("working", latestPhase, latestWorkflow, latestSteps)
      } catch {}
    })

    source.addEventListener("done", (event) => {
      if (closed) return
      try {
        const payload = JSON.parse((event as MessageEvent).data) as {
          status?: WorkerStatus
          phase?: string | null
          workflow?: AgyWorkflowInfo | null
        }
        const finalStatus = payload.status ?? "finished"
        latestPhase = payload.phase ?? latestPhase
        latestWorkflow = payload.workflow ?? latestWorkflow
        setStatus(finalStatus)
        setPhase(latestPhase)
        setWorkflow(latestWorkflow)
        setLoading(false)
        reportMeta(finalStatus, latestPhase, latestWorkflow, latestSteps)
      } finally {
        closed = true
        source.close()
      }
    })

    source.onerror = () => {
      if (closed) return
      if (!receivedSnapshot) {
        closed = true
        source.close()
        const jsonUrl = liveSessionStreamUrl(conversationId, {
          taskId,
          parentSessionId,
          format: "json",
        })
        void fetch(jsonUrl, { cache: "no-store" })
          .then(async (res) => {
            if (res.ok) {
              const snapshot = (await res.json()) as AgySessionSnapshot
              setSteps(snapshot.steps ?? [])
              setWorkflow(snapshot.workflow ?? null)
              setPhase(snapshot.phase ?? null)
              setStatus(snapshot.status)
              reportMeta(
                snapshot.status,
                snapshot.phase ?? null,
                snapshot.workflow ?? null,
                snapshot.steps ?? []
              )
              setLoading(false)
              return
            }
            const body = (await res.json().catch(() => ({}))) as { error?: string }
            setError(body.error || `Couldn't load session (${res.status}).`)
            setLoading(false)
          })
          .catch(() => {
            setError("Couldn't connect to live session stream.")
            setLoading(false)
          })
      }
    }

    return () => {
      closed = true
      source.close()
    }
  }, [conversationId, taskId, parentSessionId, reportMeta])

  if (loading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-[var(--ink-muted)]">
        <Spinner className="size-5" />
        <span>Connecting to live session…</span>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="flex max-w-md items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-left text-[13px] text-destructive">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
        <button
          type="button"
          onClick={onReturnToMain}
          className="gh-btn inline-flex items-center gap-1.5"
        >
          <ArrowLeftIcon className="size-3.5" />
          Return to chat
        </button>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <Conversation className="min-h-0 flex-1">
        <ConversationContent className="mx-auto flex w-full max-w-[920px] flex-col gap-3 px-4 py-4">
          {workflow && <WorkflowSummaryCard workflow={workflow} />}

          {steps.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-[13px] text-[var(--ink-faint)]">
              {status === "working" ? (
                <>
                  <Spinner className="size-4" />
                  <span>Waiting for live steps…</span>
                </>
              ) : (
                <span>No steps recorded for this session.</span>
              )}
            </div>
          ) : (
            steps.map((step) => <StepCard key={step.stepIndex} step={step} />)
          )}

          {status === "working" && (
            <div className="flex items-center gap-2 px-1 py-1 text-[12px] text-[var(--ink-faint)]">
              <Spinner className="size-3.5" />
              <span>{phase ? `Running · ${phase}` : "Live updates active…"}</span>
            </div>
          )}

          {status !== "working" && (
            <div
              data-testid="live-session-finished-banner"
              className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px]"
            >
              <span className="flex items-center gap-2 text-[var(--ink-muted)]">
                {status === "failed" ? (
                  <AlertCircleIcon className="size-4 text-[var(--down)]" />
                ) : (
                  <CheckIcon className="size-4 text-emerald-400" />
                )}
                {status === "failed"
                  ? "This session ended with an error."
                  : "This session finished."}
              </span>
              <button
                type="button"
                onClick={onReturnToMain}
                className="gh-btn inline-flex items-center gap-1.5"
              >
                <ArrowLeftIcon className="size-3.5" />
                Return to chat
              </button>
            </div>
          )}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
    </div>
  )
}

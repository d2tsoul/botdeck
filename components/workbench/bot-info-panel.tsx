"use client"

import * as React from "react"
import { formatDistanceToNowStrict } from "date-fns"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ListTodoIcon,
  RotateCwIcon,
} from "lucide-react"

import { Glyph } from "@/components/glyph"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import type { BotInfo, IssueCounts, IssueStatus } from "@/lib/bot-info"
import { cn } from "@/lib/utils"

// Dates arrive as ISO strings once the API response is JSON-decoded
export type BotInfoPayload = Omit<
  BotInfo,
  "createdAt" | "updatedAt" | "recentMemories"
> & {
  createdAt: string
  updatedAt: string
  recentMemories: Array<{ id: string; content: string; createdAt: string }>
}

// Kept local so this client bundle never pulls in the server-only db module
export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  triage: "Triage",
  backlog: "Backlog",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
}

const OPEN_STATUSES = (Object.keys(ISSUE_STATUS_LABELS) as IssueStatus[]).filter(
  (status) => status !== "done"
)

export const NO_INSTRUCTIONS_FALLBACK =
  "No standing instructions. This bot follows its role."

export const MEMORY_SNIPPET_LENGTH = 140

export function botInfoUrl(agentId: string): string {
  return `/api/bots/${encodeURIComponent(agentId)}`
}

export function countOpenIssues(counts: IssueCounts): number {
  return OPEN_STATUSES.reduce((sum, status) => sum + (counts[status] ?? 0), 0)
}

// Open statuses in workflow order, one row each, so the grid never shifts
export function formatIssueBreakdown(
  counts: IssueCounts
): Array<{ status: IssueStatus; label: string; count: number }> {
  return OPEN_STATUSES.map((status) => ({
    status,
    label: ISSUE_STATUS_LABELS[status],
    count: counts[status] ?? 0,
  }))
}

export function formatInstructions(instructions: string | null | undefined): string {
  const trimmed = instructions?.trim()
  return trimmed ? trimmed : NO_INSTRUCTIONS_FALLBACK
}

export function formatMemorySnippet(
  content: string,
  maxLength: number = MEMORY_SNIPPET_LENGTH
): string {
  const flat = content.replace(/\s+/g, " ").trim()
  if (flat.length <= maxLength) return flat
  return `${flat.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
}

export function formatModel(model: string | null | undefined): string {
  return model?.trim() || "Default model"
}

// Each result is tagged with the request it answers; a mismatch means loading
type LoadState =
  | { key: string; kind: "error"; message: string }
  | { key: string; kind: "ready"; info: BotInfoPayload }

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === "string" && body.error) return body.error
  } catch {
    // fall through to the status text
  }
  return `Request failed (${response.status})`
}

const INSTRUCTIONS_COLLAPSE_THRESHOLD = 160

function isLongInstructions(text: string): boolean {
  return text.length > INSTRUCTIONS_COLLAPSE_THRESHOLD || text.split("\n").length > 3
}

function ComputerMonitorPreview({ ready }: { ready: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative flex h-11 w-[74px] shrink-0 flex-col justify-between overflow-hidden rounded-xl border p-1.5 shadow-inner transition-colors duration-200",
        ready ? "border-border bg-background" : "border-border/60 bg-muted"
      )}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1">
          <span className="size-1 rounded-full bg-foreground/30" />
          <span className="size-1 rounded-full bg-foreground/20" />
          <span className="size-1 rounded-full bg-foreground/20" />
        </div>
        <span
          className={cn(
            "size-1.5 rounded-full transition-colors duration-200",
            ready ? "bg-emerald-500 shadow-xs" : "bg-muted-foreground/30"
          )}
        />
      </div>
      <div className="flex flex-col gap-1">
        <span
          className={cn(
            "h-1 w-9 rounded-full",
            ready ? "bg-primary/70" : "bg-foreground/15"
          )}
        />
        <span className="h-1 w-6 rounded-full bg-foreground/20" />
        <span
          className={cn(
            "h-1 w-11 rounded-full",
            ready ? "bg-foreground/30" : "bg-foreground/10"
          )}
        />
      </div>
    </div>
  )
}

export function BotInfoPanel({
  agentId,
  onOpenIssues,
  onOpenComputer,
  onOpenMemory,
  workstationReady = false,
  refreshKey = 0,
}: {
  agentId: string | null
  onOpenIssues?: (agentId: string) => void
  onOpenComputer?: () => void
  onOpenMemory?: () => void
  workstationReady?: boolean
  refreshKey?: number
}) {
  const [state, setState] = React.useState<LoadState | null>(null)
  const [attempt, setAttempt] = React.useState(0)
  const [expandedForId, setExpandedForId] = React.useState<string | null>(null)
  const requestKey = `${agentId}\u0000${refreshKey}\u0000${attempt}`

  React.useEffect(() => {
    if (!agentId) return
    const controller = new AbortController()
    fetch(botInfoUrl(agentId), { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response))
        return (await response.json()) as BotInfoPayload
      })
      .then((info) => setState({ key: requestKey, kind: "ready", info }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({
          key: requestKey,
          kind: "error",
          message: error instanceof Error ? error.message : String(error),
        })
      })
    return () => controller.abort()
  }, [agentId, requestKey])

  if (!agentId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 p-8 text-center">
        <span className="font-mono text-[11px] text-muted-foreground">{"// no bot"}</span>
        <p className="max-w-[220px] text-[12.5px] text-muted-foreground">
          Select a bot to see its role, model, memories and issues.
        </p>
      </div>
    )
  }

  if (!state || state.key !== requestKey) {
    return (
      <div className="grid h-full place-items-center p-6" aria-busy="true">
        <Spinner className="text-muted-foreground" />
      </div>
    )
  }

  if (state.kind === "error") {
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-2.5 p-8 text-center"
      >
        <span className="font-mono text-[11px] text-muted-foreground">{"// error"}</span>
        <p className="max-w-[240px] text-[12.5px] text-muted-foreground">
          Couldn&apos;t load this bot: {state.message}
        </p>
        <Button
          size="xs"
          variant="outline"
          className="rounded-xl transition-[background-color,border-color,transform] duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
          onClick={() => setAttempt((n) => n + 1)}
        >
          <RotateCwIcon data-icon="inline-start" />
          Retry
        </Button>
      </div>
    )
  }

  const { info } = state
  const instructions = info.instructions?.trim() ?? ""
  const canExpandInstructions = Boolean(instructions && isLongInstructions(instructions))
  const instructionsExpanded = expandedForId === info.id
  const openIssueCount = countOpenIssues(info.stats.issueCounts)
  const issueRows = formatIssueBreakdown(info.stats.issueCounts)
  const threadLabel = info.stats.threadCount === 1 ? "thread" : "threads"
  const memoryLabel = info.stats.memoryCount === 1 ? "memory" : "memories"

  const computerContent = (
    <>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[13px] font-medium text-foreground">
          Bot&apos;s computer
        </span>
        <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              workstationReady ? "bg-emerald-500" : "bg-muted-foreground/70"
            )}
          />
          {workstationReady ? "Ready" : "Asleep"}
        </span>
      </div>
      <ComputerMonitorPreview ready={workstationReady} />
    </>
  )

  return (
    <div
      key={info.id}
      className="flex h-full min-h-0 animate-panel-enter flex-col gap-3 overflow-y-auto px-3.5 py-4"
    >
      {/* Centered Hero Profile */}
      <header className="flex flex-col items-center px-2 pt-2 pb-1 text-center">
        <Glyph
          seed={info.glyph}
          className="size-16 rounded-2xl shadow-sm ring-1 ring-border/70"
          title={info.name}
        />
        <h2 className="mt-3 max-w-full truncate text-[18px] leading-tight font-semibold tracking-tight text-foreground">
          {info.name}
        </h2>
        {info.role && (
          <p className="mt-1 max-w-full truncate text-[12.5px] text-muted-foreground">
            {info.role}
          </p>
        )}
      </header>

      {/* Issues Card */}
      <Card
        render={<section />}
        className="gap-2.5 rounded-2xl border border-border/60 bg-card p-3.5 text-[13px] text-inherit ring-0"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12.5px] font-medium text-foreground">Issues</h3>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {openIssueCount} open
          </span>
        </div>
        <ul className="grid grid-cols-2 gap-1.5">
          {issueRows.map((row) => (
            <Card
              key={row.status}
              render={<li />}
              className="flex-row items-center justify-between gap-0 rounded-xl border border-border/50 bg-muted/50 px-2.5 py-1.5 text-[12px] text-inherit ring-0"
            >
              <span className="truncate text-muted-foreground">{row.label}</span>
              <span
                className={cn(
                  "ml-2 shrink-0 font-mono text-[11.5px] tabular-nums",
                  row.count > 0 ? "font-medium text-foreground" : "text-muted-foreground"
                )}
              >
                {row.count}
              </span>
            </Card>
          ))}
        </ul>
        {onOpenIssues && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="mt-0.5 w-full rounded-xl border border-border/50 text-[12px] font-medium transition-[background-color,border-color,transform] duration-150 hover:border-foreground/15 active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100"
            onClick={() => onOpenIssues(info.id)}
          >
            <ListTodoIcon data-icon="inline-start" />
            View issues
          </Button>
        )}
      </Card>

      {/* Bot's Computer Card */}
      {onOpenComputer ? (
        <Card
          render={<button type="button" onClick={onOpenComputer} />}
          className="group/computer w-full cursor-pointer flex-row items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card p-3.5 text-left text-[13px] text-inherit ring-0 transition-[background-color,border-color,transform,box-shadow] duration-180 hover:border-foreground/15 hover:bg-accent active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100"
        >
          {computerContent}
        </Card>
      ) : (
        <Card className="flex-row items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card p-3.5 text-[13px] text-inherit ring-0">
          {computerContent}
        </Card>
      )}

      {/* Instructions & Memories Card */}
      <Card
        render={<section />}
        className="gap-3 rounded-2xl border border-border/60 bg-card p-3.5 text-[13px] text-inherit ring-0"
      >
        <div className="flex flex-col gap-1.5">
          <h3 className="text-[12.5px] font-medium text-foreground">Instructions</h3>
          <p
            className={cn(
              instructions
                ? "text-[12.5px] leading-relaxed whitespace-pre-wrap text-foreground/90"
                : "text-[12.5px] text-muted-foreground italic",
              canExpandInstructions && !instructionsExpanded && "line-clamp-3"
            )}
          >
            {formatInstructions(info.instructions)}
          </p>
          {canExpandInstructions && (
            <button
              type="button"
              onClick={() =>
                setExpandedForId((prev) => (prev === info.id ? null : info.id))
              }
              aria-expanded={instructionsExpanded}
              className="mt-0.5 inline-flex cursor-pointer items-center gap-1 self-start text-[11.5px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground"
            >
              <span>{instructionsExpanded ? "Show less" : "Show more"}</span>
              <ChevronDownIcon
                className={cn(
                  "size-3 transition-transform duration-180 motion-reduce:transition-none",
                  instructionsExpanded && "rotate-180"
                )}
              />
            </button>
          )}
        </div>

        <div className="border-t border-border/50 pt-3">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <h3 className="text-[12.5px] font-medium text-foreground">Recent memories</h3>
            {onOpenMemory && (
              <button
                type="button"
                onClick={onOpenMemory}
                className="inline-flex cursor-pointer items-center gap-0.5 text-[11.5px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground"
              >
                <span>Open</span>
                <ChevronRightIcon className="size-3" />
              </button>
            )}
          </div>
          {info.recentMemories.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">Nothing remembered yet.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {info.recentMemories.map((memory) => (
                <Card
                  key={memory.id}
                  render={<li />}
                  className="gap-0.5 rounded-xl bg-muted/50 px-2.5 py-2 text-[13px] text-inherit ring-0"
                >
                  <p className="text-[12px] leading-snug text-foreground/90">
                    {formatMemorySnippet(memory.content)}
                  </p>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {formatDistanceToNowStrict(new Date(memory.createdAt), {
                      addSuffix: true,
                    })}
                  </span>
                </Card>
              ))}
            </ul>
          )}
        </div>
      </Card>

      {/* Model Card */}
      <Card
        render={<section />}
        className="flex-row items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card px-3.5 py-2.5 text-[13px] text-inherit ring-0"
      >
        <span className="shrink-0 text-[12.5px] font-medium text-muted-foreground">
          Model
        </span>
        <div className="flex min-w-0 flex-col items-end text-right">
          <span className="max-w-full truncate text-[12.5px] font-medium text-foreground">
            {formatModel(info.model)}
          </span>
          <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
            {info.stats.threadCount} {threadLabel} · {info.stats.memoryCount}{" "}
            {memoryLabel}
          </span>
        </div>
      </Card>
    </div>
  )
}

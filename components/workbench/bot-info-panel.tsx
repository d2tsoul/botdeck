"use client"

import * as React from "react"
import { formatDistanceToNowStrict } from "date-fns"
import { ListTodoIcon, RotateCwIcon } from "lucide-react"

import { Glyph } from "@/components/glyph"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { BotInfo, IssueCounts, IssueStatus } from "@/lib/bot-info"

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

export function BotInfoPanel({
  agentId,
  onOpenIssues,
  refreshKey = 0,
}: {
  agentId: string | null
  onOpenIssues?: (agentId: string) => void
  refreshKey?: number
}) {
  const [state, setState] = React.useState<LoadState | null>(null)
  const [attempt, setAttempt] = React.useState(0)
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
      <div className="flex flex-col items-center gap-1 p-8 text-center">
        <span className="font-mono text-[11px] text-faint">{"// no bot"}</span>
        <p className="text-[12.5px] text-muted-foreground">
          Select a bot to see its role, model, memories and issues.
        </p>
      </div>
    )
  }

  if (!state || state.key !== requestKey) {
    return (
      <div className="grid place-items-center p-6" aria-busy="true">
        <Spinner className="text-muted-foreground" />
      </div>
    )
  }

  if (state.kind === "error") {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 p-8 text-center">
        <span className="font-mono text-[11px] text-faint">{"// error"}</span>
        <p className="text-[12.5px] text-muted-foreground">
          Couldn&apos;t load this bot: {state.message}
        </p>
        <Button
          size="xs"
          variant="outline"
          className="transition-[background-color,border-color,transform] duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
          onClick={() => setAttempt((n) => n + 1)}
        >
          <RotateCwIcon data-icon="inline-start" />
          Retry
        </Button>
      </div>
    )
  }

  const { info } = state
  const instructions = info.instructions?.trim()
  const stats = [
    { label: "Threads", value: info.stats.threadCount },
    { label: "Memories", value: info.stats.memoryCount },
    { label: "Open issues", value: countOpenIssues(info.stats.issueCounts) },
  ]

  return (
    <div
      key={info.id}
      className="flex h-full min-h-0 animate-panel-enter flex-col overflow-y-auto"
    >
      <header className="flex items-center gap-2.5 border-b p-3">
        <Glyph seed={info.glyph} className="size-9" title={info.name} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[13.5px] font-medium">{info.name}</span>
          <span className="truncate text-[12px] text-muted-foreground">{info.role}</span>
        </div>
        <span className="max-w-[45%] truncate rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground transition-colors duration-150 hover:border-foreground/20 hover:text-foreground">
          {formatModel(info.model)}
        </span>
      </header>

      <section className="flex flex-col gap-1.5 border-b p-3">
        <h3 className="font-mono text-[10.5px] text-faint uppercase">Instructions</h3>
        <p
          className={
            instructions
              ? "text-[12.5px] leading-relaxed whitespace-pre-wrap"
              : "text-[12.5px] text-muted-foreground italic"
          }
        >
          {formatInstructions(info.instructions)}
        </p>
      </section>

      <section className="grid grid-cols-3 gap-2 border-b p-3">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="interactive-card flex flex-col rounded-md border bg-card/50 px-2 py-1.5"
          >
            <span className="text-[15px] font-medium tabular-nums">{stat.value}</span>
            <span className="text-[10.5px] text-muted-foreground">{stat.label}</span>
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-1.5 border-b p-3">
        <h3 className="font-mono text-[10.5px] text-faint uppercase">Issues</h3>
        <ul className="grid grid-cols-2 gap-1.5">
          {formatIssueBreakdown(info.stats.issueCounts).map((row) => (
            <li
              key={row.status}
              className="group/pill interactive-row flex items-center justify-between rounded-md border border-border/70 bg-surface/60 px-2 py-1 text-[12px] hover:border-foreground/15"
            >
              <span className="text-muted-foreground transition-colors duration-150 group-hover/pill:text-foreground">
                {row.label}
              </span>
              <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[11px] tabular-nums transition-colors duration-150 group-hover/pill:bg-accent">
                {row.count}
              </span>
            </li>
          ))}
        </ul>
        {onOpenIssues && (
          <Button
            size="xs"
            variant="outline"
            className="mt-1 self-start transition-[background-color,border-color,transform] duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
            onClick={() => onOpenIssues(info.id)}
          >
            <ListTodoIcon data-icon="inline-start" />
            View issues
          </Button>
        )}
      </section>

      <section className="flex flex-col gap-1.5 p-3">
        <h3 className="font-mono text-[10.5px] text-faint uppercase">Recent memories</h3>
        {info.recentMemories.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground">Nothing remembered yet.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {info.recentMemories.map((memory) => (
              <li
                key={memory.id}
                className="interactive-row -mx-2 flex flex-col gap-0.5 rounded-md px-2 py-1.5"
              >
                <p className="text-[12.5px] leading-snug">
                  {formatMemorySnippet(memory.content)}
                </p>
                <span className="font-mono text-[10px] text-faint">
                  {formatDistanceToNowStrict(new Date(memory.createdAt), {
                    addSuffix: true,
                  })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

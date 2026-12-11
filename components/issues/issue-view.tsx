"use client"

import * as React from "react"
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleDashedIcon,
  KanbanIcon,
  ListIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react"

import { Glyph } from "@/components/glyph"
import {
  IssueDialog,
  PRIORITY_OPTIONS,
  readIssueResponse,
  STATUS_OPTIONS,
  type IssueAgent,
  type IssueRecord,
} from "@/components/issues/issue-dialog"
import { AnimatedTabs } from "@/components/ui/animated-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  indexWorkersByIssue,
  type WorkerView,
} from "@/components/workbench/activity-panel"
import type { IssuePriority, IssueStatus } from "@/lib/issues"
import { cn } from "@/lib/utils"

export type WorkerSummary = WorkerView

export interface IssueGroupFilter {
  // Only keep issues assigned to this bot; null/undefined keeps every issue
  agentId?: string | null
  // Case-insensitive match on identifier, title, description or labels
  search?: string
}

export type IssueGroup<T> = { status: IssueStatus; label: string; issues: T[] }

type GroupableIssue = Pick<
  IssueRecord,
  "identifier" | "title" | "description" | "status" | "labels" | "agentId"
>

// Filters issues and buckets them into the five workflow columns, in board
// order. Every status gets a group (possibly empty); input order is kept.
export function groupIssuesByStatus<T extends GroupableIssue>(
  issues: readonly T[],
  filter: IssueGroupFilter = {}
): IssueGroup<T>[] {
  const query = filter.search?.trim().toLowerCase() ?? ""
  const groups = STATUS_OPTIONS.map((option) => ({
    status: option.value,
    label: option.label,
    issues: [] as T[],
  }))
  const byStatus = new Map(groups.map((group) => [group.status, group]))

  for (const issue of issues) {
    if (filter.agentId && issue.agentId !== filter.agentId) continue
    if (
      query &&
      ![issue.identifier, issue.title, issue.description ?? "", ...issue.labels].some(
        (field) => field.toLowerCase().includes(query)
      )
    ) {
      continue
    }
    byStatus.get(issue.status)?.issues.push(issue)
  }
  return groups
}

const PRIORITY_STYLES: Record<IssuePriority, string> = {
  urgent: "border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400",
  high: "border-orange-500/40 bg-orange-500/10 text-orange-600 dark:text-orange-400",
  medium: "border-yellow-500/40 bg-yellow-500/10 text-yellow-700 dark:text-yellow-400",
  low: "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  none: "border-border bg-muted text-muted-foreground",
}

const STATUS_DOT: Record<IssueStatus, string> = {
  triage: "bg-fuchsia-500",
  backlog: "bg-zinc-400",
  in_progress: "bg-amber-500",
  in_review: "bg-sky-500",
  done: "bg-emerald-500",
}

const priorityLabel = (priority: IssuePriority) =>
  PRIORITY_OPTIONS.find((option) => option.value === priority)?.label ?? priority

function PriorityBadge({ priority }: { priority: IssuePriority }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded border px-1.5 py-px font-mono text-[10.5px]",
        PRIORITY_STYLES[priority]
      )}
    >
      {priorityLabel(priority)}
    </span>
  )
}

function LabelPills({ labels }: { labels: string[] }) {
  return labels.map((label) => (
    <span
      key={label}
      className="shrink-0 rounded-full border px-2 py-px text-[11px] text-muted-foreground"
    >
      {label}
    </span>
  ))
}

function WorkerBadge({
  worker,
  onOpen,
}: {
  worker: WorkerSummary
  onOpen?: (worker: WorkerSummary) => void
}) {
  const isWorking = worker.status === "working"
  const isFailed = worker.status === "failed"
  const statusLabel = isWorking ? "Working" : isFailed ? "Failed" : "Finished"

  const content = (
    <>
      {isWorking ? (
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 animate-pulse-dot rounded-full bg-emerald-400 text-emerald-400"
        />
      ) : isFailed ? (
        <AlertCircleIcon
          aria-hidden="true"
          className="size-3 shrink-0 text-destructive"
        />
      ) : (
        <CheckCircle2Icon
          aria-hidden="true"
          className="size-3 shrink-0 text-emerald-500"
        />
      )}
      <span className="shrink-0 font-medium">{statusLabel}</span>
      <span className="max-w-28 truncate opacity-80">· {worker.title}</span>
    </>
  )

  const badgeClass = cn(
    "inline-flex max-w-48 shrink-0 items-center gap-1 rounded-full border px-2 py-px text-[11px] transition-colors",
    isWorking
      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20"
      : isFailed
        ? "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15"
        : "border-border/70 bg-muted/70 text-muted-foreground hover:border-foreground/20 hover:text-foreground"
  )

  if (onOpen) {
    return (
      <button
        type="button"
        title={`Open worker: ${worker.title}`}
        onClick={(event) => {
          event.stopPropagation()
          onOpen(worker)
        }}
        className={cn(badgeClass, "cursor-pointer")}
      >
        {content}
      </button>
    )
  }

  return (
    <span title={`${statusLabel}: ${worker.title}`} className={badgeClass}>
      {content}
    </span>
  )
}

function AssigneePill({ agent }: { agent?: IssueAgent }) {
  if (!agent) {
    return (
      <span className="flex shrink-0 items-center gap-1 text-[11px] text-faint">
        <CircleDashedIcon className="size-3.5" />
        Unassigned
      </span>
    )
  }
  return (
    <span
      className="flex shrink-0 items-center gap-1 rounded-full border py-px pr-2 pl-0.5 text-[11px]"
      title={agent.role}
    >
      <Glyph seed={agent.glyph} className="size-4 rounded-full" />
      {agent.name}
    </span>
  )
}

function StatusMenu({
  status,
  onChange,
}: {
  status: IssueStatus
  onChange: (status: IssueStatus) => void
}) {
  const label = STATUS_OPTIONS.find((option) => option.value === status)?.label
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Status: ${label}`}
        className="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[12px] text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-accent hover:text-foreground active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
        onClick={(e) => e.stopPropagation()}
      >
        <span className={cn("size-2 rounded-full", STATUS_DOT[status])} />
        {label}
        <ChevronDownIcon className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-40"
        onClick={(e) => e.stopPropagation()}
      >
        <DropdownMenuRadioGroup
          value={status}
          onValueChange={(value) => {
            if (value !== status) onChange(value as IssueStatus)
          }}
        >
          {STATUS_OPTIONS.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              <span className={cn("size-2 rounded-full", STATUS_DOT[option.value])} />
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type Layout = "list" | "board"
export type IssueScope = "bot" | "all"

export function resolveInitialIssueScope(
  activeAgentId: string | null | undefined,
  defaultScope?: IssueScope
): IssueScope {
  if (!activeAgentId) return "all"
  return defaultScope ?? "bot"
}

const SEGMENTED = "rounded-full border-border/70 bg-elevated/60"

export function IssueView({
  activeAgentId = null,
  agents,
  defaultScope,
  onOpenWorker,
}: {
  activeAgentId?: string | null
  agents: IssueAgent[]
  defaultScope?: IssueScope
  onOpenWorker?: (worker: WorkerSummary) => void
}) {
  const [issues, setIssues] = React.useState<IssueRecord[]>([])
  const [workers, setWorkers] = React.useState<WorkerSummary[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [layout, setLayout] = React.useState<Layout>("list")
  const [scope, setScope] = React.useState<IssueScope>(() =>
    resolveInitialIssueScope(activeAgentId, defaultScope)
  )
  const [search, setSearch] = React.useState("")
  const [dialog, setDialog] = React.useState<{
    issue: IssueRecord | null
    status?: IssueStatus
  } | null>(null)

  const agentsById = React.useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent])),
    [agents]
  )

  const workersByIssue = React.useMemo(() => indexWorkersByIssue(workers), [workers])

  const [reloadTick, setReloadTick] = React.useState(0)

  React.useEffect(() => {
    const controller = new AbortController()
    async function fetchAll() {
      const workersPromise = fetch("/api/workers", {
        cache: "no-store",
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { workers?: WorkerSummary[] } | null) => {
          if (!controller.signal.aborted && Array.isArray(data?.workers)) {
            setWorkers(data.workers)
          }
        })
        .catch(() => {
          // Gracefully ignore worker fetch failures so issues still load cleanly
        })

      try {
        const res = await fetch("/api/issues", {
          cache: "no-store",
          signal: controller.signal,
        })
        const data = await readIssueResponse<{ issues: IssueRecord[] }>(res)
        setIssues(data.issues)
        setError(null)
      } catch (err) {
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : "Couldn't load issues.")
      }
      await workersPromise
      if (!controller.signal.aborted) setLoading(false)
    }
    void fetchAll()
    return () => controller.abort()
  }, [reloadTick])

  const load = () => {
    setLoading(true)
    setError(null)
    setReloadTick((n) => n + 1)
  }

  const botIssueCount = React.useMemo(
    () =>
      activeAgentId
        ? issues.filter((issue) => issue.agentId === activeAgentId).length
        : 0,
    [issues, activeAgentId]
  )

  const countBadge = (count: number) =>
    count > 0 ? (
      <span className="rounded bg-muted px-1 font-mono text-[10px] leading-4 text-muted-foreground tabular-nums">
        {count}
      </span>
    ) : undefined

  const groups = groupIssuesByStatus(issues, {
    agentId: activeAgentId && scope === "bot" ? activeAgentId : null,
    search,
  })

  const upsert = (issue: IssueRecord) =>
    setIssues((current) =>
      current.some((item) => item.id === issue.id)
        ? current.map((item) => (item.id === issue.id ? issue : item))
        : [issue, ...current]
    )

  const changeStatus = async (issue: IssueRecord, status: IssueStatus) => {
    upsert({ ...issue, status })
    try {
      const res = await fetch(`/api/issues/${issue.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      })
      const data = await readIssueResponse<{ issue: IssueRecord }>(res)
      upsert(data.issue)
    } catch (err) {
      upsert(issue)
      toast.add({
        type: "error",
        title: `Couldn't move ${issue.identifier}`,
        description: err instanceof Error ? err.message : undefined,
      })
    }
  }

  const renderIssue = (issue: IssueRecord, compact: boolean) => {
    const boundWorker = workersByIssue.get(issue.id)
    return (
      <div
        key={issue.id}
        role="button"
        tabIndex={0}
        onClick={() => setDialog({ issue })}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault()
            setDialog({ issue })
          }
        }}
        className={cn(
          "group/issue flex cursor-pointer gap-2 outline-none focus-visible:bg-accent/40",
          compact
            ? "interactive-card flex-col rounded-2xl border border-border/70 bg-elevated/70 p-3"
            : "interactive-row items-center rounded-2xl px-3 py-2 hover:bg-elevated/60"
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground transition-colors duration-150 group-hover/issue:text-foreground/80">
            {issue.identifier}
          </span>
          <span className="truncate text-[13px] transition-colors duration-150 group-hover/issue:text-foreground">
            {issue.title}
          </span>
        </div>
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-1.5",
            !compact && "ml-auto flex-nowrap"
          )}
        >
          {boundWorker && <WorkerBadge worker={boundWorker} onOpen={onOpenWorker} />}
          <PriorityBadge priority={issue.priority} />
          <LabelPills labels={issue.labels} />
          <AssigneePill
            agent={issue.agentId ? agentsById.get(issue.agentId) : undefined}
          />
          <StatusMenu
            status={issue.status}
            onChange={(next) => changeStatus(issue, next)}
          />
        </div>
      </div>
    )
  }

  const groupHeader = (group: IssueGroup<IssueRecord>) => (
    <div className="flex items-center gap-2 px-3 py-2">
      <span className={cn("size-2 rounded-full", STATUS_DOT[group.status])} />
      <span className="text-[12px] font-medium">{group.label}</span>
      <span className="font-mono text-[11px] text-muted-foreground">
        {group.issues.length}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        className="ml-auto rounded-full text-muted-foreground transition-[color,background-color,transform] duration-150 hover:scale-105 hover:text-foreground active:scale-95 motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:active:scale-100"
        aria-label={`New ${group.label} issue`}
        onClick={() => setDialog({ issue: null, status: group.status })}
      >
        <PlusIcon />
      </Button>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <AnimatedTabs
          ariaLabel="Layout"
          size="sm"
          className={SEGMENTED}
          value={layout}
          onChange={setLayout}
          items={[
            { id: "list", label: "List", icon: <ListIcon className="size-3.5" /> },
            { id: "board", label: "Board", icon: <KanbanIcon className="size-3.5" /> },
          ]}
        />
        {activeAgentId && (
          <AnimatedTabs
            ariaLabel="Scope"
            size="sm"
            className={SEGMENTED}
            value={scope}
            onChange={setScope}
            items={[
              {
                id: "bot",
                label: "This Bot",
                badge: countBadge(botIssueCount),
              },
              {
                id: "all",
                label: "All Bots",
                badge: countBadge(issues.length),
              },
            ]}
          />
        )}
        <div className="relative min-w-40 flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search issues…"
            aria-label="Search issues"
            className="h-8 rounded-full border-border/70 bg-elevated/60 pl-8 text-[13px]"
          />
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Refresh issues"
          onClick={load}
          disabled={loading}
          className="group/refresh rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100"
        >
          {loading ? (
            <Spinner />
          ) : (
            <RefreshCwIcon className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/refresh:rotate-45 motion-reduce:transition-none motion-reduce:group-hover/refresh:rotate-0" />
          )}
        </Button>
        <Button
          size="sm"
          onClick={() => setDialog({ issue: null })}
          className="rounded-full bg-foreground text-background transition-[background-color,box-shadow,transform] duration-150 hover:bg-foreground/90 hover:shadow-xs active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
        >
          <PlusIcon data-icon="inline-start" />
          New issue
        </Button>
      </div>

      {error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-[13px] text-muted-foreground">
          <p role="alert">{error}</p>
          <Button size="sm" variant="outline" className="rounded-full" onClick={load}>
            Retry
          </Button>
        </div>
      ) : loading && issues.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      ) : layout === "list" ? (
        <div
          key="list"
          className="flex min-h-0 flex-1 animate-panel-enter flex-col gap-3 overflow-y-auto px-4 pb-4"
        >
          {groups.map((group) => (
            <section
              key={group.status}
              aria-label={group.label}
              className="rounded-2xl border border-border/70 bg-surface/50 p-1"
            >
              <div className="sticky top-0 z-10 rounded-xl bg-surface/80 backdrop-blur">
                {groupHeader(group)}
              </div>
              {group.issues.map((issue) => renderIssue(issue, false))}
            </section>
          ))}
        </div>
      ) : (
        <div
          key="board"
          className="flex min-h-0 flex-1 animate-panel-enter gap-3 overflow-x-auto px-4 pb-4"
        >
          {groups.map((group) => (
            <section
              key={group.status}
              aria-label={group.label}
              className="flex min-w-[210px] flex-1 flex-col rounded-2xl border border-border/70 bg-surface/50"
            >
              {groupHeader(group)}
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
                {group.issues.map((issue) => renderIssue(issue, true))}
              </div>
            </section>
          ))}
        </div>
      )}

      <IssueDialog
        open={!!dialog}
        onOpenChange={(open) => !open && setDialog(null)}
        issue={dialog?.issue}
        defaultStatus={dialog?.status}
        defaultAgentId={activeAgentId}
        agents={agents}
        onSaved={upsert}
        onDeleted={(id) =>
          setIssues((current) => current.filter((item) => item.id !== id))
        }
      />
    </div>
  )
}

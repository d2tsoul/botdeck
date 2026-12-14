"use client"

import * as React from "react"

import {
  IssueDialog,
  readIssueResponse,
  type IssueAgent,
  type IssueRecord,
} from "@/components/issues/issue-dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useNotifications } from "@/components/workspace/notifier"
import { useCachedFetch } from "@/lib/client-cache"
import {
  indexWorkersByIssue,
  type WorkerView,
} from "@/components/workbench/activity-panel"
import type { IssueStatus } from "@/lib/issues"
import { cn } from "@/lib/utils"

export type WorkerSummary = WorkerView

export type GhostIssueGroupKey = "in_progress" | "todo" | "done"

export const GHOST_ISSUE_GROUPS: ReadonlyArray<{
  key: GhostIssueGroupKey
  label: string
  defaultStatus: IssueStatus
}> = [
  { key: "in_progress", label: "In progress", defaultStatus: "in_progress" },
  { key: "todo", label: "To do", defaultStatus: "backlog" },
  { key: "done", label: "Done", defaultStatus: "done" },
]

export function ghostGroupForStatus(status: IssueStatus): GhostIssueGroupKey {
  if (status === "done") return "done"
  if (status === "in_progress" || status === "in_review") return "in_progress"
  return "todo"
}

export function nextStatusForGroup(group: GhostIssueGroupKey): IssueStatus {
  if (group === "todo") return "in_progress"
  if (group === "in_progress") return "done"
  return "backlog"
}

export interface IssueGroupFilter {
  // Only keep issues assigned to this bot; null/undefined keeps every issue
  agentId?: string | null
  // Case-insensitive match on identifier, title, description or labels
  search?: string
}

export type IssueGroup<T> = {
  status: GhostIssueGroupKey
  label: string
  defaultStatus: IssueStatus
  issues: T[]
}

type GroupableIssue = Pick<
  IssueRecord,
  "identifier" | "title" | "description" | "status" | "labels" | "agentId"
>

// Filters issues and buckets them into the three Ghost groups:
// In progress, To do, and Done. Input order is preserved.
export function groupIssuesByStatus<T extends GroupableIssue>(
  issues: readonly T[],
  filter: IssueGroupFilter = {}
): IssueGroup<T>[] {
  const query = filter.search?.trim().toLowerCase() ?? ""
  const groups = GHOST_ISSUE_GROUPS.map((group) => ({
    status: group.key,
    label: group.label,
    defaultStatus: group.defaultStatus,
    issues: [] as T[],
  }))
  const byKey = new Map(groups.map((group) => [group.status, group]))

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
    byKey.get(ghostGroupForStatus(issue.status))?.issues.push(issue)
  }
  return groups
}

export function countOpenIssues(issues: readonly Pick<IssueRecord, "status">[]): number {
  let open = 0
  for (const issue of issues) {
    if (ghostGroupForStatus(issue.status) !== "done") open += 1
  }
  return open
}

export function formatIssueTime(
  value: string | number | Date,
  nowMs: number = Date.now()
): string {
  const ts = value instanceof Date ? value.getTime() : new Date(value).getTime()
  if (!Number.isFinite(ts) || ts <= 0) return ""
  const diffMs = Math.max(0, nowMs - ts)
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return "Now"
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days === 1) return "Yesterday"
  return `${days}d`
}

export function resolveWorkerAgentId(
  issue: Pick<IssueRecord, "agentId">,
  activeAgentId: string | null | undefined,
  agents: readonly Pick<IssueAgent, "id">[]
): string | null {
  return issue.agentId || activeAgentId || agents[0]?.id || null
}

export type IssueLayout = "list" | "board"
export type IssueScope = "bot" | "all"

export function resolveInitialIssueScope(
  activeAgentId: string | null | undefined,
  defaultScope?: IssueScope
): IssueScope {
  if (!activeAgentId) return "all"
  return defaultScope ?? "bot"
}

export function IssueStatusMark({ state }: { state: GhostIssueGroupKey }) {
  if (state === "done") {
    return (
      <span
        aria-hidden="true"
        data-status-mark="done"
        className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[#303034] text-[#C8C8CC]"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 12.4 10.3 16.7 18 7.6" />
        </svg>
      </span>
    )
  }

  if (state === "in_progress") {
    return (
      <svg
        aria-hidden="true"
        data-status-mark="in_progress"
        width="18"
        height="18"
        viewBox="0 0 18 18"
        fill="none"
        strokeWidth="1.5"
        className="shrink-0"
      >
        <circle cx="9" cy="9" r="6.5" stroke="#3D3D3F" />
        <path d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5" stroke="#F2F2F3" strokeLinecap="round" />
      </svg>
    )
  }

  return (
    <svg
      aria-hidden="true"
      data-status-mark="todo"
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      strokeWidth="1.5"
      className="shrink-0"
    >
      <circle cx="9" cy="9" r="6.5" stroke="#3D3D3F" />
    </svg>
  )
}

function WorkerBadge({
  worker,
  number,
  onOpen,
}: {
  worker: WorkerSummary
  number: number
  onOpen?: (worker: WorkerSummary) => void
}) {
  const label = worker.title?.trim() || `Worker ${number}`
  const inner = (
    <>
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center rounded-[6px] bg-[#272729] text-[11px] font-medium text-[#C8C8CC] tabular-nums"
      >
        {number}
      </span>
      <span className="max-w-32 truncate">{label}</span>
    </>
  )

  if (onOpen) {
    return (
      <button
        type="button"
        title={`Open worker: ${label}`}
        onClick={(event) => {
          event.stopPropagation()
          onOpen(worker)
        }}
        className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-[#9A9AA0] transition-colors hover:text-[#F2F2F3]"
      >
        {inner}
      </button>
    )
  }

  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-[#9A9AA0]">
      {inner}
    </span>
  )
}

// GET /api/issues is unscoped (bot filtering happens client-side), so every
// IssueView shares the "all" entry
export function issuesCacheKey(scope: IssueScope = "all"): string {
  return `issues:${scope}`
}
export const ISSUE_WORKERS_CACHE_KEY = "workers:all"

const NO_ISSUES: IssueRecord[] = []
const NO_WORKERS: WorkerSummary[] = []

async function fetchIssues(): Promise<IssueRecord[]> {
  const res = await fetch("/api/issues", { cache: "no-store" })
  const data = await readIssueResponse<{ issues: IssueRecord[] }>(res)
  return data.issues
}

async function fetchAllWorkers(): Promise<WorkerSummary[]> {
  const res = await fetch("/api/workers", { cache: "no-store" })
  if (!res.ok) throw new Error(`Couldn't load workers (${res.status})`)
  const data = (await res.json()) as { workers?: WorkerSummary[] }
  return Array.isArray(data.workers) ? data.workers : []
}

// Memoized + cache-backed: Chat <-> Issues switches render the last list instantly
export const IssueView = React.memo(function IssueView({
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
  const issuesQuery = useCachedFetch(issuesCacheKey(), fetchIssues)
  const workersQuery = useCachedFetch(ISSUE_WORKERS_CACHE_KEY, fetchAllWorkers)
  const issues = issuesQuery.data ?? NO_ISSUES
  const workers = workersQuery.data ?? NO_WORKERS
  const loading =
    issuesQuery.isValidating || (issuesQuery.data === undefined && !issuesQuery.error)
  // Keep showing cached issues when a background refresh fails
  const error =
    issuesQuery.data === undefined && issuesQuery.error && !issuesQuery.isValidating
      ? issuesQuery.error instanceof Error
        ? issuesQuery.error.message
        : "Couldn't load issues."
      : null
  const { mutate: setIssues, refresh: refreshIssues } = issuesQuery
  const { mutate: setWorkers, refresh: refreshWorkers } = workersQuery
  // Tasks a model (or another tab) creates show up live. Outside the
  // notifications provider `listen` is a no-op, so this stays safe there.
  const { listen } = useNotifications()
  React.useEffect(
    () =>
      listen((event) => {
        if (event.type === "issues-changed") void refreshIssues()
      }),
    [listen, refreshIssues]
  )
  const [layout, setLayout] = React.useState<IssueLayout>("list")
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [search, setSearch] = React.useState("")
  const [spawningId, setSpawningId] = React.useState<string | null>(null)
  const [updatingId, setUpdatingId] = React.useState<string | null>(null)
  const [dialog, setDialog] = React.useState<{
    issue: IssueRecord | null
    status?: IssueStatus
  } | null>(null)

  const initialScope = resolveInitialIssueScope(activeAgentId, defaultScope)
  const [prevScopeKey, setPrevScopeKey] = React.useState(
    `${activeAgentId ?? ""}:${defaultScope ?? ""}`
  )
  const [scope, setScope] = React.useState<IssueScope>(initialScope)
  const scopeKey = `${activeAgentId ?? ""}:${defaultScope ?? ""}`
  if (scopeKey !== prevScopeKey) {
    setPrevScopeKey(scopeKey)
    setScope(initialScope)
  }

  const workersByIssue = React.useMemo(() => indexWorkersByIssue(workers), [workers])
  const workerNumbers = React.useMemo(
    () => new Map(workers.map((worker, idx) => [worker.id, idx + 1])),
    [workers]
  )

  const load = () => {
    void refreshIssues()
    void refreshWorkers()
  }

  const filterAgentId = activeAgentId && scope === "bot" ? activeAgentId : null

  const groups = React.useMemo(
    () => groupIssuesByStatus(issues, { agentId: filterAgentId, search }),
    [issues, filterAgentId, search]
  )
  const openCount = React.useMemo(
    () =>
      countOpenIssues(
        filterAgentId ? issues.filter((issue) => issue.agentId === filterAgentId) : issues
      ),
    [issues, filterAgentId]
  )

  // Optimistic writes go straight to the shared cache entry
  const upsert = (issue: IssueRecord) =>
    setIssues((current = NO_ISSUES) =>
      current.some((item) => item.id === issue.id)
        ? current.map((item) => (item.id === issue.id ? issue : item))
        : [issue, ...current]
    )

  const handleCycleStatus = async (
    event: React.MouseEvent,
    issue: IssueRecord,
    groupKey: GhostIssueGroupKey
  ) => {
    event.stopPropagation()
    if (updatingId) return

    const nextStatus = nextStatusForGroup(groupKey)
    const previous = issue
    setUpdatingId(issue.id)
    upsert({ ...issue, status: nextStatus })

    try {
      const res = await fetch(`/api/issues/${issue.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      })
      const data = await readIssueResponse<{ issue: IssueRecord }>(res)
      upsert(data.issue)
    } catch (err) {
      upsert(previous)
      toast.add({
        type: "error",
        title: `Couldn't update ${issue.identifier}`,
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setUpdatingId(null)
    }
  }

  const handleSpawnWorker = async (event: React.MouseEvent, issue: IssueRecord) => {
    event.stopPropagation()
    if (spawningId) return

    const targetAgentId = resolveWorkerAgentId(issue, activeAgentId, agents)
    if (!targetAgentId) {
      toast.add({
        type: "error",
        title: "Create a bot before spawning a worker",
      })
      return
    }

    setSpawningId(issue.id)
    try {
      const res = await fetch("/api/workers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId: targetAgentId,
          title: issue.title,
          issueId: issue.id,
          start: true,
          prompt: issue.description
            ? `${issue.title}\n\n${issue.description}`
            : issue.title,
        }),
      })
      const data = await readIssueResponse<{ worker: WorkerSummary }>(res)
      setWorkers((current = NO_WORKERS) => [data.worker, ...current])
      upsert({ ...issue, status: "in_progress" })
      toast.add({
        type: "success",
        title: `Spawned worker for ${issue.identifier}`,
      })
      onOpenWorker?.(data.worker)
    } catch (err) {
      toast.add({
        type: "error",
        title: `Couldn't spawn worker for ${issue.identifier}`,
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setSpawningId(null)
    }
  }

  const headerBar = (
    <div className="flex h-10 shrink-0 items-center justify-between gap-4">
      <div className="flex items-baseline gap-3">
        <h1 className="m-0 flex items-baseline gap-2 text-[20px] font-medium tracking-[-0.01em] text-[#F2F2F3]">
          Issues
          <span className="text-[13px] font-normal tracking-normal text-[#9A9AA0] tabular-nums">
            {openCount} open
          </span>
        </h1>
        {activeAgentId && (
          <button
            type="button"
            aria-pressed={scope === "all"}
            onClick={() => setScope((current) => (current === "bot" ? "all" : "bot"))}
            className="text-[12px] text-[#9A9AA0] transition-colors hover:text-[#F2F2F3]"
          >
            {scope === "bot" ? "This bot" : "All bots"}
          </button>
        )}
      </div>
      {/* Search stays a quiet, unfilled icon so the header reads as
          Issues · N open on the left, [List | Board] + New issue on the right */}
      <div className="flex items-center gap-3">
        {searchOpen ? (
          <input
            type="search"
            aria-label="Filter issues"
            value={search}
            autoFocus
            placeholder="Filter issues"
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setSearch("")
                setSearchOpen(false)
              }
            }}
            onBlur={() => {
              if (!search.trim()) setSearchOpen(false)
            }}
            className="h-8 w-40 rounded-[8px] bg-[#1A1A1D] px-2.5 text-[12px] text-[#F2F2F3] outline-none placeholder:text-[#9A9AA0] focus:shadow-[0_0_0_1.5px_#9A9AA0]"
          />
        ) : (
          <button
            type="button"
            aria-label="Filter issues"
            onClick={() => setSearchOpen(true)}
            className="flex size-8 items-center justify-center rounded-full bg-transparent text-[#9A9AA0] transition-colors hover:bg-[#222226] hover:text-[#F2F2F3] active:bg-[#272729]"
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <circle cx="7.6" cy="7.6" r="5.4" />
              <path d="M11.6 11.6 15.4 15.4" />
            </svg>
          </button>
        )}
        <div className="gh-switch" role="group" aria-label="Layout">
          <button
            type="button"
            aria-current={layout === "list" ? "true" : undefined}
            onClick={() => setLayout("list")}
          >
            List
          </button>
          <button
            type="button"
            aria-current={layout === "board" ? "true" : undefined}
            onClick={() => setLayout("board")}
          >
            Board
          </button>
        </div>
        <button
          type="button"
          onClick={() => setDialog({ issue: null })}
          className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[#222226] pr-3 pl-2 text-[12px] text-[#F2F2F3] transition-colors hover:bg-[#272729] active:bg-[#303034]"
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          >
            <path d="M8 3v10M3 8h10" />
          </svg>
          New issue
        </button>
      </div>
    </div>
  )

  const renderListRow = (issue: IssueRecord, groupKey: GhostIssueGroupKey) => {
    const boundWorker = workersByIssue.get(issue.id)
    const workerNum = boundWorker ? (workerNumbers.get(boundWorker.id) ?? 1) : 1
    const isDone = groupKey === "done"
    const canSpawn = groupKey === "todo" && !boundWorker
    const isSpawning = spawningId === issue.id
    const timeLabel = formatIssueTime(issue.updatedAt || issue.createdAt)

    return (
      <li key={issue.id}>
        <div
          role="button"
          tabIndex={0}
          aria-label={`${issue.identifier}, ${issue.title}, ${groupKey.replace("_", " ")}`}
          onClick={() => setDialog({ issue })}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault()
              setDialog({ issue })
            }
          }}
          className="group/row flex h-[44px] w-full cursor-pointer items-center gap-3 rounded-[10px] px-[10px] text-left transition-colors hover:bg-[#222226] focus-visible:bg-[#222226] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2F2F3]"
        >
          <button
            type="button"
            aria-label={`Change status for ${issue.identifier}`}
            disabled={updatingId === issue.id}
            onClick={(event) => void handleCycleStatus(event, issue, groupKey)}
            className="flex shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2F2F3]"
          >
            <IssueStatusMark state={groupKey} />
          </button>
          <span className="w-[44px] shrink-0 text-[12px] text-[#9A9AA0] tabular-nums">
            {issue.identifier}
          </span>
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[14px]",
              isDone ? "text-[#8F8F91] line-through" : "text-[#F2F2F3]"
            )}
          >
            {issue.title}
          </span>
          {boundWorker && (
            <WorkerBadge worker={boundWorker} number={workerNum} onOpen={onOpenWorker} />
          )}
          {canSpawn && (
            <button
              type="button"
              disabled={isSpawning}
              onClick={(event) => void handleSpawnWorker(event, issue)}
              className="hidden h-[28px] shrink-0 items-center gap-1.5 rounded-[8px] bg-[#303034] px-[10px] text-[12px] text-[#F2F2F3] transition-colors group-focus-within/row:inline-flex group-hover/row:inline-flex hover:bg-[#3D3D3F]"
            >
              {isSpawning && <Spinner className="size-3" />}
              Spawn worker
            </button>
          )}
          <span
            className={cn(
              "w-[64px] shrink-0 text-right text-[12px] text-[#9A9AA0] tabular-nums",
              canSpawn && "group-focus-within/row:hidden group-hover/row:hidden"
            )}
          >
            {timeLabel}
          </span>
        </div>
      </li>
    )
  }

  const renderBoardCard = (issue: IssueRecord, groupKey: GhostIssueGroupKey) => {
    const boundWorker = workersByIssue.get(issue.id)
    const workerNum = boundWorker ? (workerNumbers.get(boundWorker.id) ?? 1) : 1
    const isDone = groupKey === "done"
    const canSpawn = groupKey === "todo" && !boundWorker
    const isSpawning = spawningId === issue.id
    const timeLabel = formatIssueTime(issue.updatedAt || issue.createdAt)

    return (
      <li key={issue.id}>
        <div
          role="button"
          tabIndex={0}
          aria-label={`${issue.identifier}, ${issue.title}, ${groupKey.replace("_", " ")}`}
          onClick={() => setDialog({ issue })}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault()
              setDialog({ issue })
            }
          }}
          className="group/card flex w-full cursor-pointer flex-col gap-[10px] rounded-[12px] bg-[#1A1A1D] p-[12px] text-left transition-colors hover:bg-[#222226] focus-visible:bg-[#222226] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2F2F3]"
        >
          <span className="flex items-center gap-2">
            <button
              type="button"
              aria-label={`Change status for ${issue.identifier}`}
              disabled={updatingId === issue.id}
              onClick={(event) => void handleCycleStatus(event, issue, groupKey)}
              className="flex shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2F2F3]"
            >
              <IssueStatusMark state={groupKey} />
            </button>
            <span className="flex-1 text-[12px] text-[#9A9AA0] tabular-nums">
              {issue.identifier}
            </span>
            <span className="text-[12px] text-[#9A9AA0] tabular-nums">{timeLabel}</span>
          </span>
          <span
            className={cn(
              "text-[14px] leading-[1.35]",
              isDone ? "text-[#8F8F91] line-through" : "text-[#F2F2F3]"
            )}
          >
            {issue.title}
          </span>
          {boundWorker ? (
            <WorkerBadge worker={boundWorker} number={workerNum} onOpen={onOpenWorker} />
          ) : canSpawn ? (
            <button
              type="button"
              disabled={isSpawning}
              onClick={(event) => void handleSpawnWorker(event, issue)}
              className="hidden h-[28px] items-center gap-1.5 self-start rounded-[8px] bg-[#303034] px-[10px] text-[12px] text-[#F2F2F3] transition-colors group-focus-within/card:inline-flex group-hover/card:inline-flex hover:bg-[#3D3D3F]"
            >
              {isSpawning && <Spinner className="size-3" />}
              Spawn worker
            </button>
          ) : null}
        </div>
      </li>
    )
  }

  return (
    <div className="gh flex h-full min-h-0 flex-col bg-[#0E0E10] text-[#F2F2F3]">
      {error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-[13px] text-[#9A9AA0]">
          <p role="alert">{error}</p>
          <button type="button" className="gh-btn" onClick={load}>
            Retry
          </button>
        </div>
      ) : loading && issues.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      ) : layout === "list" ? (
        <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pt-2 pb-6">
          <div className="flex w-full max-w-[680px] flex-col gap-5">
            {headerBar}
            {groups.map((group) => (
              <section
                key={group.status}
                aria-label={group.label}
                className="flex flex-col"
              >
                <h2 className="m-0 flex min-h-[32px] items-center gap-2 text-[12px] font-normal text-[#9A9AA0]">
                  {group.label}
                  <span className="tabular-nums">{group.issues.length}</span>
                </h2>
                {group.issues.length === 0 ? (
                  <p className="py-2 text-[12px] text-[#8F8F91]">No issues.</p>
                ) : (
                  <ul className="m-0 -mx-[10px] flex list-none flex-col gap-[2px] p-0">
                    {group.issues.map((issue) => renderListRow(issue, group.status))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pt-2 pb-6">
          {headerBar}
          <div className="flex min-h-0 flex-1 items-start gap-[12px]">
            {groups.map((group) => (
              <section
                key={group.status}
                aria-label={group.label}
                className="flex min-w-0 flex-1 flex-col rounded-[20px] bg-[#141416] px-2 pt-1 pb-2"
              >
                <h2 className="m-0 flex min-h-[36px] items-center gap-2 px-[6px] text-[12px] font-normal text-[#9A9AA0]">
                  {group.label}
                  <span className="tabular-nums">{group.issues.length}</span>
                </h2>
                {group.issues.length === 0 ? (
                  <p className="px-[6px] py-2 text-[12px] text-[#8F8F91]">No issues.</p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-[8px] p-0">
                    {group.issues.map((issue) => renderBoardCard(issue, group.status))}
                  </ul>
                )}
              </section>
            ))}
          </div>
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
          setIssues((current = NO_ISSUES) => current.filter((item) => item.id !== id))
        }
      />
    </div>
  )
})

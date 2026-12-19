"use client"

import * as React from "react"

import {
  IssueDialog,
  isOptimisticIssue,
  readIssueResponse,
  type IssueAgent,
  type IssueDraft,
  type IssueRecord,
  type MilestoneOption,
} from "@/components/issues/issue-dialog"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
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

// Put `next` where the issue `id` sits (or first), dropping any copy of it the
// server already sent; `null` removes the issue
export function replaceIssue(
  list: IssueRecord[],
  id: string,
  next: IssueRecord | null
): IssueRecord[] {
  if (!next) return list.filter((item) => item.id !== id)
  const target = list.some((item) => item.id === id) ? id : next.id
  if (!list.some((item) => item.id === target)) return [next, ...list]
  return list
    .filter((item) => item.id === target || item.id !== next.id)
    .map((item) => (item.id === target ? next : item))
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
  // Only keep issues in this milestone; null keeps issues in no milestone,
  // undefined keeps every issue
  milestoneId?: string | null
}

export type IssueGroup<T> = {
  status: GhostIssueGroupKey
  label: string
  defaultStatus: IssueStatus
  issues: T[]
}

type GroupableIssue = Pick<
  IssueRecord,
  "identifier" | "title" | "description" | "status" | "labels" | "agentId" | "milestoneId"
>

function matchesFilter(issue: GroupableIssue, filter: IssueGroupFilter): boolean {
  if (filter.agentId && issue.agentId !== filter.agentId) return false
  if (filter.milestoneId !== undefined && issue.milestoneId !== filter.milestoneId) {
    return false
  }
  const query = filter.search?.trim().toLowerCase() ?? ""
  return (
    !query ||
    [issue.identifier, issue.title, issue.description ?? "", ...issue.labels].some(
      (field) => field.toLowerCase().includes(query)
    )
  )
}

// Filters issues and buckets them into the three Ghost groups:
// In progress, To do, and Done. Input order is preserved.
export function groupIssuesByStatus<T extends GroupableIssue>(
  issues: readonly T[],
  filter: IssueGroupFilter = {}
): IssueGroup<T>[] {
  const groups = GHOST_ISSUE_GROUPS.map((group) => ({
    status: group.key,
    label: group.label,
    defaultStatus: group.defaultStatus,
    issues: [] as T[],
  }))
  const byKey = new Map(groups.map((group) => [group.status, group]))

  for (const issue of issues) {
    if (!matchesFilter(issue, filter)) continue
    byKey.get(ghostGroupForStatus(issue.status))?.issues.push(issue)
  }
  return groups
}

export const NO_MILESTONE_KEY = "none"

export type IssueSection<T> = { key: string; label: string; issues: T[] }

// Filters issues and buckets them by milestone, in milestone order, with a
// trailing "No milestone" section. Issues whose milestone is unknown land there too.
export function groupIssuesByMilestone<T extends GroupableIssue>(
  issues: readonly T[],
  milestones: readonly MilestoneOption[],
  filter: IssueGroupFilter = {}
): IssueSection<T>[] {
  const sections: IssueSection<T>[] = [
    ...milestones.map((milestone) => ({
      key: milestone.id,
      label: milestone.name,
      issues: [] as T[],
    })),
    { key: NO_MILESTONE_KEY, label: "No milestone", issues: [] as T[] },
  ]
  const byKey = new Map(sections.map((section) => [section.key, section]))
  const none = sections[sections.length - 1]
  for (const issue of issues) {
    if (!matchesFilter(issue, filter)) continue
    ;(byKey.get(issue.milestoneId ?? NO_MILESTONE_KEY) ?? none).issues.push(issue)
  }
  return sections
}

// An issue is blocked while any of its blockers isn't done
export function isIssueBlocked(
  issue: Pick<IssueRecord, "blockedBy">,
  byId: ReadonlyMap<string, Pick<IssueRecord, "status">>
): boolean {
  return issue.blockedBy.some((id) => {
    const blocker = byId.get(id)
    return blocker !== undefined && blocker.status !== "done"
  })
}

function BlockedMark() {
  return (
    <Badge
      variant="destructive"
      role="img"
      aria-label="Blocked"
      title="Blocked by an unfinished issue"
      className="h-[20px] rounded-md px-1.5 py-0 text-[11px] font-normal"
    >
      Blocked
    </Badge>
  )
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
export type IssueGrouping = "status" | "milestone"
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
        className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground"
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
        <circle cx="9" cy="9" r="6.5" stroke="var(--border)" />
        <path
          d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5"
          stroke="var(--foreground)"
          strokeLinecap="round"
        />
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
      <circle cx="9" cy="9" r="6.5" stroke="var(--border)" />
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
        className="flex size-5 shrink-0 items-center justify-center rounded-md bg-secondary text-[11px] font-medium text-secondary-foreground tabular-nums"
      >
        {number}
      </span>
      <span className="max-w-32 truncate">{label}</span>
    </>
  )

  if (onOpen) {
    return (
      <Badge
        variant="ghost"
        render={
          <button
            type="button"
            title={`Open worker: ${label}`}
            onClick={(event) => {
              event.stopPropagation()
              onOpen(worker)
            }}
          />
        }
        className="h-auto gap-1.5 rounded-none border-0 bg-transparent px-0 py-0 text-[12px] font-normal text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground focus-visible:border-transparent focus-visible:ring-0 dark:hover:bg-transparent"
      >
        {inner}
      </Badge>
    )
  }

  return (
    <Badge
      variant="ghost"
      className="h-auto gap-1.5 rounded-none border-0 bg-transparent px-0 py-0 text-[12px] font-normal text-muted-foreground hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent"
    >
      {inner}
    </Badge>
  )
}

// GET /api/issues is unscoped (bot filtering happens client-side), so every
// IssueView shares the "all" entry
export function issuesCacheKey(scope: IssueScope = "all"): string {
  return `issues:${scope}`
}
export const ISSUE_WORKERS_CACHE_KEY = "workers:all"

export const MILESTONES_CACHE_KEY = "milestones:all"

const NO_ISSUES: IssueRecord[] = []
const NO_WORKERS: WorkerSummary[] = []
const NO_MILESTONES: MilestoneOption[] = []

async function fetchIssues(): Promise<IssueRecord[]> {
  const res = await fetch("/api/issues", { cache: "no-store" })
  const data = await readIssueResponse<{ issues: IssueRecord[] }>(res)
  return data.issues
}

async function fetchMilestones(): Promise<MilestoneOption[]> {
  const res = await fetch("/api/milestones", { cache: "no-store" })
  const data = await readIssueResponse<{ milestones: MilestoneOption[] }>(res)
  return data.milestones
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
  const milestonesQuery = useCachedFetch(MILESTONES_CACHE_KEY, fetchMilestones)
  const milestones = milestonesQuery.data ?? NO_MILESTONES
  const { refresh: refreshMilestones } = milestonesQuery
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
        if (event.type !== "issues-changed") return
        void refreshIssues()
        void refreshMilestones()
      }),
    [listen, refreshIssues, refreshMilestones]
  )
  const [layout, setLayout] = React.useState<IssueLayout>("list")
  const [grouping, setGrouping] = React.useState<IssueGrouping>("status")
  // "" shows every milestone, NO_MILESTONE_KEY issues in none, else one milestone's id
  const [milestoneFilter, setMilestoneFilter] = React.useState("")
  // What the select shows: an unknown (deleted) id falls back to its first option
  const milestoneFilterLabel =
    milestoneFilter === NO_MILESTONE_KEY
      ? "No milestone"
      : (milestones.find((milestone) => milestone.id === milestoneFilter)?.name ??
        "All milestones")
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [search, setSearch] = React.useState("")
  const [spawningId, setSpawningId] = React.useState<string | null>(null)
  const [updatingId, setUpdatingId] = React.useState<string | null>(null)
  const [dialog, setDialog] = React.useState<{
    issue: IssueRecord | null
    status?: IssueStatus
    draft?: IssueDraft
  } | null>(null)
  // A row still waiting on the server has no record to edit yet
  const openIssue = (issue: IssueRecord) => {
    if (!isOptimisticIssue(issue)) setDialog({ issue })
  }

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

  const groups = React.useMemo((): IssueSection<IssueRecord>[] => {
    const filter: IssueGroupFilter = {
      agentId: filterAgentId,
      search,
      milestoneId:
        milestoneFilter === ""
          ? undefined
          : milestoneFilter === NO_MILESTONE_KEY
            ? null
            : milestoneFilter,
    }
    if (grouping === "milestone")
      return groupIssuesByMilestone(issues, milestones, filter)
    return groupIssuesByStatus(issues, filter).map((group) => ({
      key: group.status,
      label: group.label,
      issues: group.issues,
    }))
  }, [issues, milestones, filterAgentId, search, milestoneFilter, grouping])
  const issuesById = React.useMemo(
    () => new Map(issues.map((issue) => [issue.id, issue])),
    [issues]
  )
  const openCount = React.useMemo(
    () =>
      countOpenIssues(
        filterAgentId ? issues.filter((issue) => issue.agentId === filterAgentId) : issues
      ),
    [issues, filterAgentId]
  )

  // Optimistic writes go straight to the shared cache entry
  // `replacing` is the temporary row a saved new issue takes over
  const upsert = (issue: IssueRecord, replacing: string = issue.id) =>
    setIssues((current = NO_ISSUES) => replaceIssue(current, replacing, issue))

  const handleCycleStatus = async (
    event: React.MouseEvent,
    issue: IssueRecord,
    groupKey: GhostIssueGroupKey
  ) => {
    event.stopPropagation()
    if (updatingId || isOptimisticIssue(issue)) return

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
    <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex shrink-0 items-baseline gap-3">
        <h1 className="m-0 flex shrink-0 items-baseline gap-2 text-[20px] font-medium tracking-[-0.01em] whitespace-nowrap text-foreground">
          Issues
          <Badge
            variant="ghost"
            className="h-auto rounded-none border-0 bg-transparent px-0 py-0 text-[13px] font-normal tracking-normal whitespace-nowrap text-muted-foreground tabular-nums hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent"
          >
            {openCount} open
          </Badge>
        </h1>
        {activeAgentId && (
          <button
            type="button"
            aria-pressed={scope === "all"}
            onClick={() => setScope((current) => (current === "bot" ? "all" : "bot"))}
            className="shrink-0 cursor-pointer text-[12px] whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground"
          >
            {scope === "bot" ? "This bot" : "All bots"}
          </button>
        )}
      </div>
      <div className="ml-auto flex min-w-0 items-center gap-2">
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
            className="h-8 w-40 min-w-0 shrink rounded-lg border border-input bg-card px-2.5 text-[12px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        ) : (
          <button
            type="button"
            aria-label="Filter issues"
            onClick={() => setSearchOpen(true)}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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
        {/* Chromium won't ellipsize a native <select>, so a transparent select
            sits over a visible label that truncates with "…" */}
        <div
          data-testid="milestone-filter"
          className="relative flex h-8 max-w-44 min-w-28 shrink items-center gap-1 rounded-lg border border-input bg-card pr-2 pl-2.5 text-[12px] text-foreground has-[select:focus-visible]:ring-2 has-[select:focus-visible]:ring-ring/50"
        >
          <span
            aria-hidden="true"
            data-testid="milestone-filter-label"
            className="min-w-0 flex-1 truncate"
          >
            {milestoneFilterLabel}
          </span>
          <svg
            aria-hidden="true"
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 text-muted-foreground"
          >
            <path d="M2.5 4 5 6.5 7.5 4" />
          </svg>
          <select
            aria-label="Milestone filter"
            value={milestoneFilter}
            onChange={(e) => setMilestoneFilter(e.target.value)}
            className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0"
          >
            <option value="">All milestones</option>
            <option value={NO_MILESTONE_KEY}>No milestone</option>
            {milestones.map((milestone) => (
              <option key={milestone.id} value={milestone.id}>
                {milestone.name}
              </option>
            ))}
          </select>
        </div>
        <div
          className="inline-flex shrink-0 gap-0.5 rounded-full bg-muted p-0.5 whitespace-nowrap"
          role="group"
          aria-label="Group"
        >
          <button
            type="button"
            aria-current={grouping === "status" ? "true" : undefined}
            onClick={() => setGrouping("status")}
            className="h-7 cursor-pointer rounded-full px-3 text-[12px] text-muted-foreground transition-colors hover:text-foreground aria-[current]:bg-background aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:shadow-xs"
          >
            Status
          </button>
          <button
            type="button"
            aria-current={grouping === "milestone" ? "true" : undefined}
            onClick={() => setGrouping("milestone")}
            className="h-7 cursor-pointer rounded-full px-3 text-[12px] text-muted-foreground transition-colors hover:text-foreground aria-[current]:bg-background aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:shadow-xs"
          >
            Milestone
          </button>
        </div>
        <div
          className="inline-flex shrink-0 gap-0.5 rounded-full bg-muted p-0.5 whitespace-nowrap"
          role="group"
          aria-label="Layout"
        >
          <button
            type="button"
            aria-current={layout === "list" ? "true" : undefined}
            onClick={() => setLayout("list")}
            className="h-7 cursor-pointer rounded-full px-3 text-[12px] text-muted-foreground transition-colors hover:text-foreground aria-[current]:bg-background aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:shadow-xs"
          >
            List
          </button>
          <button
            type="button"
            aria-current={layout === "board" ? "true" : undefined}
            onClick={() => setLayout("board")}
            className="h-7 cursor-pointer rounded-full px-3 text-[12px] text-muted-foreground transition-colors hover:text-foreground aria-[current]:bg-background aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:shadow-xs"
          >
            Board
          </button>
        </div>
        <button
          type="button"
          data-testid="issue-new"
          onClick={() => setDialog({ issue: null })}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-secondary pr-3 pl-2 text-[12px] whitespace-nowrap text-secondary-foreground transition-colors hover:bg-secondary/80"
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

  const renderListRow = (issue: IssueRecord) => {
    const groupKey = ghostGroupForStatus(issue.status)
    const blocked = isIssueBlocked(issue, issuesById)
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
          data-testid="issue-row"
          data-optimistic={isOptimisticIssue(issue) || undefined}
          aria-label={`${issue.identifier}, ${issue.title}, ${groupKey.replace("_", " ")}`}
          onClick={() => openIssue(issue)}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault()
              openIssue(issue)
            }
          }}
          className="group/row flex h-[44px] w-full cursor-pointer items-center gap-3 rounded-lg px-[10px] text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <button
            type="button"
            aria-label={`Change status for ${issue.identifier}`}
            disabled={updatingId === issue.id}
            onClick={(event) => void handleCycleStatus(event, issue, groupKey)}
            className="flex shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <IssueStatusMark state={groupKey} />
          </button>
          <span className="w-[44px] shrink-0 text-[12px] text-muted-foreground tabular-nums">
            {issue.identifier}
          </span>
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[14px]",
              isDone ? "text-muted-foreground line-through" : "text-foreground"
            )}
          >
            {issue.title}
          </span>
          {blocked && <BlockedMark />}
          {boundWorker && (
            <WorkerBadge worker={boundWorker} number={workerNum} onOpen={onOpenWorker} />
          )}
          {canSpawn && (
            <button
              type="button"
              disabled={isSpawning}
              onClick={(event) => void handleSpawnWorker(event, issue)}
              className="hidden h-[28px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-secondary px-[10px] text-[12px] text-secondary-foreground transition-colors group-focus-within/row:inline-flex group-hover/row:inline-flex hover:bg-accent"
            >
              {isSpawning && <Spinner className="size-3" />}
              Spawn worker
            </button>
          )}
          <span
            className={cn(
              "w-[64px] shrink-0 text-right text-[12px] text-muted-foreground tabular-nums",
              canSpawn && "group-focus-within/row:hidden group-hover/row:hidden"
            )}
          >
            {timeLabel}
          </span>
        </div>
      </li>
    )
  }

  const renderBoardCard = (issue: IssueRecord) => {
    const groupKey = ghostGroupForStatus(issue.status)
    const blocked = isIssueBlocked(issue, issuesById)
    const boundWorker = workersByIssue.get(issue.id)
    const workerNum = boundWorker ? (workerNumbers.get(boundWorker.id) ?? 1) : 1
    const isDone = groupKey === "done"
    const canSpawn = groupKey === "todo" && !boundWorker
    const isSpawning = spawningId === issue.id
    const timeLabel = formatIssueTime(issue.updatedAt || issue.createdAt)

    return (
      <li key={issue.id}>
        <Card
          render={<div role="button" tabIndex={0} />}
          data-optimistic={isOptimisticIssue(issue) || undefined}
          aria-label={`${issue.identifier}, ${issue.title}, ${groupKey.replace("_", " ")}`}
          onClick={() => openIssue(issue)}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault()
              openIssue(issue)
            }
          }}
          className="group/issue-card w-full cursor-pointer gap-[10px] rounded-xl border border-border bg-card p-[12px] text-left text-[13px] text-inherit ring-0 transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="flex items-center gap-2">
            <button
              type="button"
              aria-label={`Change status for ${issue.identifier}`}
              disabled={updatingId === issue.id}
              onClick={(event) => void handleCycleStatus(event, issue, groupKey)}
              className="flex shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <IssueStatusMark state={groupKey} />
            </button>
            <span className="flex-1 text-[12px] text-muted-foreground tabular-nums">
              {issue.identifier}
            </span>
            {blocked && <BlockedMark />}
            <span className="text-[12px] text-muted-foreground tabular-nums">
              {timeLabel}
            </span>
          </span>
          <span
            className={cn(
              "text-[14px] leading-[1.35]",
              isDone ? "text-muted-foreground line-through" : "text-foreground"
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
              className="hidden h-[28px] cursor-pointer items-center gap-1.5 self-start rounded-lg bg-secondary px-[10px] text-[12px] text-secondary-foreground transition-colors group-focus-within/issue-card:inline-flex group-hover/issue-card:inline-flex hover:bg-accent"
            >
              {isSpawning && <Spinner className="size-3" />}
              Spawn worker
            </button>
          ) : null}
        </Card>
      </li>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      {error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-[13px] text-muted-foreground">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg bg-secondary px-3 text-[12px] text-secondary-foreground hover:bg-secondary/80"
            onClick={load}
          >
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
              <section key={group.key} aria-label={group.label} className="flex flex-col">
                <h2 className="m-0 flex min-h-[32px] items-center gap-2 text-[12px] font-normal text-muted-foreground">
                  {group.label}
                  <span className="tabular-nums">{group.issues.length}</span>
                </h2>
                {group.issues.length === 0 ? (
                  <p className="py-2 text-[12px] text-muted-foreground">No issues.</p>
                ) : (
                  <ul className="m-0 -mx-[10px] flex list-none flex-col gap-[2px] p-0">
                    {group.issues.map(renderListRow)}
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
              <Card
                key={group.key}
                render={<section />}
                aria-label={group.label}
                className="min-w-0 flex-1 gap-0 rounded-2xl border border-border bg-muted/40 px-2 py-0 pt-1 pb-2 text-[13px] text-inherit ring-0"
              >
                <h2 className="m-0 flex min-h-[36px] items-center gap-2 px-[6px] text-[12px] font-normal text-muted-foreground">
                  {group.label}
                  <span className="tabular-nums">{group.issues.length}</span>
                </h2>
                {group.issues.length === 0 ? (
                  <p className="px-[6px] py-2 text-[12px] text-muted-foreground">
                    No issues.
                  </p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-[8px] p-0">
                    {group.issues.map(renderBoardCard)}
                  </ul>
                )}
              </Card>
            ))}
          </div>
        </div>
      )}

      <IssueDialog
        open={!!dialog}
        onOpenChange={(open) => !open && setDialog(null)}
        issue={dialog?.issue}
        draft={dialog?.draft}
        defaultStatus={dialog?.status}
        defaultAgentId={activeAgentId}
        agents={agents}
        milestones={milestones}
        issues={issues}
        onSaved={upsert}
        onSaveFailed={(draft, issue) => setDialog({ issue, draft })}
        onDeleted={(id) =>
          setIssues((current = NO_ISSUES) => current.filter((item) => item.id !== id))
        }
      />
    </div>
  )
})

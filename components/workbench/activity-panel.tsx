"use client"

import * as React from "react"
import {
  AlertCircleIcon,
  CircleDashedIcon,
  CheckIcon,
  PlayIcon,
  XIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { setCached, useCachedFetch } from "@/lib/client-cache"
import { useWorkspace } from "@/components/workspace/context"
import { useNotifications } from "@/components/workspace/notifier"
import { cn } from "@/lib/utils"

/* ───────────────────────────── types ────────────────────────────── */

export type HarnessId = "claude" | "agy"
export type WorkerStatus = "working" | "finished" | "failed"
export type WorkerSource = "ghost" | "orchestrator"

// JSON-serialized Worker from GET /api/workers (client-safe, no db imports)
export type WorkerView = {
  id: string
  agentId: string
  threadId: string
  issueId: string | null
  title: string
  role: string
  harness: HarnessId
  status: WorkerStatus
  // "orchestrator" workers run outside Ghost; Ghost only shows them
  source: WorkerSource
  // An orchestrator worker that has sent nothing for 10 minutes
  lost: boolean
  cwd: string | null
  externalSessionId: string | null
  summary: string | null
  startedAt: string
  finishedAt: string | null
  updatedAt: string
  issueIdentifier: string | null
  issueTitle: string | null
  issueStatus: string | null
}

export type DetectedSessionView = {
  id: string
  harness: HarnessId
  status: "active" | "recent"
  pid: number | null
  cwd: string | null
  projectName: string | null
  title: string
  updatedAt: string
}

export type LiveSessionKind = "workflow" | "subagent"

export type LiveSessionView = {
  id: string
  kind: LiveSessionKind
  parentSessionId: string
  conversationId: string
  taskId: string | null
  role: string
  model: string | null
  title: string
  phase: string | null
  status: WorkerStatus
  startedAt: string
  updatedAt: string
}

export type AgentActivityPayload = {
  workers: WorkerView[]
  liveSessions: LiveSessionView[]
}

type WorkersApiPayload = {
  workers?: WorkerView[]
  detectedSessions?: DetectedSessionView[]
  liveSessions?: LiveSessionView[]
}

/* ─────────────────────────── pure helpers ───────────────────────── */

// Splits workers into { working, finished } while preserving newest-first input order.
// Lost workers go with the finished ones.
export function partitionWorkers<
  T extends Pick<WorkerView, "status"> & Partial<Pick<WorkerView, "lost">>,
>(workers: readonly T[]): { working: T[]; finished: T[] } {
  const working: T[] = []
  const finished: T[] = []
  for (const worker of workers) {
    if (workerDisplayState(worker) === "working") working.push(worker)
    else finished.push(worker)
  }
  return { working, finished }
}

export type WorkerDisplayState = "working" | "finished" | "failed" | "lost"

// The one state every surface shows (header, panel row, page text).
// Lost wins over status, matching partitionWorkers.
export function workerDisplayState(
  worker: Pick<WorkerView, "status"> & Partial<Pick<WorkerView, "lost">>
): WorkerDisplayState {
  if (worker.lost) return "lost"
  return worker.status
}

// Replaces a worker by id (keeping order) or prepends it; always a new array
export function upsertWorkerView<T extends Pick<WorkerView, "id">>(
  workers: readonly T[],
  worker: T
): T[] {
  return workers.some((w) => w.id === worker.id)
    ? workers.map((w) => (w.id === worker.id ? worker : w))
    : [worker, ...workers]
}

// Formats a harness id or model spec into a crisp human-readable badge label
export function formatHarnessBadge(harness: string | null | undefined): string {
  const raw = harness?.trim() ?? ""
  if (!raw) return "Claude Code"

  const lower = raw.toLowerCase()
  const normalized = lower.startsWith("harness:") ? lower.slice("harness:".length) : lower
  const head = normalized.split("/")[0]?.trim() ?? ""

  if (head === "claude" || head === "claude code" || head === "claudecode") {
    return "Claude Code"
  }
  if (head === "agy" || head === "antigravity" || head === "antigravity cli") {
    return "Antigravity"
  }
  return raw
}

// Indexes workers by bound issueId, preferring a "working" worker over finished/failed,
// and otherwise keeping the first (newest) worker in the list.
export function indexWorkersByIssue<T extends Pick<WorkerView, "issueId" | "status">>(
  workers: readonly T[]
): Map<string, T> {
  const byIssue = new Map<string, T>()
  for (const worker of workers) {
    if (!worker.issueId) continue
    const existing = byIssue.get(worker.issueId)
    if (!existing || (existing.status !== "working" && worker.status === "working")) {
      byIssue.set(worker.issueId, worker)
    }
  }
  return byIssue
}

export function findWorkerForIssue<T extends Pick<WorkerView, "issueId" | "status">>(
  workers: readonly T[],
  issueId: string
): T | null {
  return indexWorkersByIssue(workers).get(issueId) ?? null
}

// Canonical deep-link route to open a worker's dialogue inside its owning agent's page
export function workerSessionHref(worker: Pick<WorkerView, "id" | "agentId">): string {
  return `/a/${encodeURIComponent(worker.agentId)}?worker=${encodeURIComponent(worker.id)}`
}

// Canonical deep-link route to inspect a live agy workflow or subagent session
export function liveSessionHref(
  agentId: string,
  session: Pick<LiveSessionView, "conversationId" | "taskId" | "parentSessionId">
): string {
  const params = new URLSearchParams({ session: session.conversationId })
  if (session.taskId) params.set("task", session.taskId)
  if (session.parentSessionId && session.parentSessionId !== session.conversationId) {
    params.set("parent", session.parentSessionId)
  }
  return `/a/${encodeURIComponent(agentId)}?${params.toString()}`
}

export function isWorkerOwnedByAgent(
  worker: Pick<WorkerView, "agentId">,
  agentId: string | null | undefined
): boolean {
  return Boolean(agentId) && worker.agentId === agentId
}

export function formatLiveElapsed(startedAt: string, nowMs: number = Date.now()): string {
  const start = Date.parse(startedAt)
  if (Number.isNaN(start)) return ""
  const seconds = Math.max(0, Math.floor((nowMs - start) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
}

export function isLiveSessionActive(
  session: Pick<LiveSessionView, "conversationId" | "taskId">,
  activeSessionId: string | null | undefined,
  activeTaskId: string | null | undefined
): boolean {
  if (!activeSessionId || session.conversationId !== activeSessionId) return false
  if (activeTaskId || session.taskId) {
    return (activeTaskId ?? null) === (session.taskId ?? null)
  }
  return true
}

/* ──────────────────────── Ghost panel helpers ───────────────────── */

export const ACTIVITY_SECTIONS = ["Working", "Finished"] as const
export const SPAWN_WORKER_EVENT = "ghost:spawn-worker"
// "Now", "5m", "2h", "Yesterday", "3d", then a short date
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime()
  const diff = now.getTime() - then
  if (Number.isNaN(diff)) return ""
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return "Now"
  if (minutes < 60) return `${minutes}m`
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (then >= today) return `${Math.floor(minutes / 60)}h`
  if (then >= today - 86_400_000) return "Yesterday"
  const days = Math.ceil((today - then) / 86_400_000)
  if (days < 7) return `${days}d`
  return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

/* ───────────────────────── thread swipe helpers ─────────────────── */

const POLL_INTERVAL_MS = 4000
const LIVE_POLL_INTERVAL_MS = 2000
const LIVE_TICK_INTERVAL_MS = 5000
const SECTION_HEAD =
  "flex h-9 min-w-0 items-center justify-between gap-2 px-2.5 text-[12px] text-muted-foreground"
const ROW =
  "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-accent/60 active:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
const EMPTY = "min-w-0 px-2.5 py-1.5 break-words text-[12px] text-muted-foreground"
async function readApiError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === "string" && body.error) return body.error
  } catch {
    // fall back to status code
  }
  return `Request failed (${response.status})`
}

/* ─────────────────────────── subcomponents ──────────────────────── */

function WorkerRow({
  worker,
  active,
  onSelect,
}: {
  worker: WorkerView
  active: boolean
  onSelect: (worker: WorkerView) => void
}) {
  const state = workerDisplayState(worker)
  return (
    <button
      type="button"
      data-testid="activity-worker-row"
      data-worker-id={worker.id}
      onClick={() => onSelect(worker)}
      aria-current={active ? "true" : undefined}
      className={cn(ROW, active && "bg-accent")}
    >
      {state === "lost" ? (
        <CircleDashedIcon
          aria-label="Lost"
          className="size-[18px] shrink-0 text-muted-foreground"
        />
      ) : state === "working" ? (
        <svg
          aria-label="Working"
          viewBox="0 0 18 18"
          className="size-[18px] shrink-0 animate-spin motion-reduce:animate-none"
          fill="none"
        >
          <circle cx="9" cy="9" r="6.5" stroke="var(--border)" strokeWidth={2} />
          <path
            d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5"
            stroke="var(--foreground)"
            strokeWidth={2}
            strokeLinecap="round"
          />
        </svg>
      ) : state === "failed" ? (
        <AlertCircleIcon
          aria-label="Failed"
          className="size-[18px] shrink-0 text-destructive"
        />
      ) : (
        <span
          aria-label="Finished"
          className="grid size-[18px] shrink-0 place-items-center rounded-full bg-secondary"
        >
          <CheckIcon className="size-3 text-muted-foreground" strokeWidth={2.6} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium text-foreground">
          {worker.title}
        </span>
        <span className="truncate text-[12px] text-muted-foreground">
          {worker.source === "orchestrator" ? "Orchestrator · " : ""}
          <Badge
            variant="ghost"
            className="inline h-auto rounded-none border-0 bg-transparent px-0 py-0 text-[12px] font-normal text-inherit hover:bg-transparent hover:text-inherit dark:hover:bg-transparent"
          >
            {formatHarnessBadge(worker.harness)}
          </Badge>
          {worker.issueIdentifier ? ` · ${worker.issueIdentifier}` : ""}
          {state === "lost" ? " · Lost" : ""}
        </span>
      </span>
      <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
        {formatRelativeTime(worker.updatedAt)}
      </span>
    </button>
  )
}

function LiveSessionRow({
  session,
  active,
  nowMs,
  onSelect,
}: {
  session: LiveSessionView
  active: boolean
  nowMs: number
  onSelect: (session: LiveSessionView) => void
}) {
  const kindLabel = session.kind === "workflow" ? "Workflow" : "Subagent"
  const subtitleParts = [
    kindLabel,
    session.model,
    session.phase && session.phase !== session.title ? session.phase : null,
  ].filter(Boolean)
  return (
    <button
      type="button"
      data-testid="activity-live-session-row"
      data-session-id={session.id}
      data-conversation-id={session.conversationId}
      onClick={() => onSelect(session)}
      aria-current={active ? "true" : undefined}
      className={cn(ROW, active && "bg-accent")}
    >
      <svg
        aria-label="Working"
        viewBox="0 0 18 18"
        className="size-[18px] shrink-0 animate-spin motion-reduce:animate-none"
        fill="none"
      >
        <circle cx="9" cy="9" r="6.5" stroke="var(--border)" strokeWidth={2} />
        <path
          d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5"
          stroke="var(--foreground)"
          strokeWidth={2}
          strokeLinecap="round"
        />
      </svg>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium text-foreground">
          {session.title || session.role}
        </span>
        <span className="truncate text-[12px] text-muted-foreground">
          <Badge
            variant="ghost"
            className="inline h-auto rounded-none border-0 bg-transparent px-0 py-0 text-[12px] font-normal text-inherit hover:bg-transparent hover:text-inherit dark:hover:bg-transparent"
          >
            {subtitleParts[0]}
          </Badge>
          {subtitleParts.length > 1 ? ` · ${subtitleParts.slice(1).join(" · ")}` : ""}
        </span>
      </span>
      <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
        {formatLiveElapsed(session.startedAt, nowMs)}
      </span>
    </button>
  )
}

export function workersCacheKey(agentId: string): string {
  return `workers:${agentId}`
}

export function liveSessionsCacheKey(agentId: string): string {
  return `live-sessions:${agentId}`
}

const NO_WORKERS: WorkerView[] = []
const NO_LIVE_SESSIONS: LiveSessionView[] = []

export async function fetchAgentActivity(agentId: string): Promise<AgentActivityPayload> {
  const res = await fetch(`/api/workers?agentId=${encodeURIComponent(agentId)}`, {
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`Couldn't load workers (${res.status})`)
  const data = (await res.json()) as WorkersApiPayload
  return {
    workers: Array.isArray(data.workers) ? data.workers : [],
    liveSessions: Array.isArray(data.liveSessions) ? data.liveSessions : [],
  }
}

export async function fetchAgentWorkers(agentId: string): Promise<WorkerView[]> {
  const activity = await fetchAgentActivity(agentId)
  setCached(liveSessionsCacheKey(agentId), activity.liveSessions)
  return activity.workers
}

// Memoized + cache-backed: switching bots shows that bot's cached workers
// immediately while a background revalidation runs
export const ActivityPanel = React.memo(function ActivityPanel({
  agentId,
  activeWorkerId = null,
  activeSessionId = null,
  activeTaskId = null,
  onSelectWorker,
  onSelectLiveSession,
  refreshKey = 0,
}: {
  agentId: string | null
  activeWorkerId?: string | null
  activeSessionId?: string | null
  activeTaskId?: string | null
  // Kept for existing callers; the bot's one chat has no thread list
  activeThreadId?: string | null
  onSelectWorker: (worker: WorkerView) => void
  onSelectLiveSession?: (session: LiveSessionView) => void
  // Kept for existing callers; the Ghost header switch opens Issues
  onOpenIssues?: () => void
  onEditBot?: () => void
  refreshKey?: number
}) {
  const { nav, status } = useWorkspace()
  const { listen } = useNotifications()
  const agent = agentId ? (nav.agents.find((a) => a.id === agentId) ?? null) : null

  const workersQuery = useCachedFetch(
    agentId ? workersCacheKey(agentId) : null,
    () => fetchAgentWorkers(agentId!),
    { staleTimeMs: LIVE_POLL_INTERVAL_MS }
  )
  const liveSessionsQuery = useCachedFetch<LiveSessionView[]>(
    agentId ? liveSessionsCacheKey(agentId) : null,
    async () => (await fetchAgentActivity(agentId!)).liveSessions,
    { enabled: false }
  )
  const workers = workersQuery.data ?? NO_WORKERS
  const liveSessions = liveSessionsQuery.data ?? NO_LIVE_SESSIONS
  const loading = workersQuery.data === undefined && !workersQuery.error
  const { refresh: refreshWorkers, mutate: setWorkers } = workersQuery

  // Inline spawn form, also opened from the composer's Create → Spawn worker
  const [spawnOpen, setSpawnOpen] = React.useState(false)
  const [spawnTitle, setSpawnTitle] = React.useState("")
  const [spawnHarness, setSpawnHarness] = React.useState<HarnessId>(() =>
    status.harnesses?.claude ? "claude" : status.harnesses?.agy ? "agy" : "claude"
  )
  const [spawning, setSpawning] = React.useState(false)

  React.useEffect(() => {
    const open = () => setSpawnOpen(true)
    window.addEventListener(SPAWN_WORKER_EVENT, open)
    return () => window.removeEventListener(SPAWN_WORKER_EVENT, open)
  }, [])

  // Explicit refresh requests (turn finished, worker marked done)
  const lastRefreshKey = React.useRef(refreshKey)
  React.useEffect(() => {
    if (refreshKey === lastRefreshKey.current) return
    lastRefreshKey.current = refreshKey
    void refreshWorkers()
  }, [refreshKey, refreshWorkers])

  // Live tick for elapsed time on active agy sessions
  const [nowMs, setNowMs] = React.useState(() => Date.now())
  const hasLiveSessions = liveSessions.length > 0
  React.useEffect(() => {
    if (!hasLiveSessions) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setNowMs(Date.now())
    }, LIVE_TICK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [hasLiveSessions])

  // Background polling (faster while live sessions or the bot's turn are active),
  // only while the tab is visible, plus instant SSE refresh
  const pollMs = hasLiveSessions || agent?.busy ? LIVE_POLL_INTERVAL_MS : POLL_INTERVAL_MS
  React.useEffect(() => {
    if (!agentId) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshWorkers()
    }, pollMs)
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshWorkers()
    }
    const stopListening = listen((event) => {
      if (
        (event.type === "session-activity" && event.agentId === agentId) ||
        event.type === "worker-updated"
      ) {
        void refreshWorkers()
      }
    })
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
      stopListening()
    }
  }, [agentId, pollMs, refreshWorkers, listen])

  const { working, finished } = React.useMemo(() => partitionWorkers(workers), [workers])
  const handleSpawn = async (event: React.FormEvent) => {
    event.preventDefault()
    const title = spawnTitle.trim()
    if (!agentId || !title || spawning) return

    setSpawning(true)
    try {
      const res = await fetch("/api/workers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId,
          title,
          harness: spawnHarness,
          start: true,
          prompt: title,
        }),
      })
      if (!res.ok) throw new Error(await readApiError(res))
      const data = (await res.json()) as { worker: WorkerView }
      setSpawnTitle("")
      setSpawnOpen(false)
      setWorkers((current = NO_WORKERS) => [data.worker, ...current])
      void refreshWorkers()
      onSelectWorker(data.worker)
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't spawn worker",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setSpawning(false)
    }
  }

  if (!agentId || !agent) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center text-[12px] text-muted-foreground">
        Select a bot to see its workers.
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-4 overflow-x-hidden overflow-y-auto px-2 py-3">
      <section aria-label="Working">
        <div className={SECTION_HEAD}>
          <span className="min-w-0 truncate">Working</span>
          {/* No "+" here: workers spawn from the composer's Create menu; only
              offer closing the spawn form once it is open */}
          {spawnOpen && (
            <button
              type="button"
              aria-label="Close spawn worker"
              title="Close"
              onClick={() => setSpawnOpen(false)}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
        </div>
        {spawnOpen && (
          <Card
            render={<form onSubmit={handleSpawn} />}
            className="mx-1 mb-2 gap-2 rounded-xl border border-border bg-card p-2.5 text-[13px] text-inherit ring-0"
          >
            <Input
              autoFocus
              value={spawnTitle}
              onChange={(event) => setSpawnTitle(event.target.value)}
              placeholder="Task title (e.g. Fix auth redirect)"
              maxLength={200}
              className="h-8 rounded-lg text-[12.5px]"
            />
            <div className="flex items-center justify-between gap-2">
              <ToggleGroup
                multiple={false}
                spacing={0}
                aria-label="Worker harness"
                value={[spawnHarness]}
                onValueChange={(next) => {
                  const picked = next[0]
                  if (picked === "claude" || picked === "agy") {
                    setSpawnHarness(picked)
                  }
                }}
                className="inline-flex gap-0.5 rounded-full bg-muted p-0.5"
              >
                {(["claude", "agy"] as const).map((harness) => (
                  <ToggleGroupItem
                    key={harness}
                    value={harness}
                    className="h-7 rounded-full px-3 text-[12px] text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-xs"
                  >
                    {formatHarnessBadge(harness)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <button
                type="submit"
                disabled={spawning || !spawnTitle.trim()}
                className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
              >
                {spawning ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <PlayIcon className="size-3.5" />
                )}
                Start
              </button>
            </div>
          </Card>
        )}
        {loading && workers.length === 0 && liveSessions.length === 0 ? (
          <div className="flex justify-center py-2">
            <Spinner className="size-4 text-muted-foreground" />
          </div>
        ) : working.length === 0 && liveSessions.length === 0 ? (
          <p className={EMPTY}>No active workers.</p>
        ) : (
          <>
            {working.map((worker) => (
              <WorkerRow
                key={worker.id}
                worker={worker}
                active={activeWorkerId === worker.id}
                onSelect={onSelectWorker}
              />
            ))}
            {liveSessions.map((session) => (
              <LiveSessionRow
                key={session.id}
                session={session}
                active={isLiveSessionActive(session, activeSessionId, activeTaskId)}
                nowMs={nowMs}
                onSelect={(selected) => onSelectLiveSession?.(selected)}
              />
            ))}
          </>
        )}
      </section>

      <section aria-label="Finished">
        <div className={SECTION_HEAD}>
          <span className="min-w-0 truncate">Finished</span>
        </div>
        {finished.length === 0 ? (
          <p className={EMPTY}>
            Completed workers land here so you can inspect or resume them.
          </p>
        ) : (
          finished.map((worker) => (
            <WorkerRow
              key={worker.id}
              worker={worker}
              active={activeWorkerId === worker.id}
              onSelect={onSelectWorker}
            />
          ))
        )}
      </section>
    </div>
  )
})

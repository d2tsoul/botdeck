"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import {
  AlertCircleIcon,
  ArchiveIcon,
  CircleDashedIcon,
  CheckIcon,
  ChevronRightIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"

import {
  archiveThread,
  createAgentThread,
  deleteThread,
  unarchiveThread,
} from "@/actions/threads"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useCachedFetch } from "@/lib/client-cache"
import { useWorkspace } from "@/components/workspace/context"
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

type WorkersApiPayload = {
  workers?: WorkerView[]
  detectedSessions?: DetectedSessionView[]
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
    if (worker.status === "working" && !worker.lost) working.push(worker)
    else finished.push(worker)
  }
  return { working, finished }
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

export function isWorkerOwnedByAgent(
  worker: Pick<WorkerView, "agentId">,
  agentId: string | null | undefined
): boolean {
  return Boolean(agentId) && worker.agentId === agentId
}

/* ──────────────────────── Ghost panel helpers ───────────────────── */

export const ACTIVITY_SECTIONS = ["Working", "Threads", "Finished"] as const
export const SPAWN_WORKER_EVENT = "ghost:spawn-worker"
export const THREADS_PREVIEW_COUNT = 5

export type ThreadRowView = {
  id: string
  title: string | null
  preview: string | null
  activeAt: string
  archivedAt?: string | null
}

export function threadHref(agentId: string, threadId: string): string {
  return `/a/${encodeURIComponent(agentId)}/${encodeURIComponent(threadId)}`
}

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

export type SwipeAction = "delete" | "archive"

// Past this a released swipe commits its action
export const SWIPE_COMMIT_PX = 96
// Width of a revealed Delete / Archive tray
export const SWIPE_TRAY_PX = 88
// A horizontal drag shorter than this stays a normal click
export const SWIPE_DRAG_SLOP_PX = 6

// Swiping right (+x) exposes the left-side Delete tray; swiping left (−x)
// exposes the right-side Archive tray
export function resolveSwipeAction(
  offsetX: number,
  threshold: number = SWIPE_COMMIT_PX
): SwipeAction | null {
  if (offsetX >= threshold) return "delete"
  if (offsetX <= -threshold) return "archive"
  return null
}

// Where a released, uncommitted swipe rests: a tray stays open past halfway
export function settleSwipeOffset(offsetX: number, tray: number = SWIPE_TRAY_PX): number {
  if (offsetX >= tray / 2) return tray
  if (offsetX <= -tray / 2) return -tray
  return 0
}

// Active (shown under Threads) vs archived, both keeping newest-first order
export function partitionThreads<T extends { archivedAt?: string | null }>(
  threads: readonly T[]
): { active: T[]; archived: T[] } {
  const active: T[] = []
  const archived: T[] = []
  for (const thread of threads) (thread.archivedAt ? archived : active).push(thread)
  return { active, archived }
}

// The thread to land on after removing `removedId`: the next one down, else the
// one above, else none
export function nextThreadId(
  threads: readonly { id: string }[],
  removedId: string
): string | null {
  const index = threads.findIndex((thread) => thread.id === removedId)
  if (index === -1) return threads[0]?.id ?? null
  return threads[index + 1]?.id ?? threads[index - 1]?.id ?? null
}

export function visibleRows<T>(rows: readonly T[], expanded: boolean, limit: number) {
  return { rows: expanded ? rows : rows.slice(0, limit), hasMore: rows.length > limit }
}

/* ─────────────────────────── constants ──────────────────────────── */

const POLL_INTERVAL_MS = 4000
const SECTION_HEAD =
  "flex h-9 items-center justify-between px-2.5 text-[12px] text-[var(--ink-muted)]"
const ROW =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface)] active:bg-[var(--fill-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
// Threads "+" (New chat): round 32px #222226
const ROUND_PLUS =
  "grid size-8 place-items-center rounded-full bg-[#222226] text-[var(--ink-muted)] transition-colors hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] active:bg-[var(--fill-active)] disabled:opacity-40"
const EMPTY = "px-2.5 py-1.5 text-[12px] text-[var(--ink-faint)]"
const SHOW_MORE =
  "mx-auto mt-1 block h-8 px-1 text-[12px] text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]"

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
  return (
    <button
      type="button"
      onClick={() => onSelect(worker)}
      aria-current={active ? "true" : undefined}
      className={cn(ROW, active && "bg-[#222226]")}
    >
      {worker.lost ? (
        <CircleDashedIcon
          aria-label="Lost"
          className="size-[18px] shrink-0 text-[var(--ink-faint)]"
        />
      ) : worker.status === "working" ? (
        <svg
          aria-label="Working"
          viewBox="0 0 18 18"
          className="size-[18px] shrink-0 animate-spin motion-reduce:animate-none"
          fill="none"
        >
          <circle cx="9" cy="9" r="6.5" stroke="var(--ring)" strokeWidth={2} />
          <path
            d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5"
            stroke="var(--ink)"
            strokeWidth={2}
            strokeLinecap="round"
          />
        </svg>
      ) : worker.status === "failed" ? (
        <AlertCircleIcon
          aria-label="Failed"
          className="size-[18px] shrink-0 text-[var(--down)]"
        />
      ) : (
        <span
          aria-label="Finished"
          className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[var(--fill-active)]"
        >
          <CheckIcon className="size-3 text-[var(--ink-faint)]" strokeWidth={2.6} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium text-[var(--ink)]">
          {worker.title}
        </span>
        <span className="truncate text-[12px] text-[var(--ink-muted)]">
          {worker.source === "orchestrator" ? "Orchestrator · " : ""}
          {formatHarnessBadge(worker.harness)}
          {worker.issueIdentifier ? ` · ${worker.issueIdentifier}` : ""}
          {worker.lost ? " · Lost" : ""}
        </span>
      </span>
      <span className="shrink-0 text-[12px] text-[var(--ink-faint)] tabular-nums">
        {formatRelativeTime(worker.updatedAt)}
      </span>
    </button>
  )
}

function ThreadRow({
  agentId,
  thread,
  active,
  onOpen,
  onPrefetch,
}: {
  agentId: string
  thread: ThreadRowView
  active: boolean
  onOpen: (href: string) => void
  onPrefetch?: (href: string) => void
}) {
  const href = threadHref(agentId, thread.id)
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={() => onOpen(href)}
      onMouseEnter={() => onPrefetch?.(href)}
      onFocus={() => onPrefetch?.(href)}
      className={cn(ROW, "flex-col items-stretch gap-0.5", active && "bg-[#222226]")}
    >
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)]">
          {thread.title?.trim() || "New chat"}
        </span>
        <span className="shrink-0 text-[12px] text-[var(--ink-faint)] tabular-nums">
          {formatRelativeTime(thread.activeAt)}
        </span>
      </span>
      {thread.preview && (
        <span className="truncate text-[12px] text-[var(--ink-muted)]">
          {thread.preview}
        </span>
      )}
    </button>
  )
}

const TRAY_BTN =
  "flex h-full flex-col items-center justify-center gap-1 text-[12px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ink)]"
// Trackpad swipes have no "release": settle once the wheel goes quiet
const WHEEL_SETTLE_MS = 140
const SWIPE_MAX_PX = SWIPE_COMMIT_PX + 32

// A thread row that slides sideways over two trays: drag or two-finger swipe
// right to reveal Delete (left side), left to reveal Archive (right side)
function SwipeableThreadRow({
  children,
  onAction,
}: {
  children: React.ReactNode
  onAction: (action: SwipeAction) => void
}) {
  const [offset, setOffset] = React.useState(0)
  const [dragging, setDragging] = React.useState(false)
  const offsetRef = React.useRef(0)
  const drag = React.useRef<{
    pointerId: number
    startX: number
    startY: number
    base: number
    active: boolean
  } | null>(null)
  const suppressClick = React.useRef(false)
  const wheelTimer = React.useRef<number | null>(null)

  const move = React.useCallback((next: number) => {
    const clamped = Math.max(-SWIPE_MAX_PX, Math.min(SWIPE_MAX_PX, next))
    offsetRef.current = clamped
    setOffset(clamped)
  }, [])

  const release = React.useCallback(() => {
    setDragging(false)
    const action = resolveSwipeAction(offsetRef.current)
    if (action) {
      move(0)
      onAction(action)
    } else {
      move(settleSwipeOffset(offsetRef.current))
    }
  }, [move, onAction])

  React.useEffect(
    () => () => {
      if (wheelTimer.current) window.clearTimeout(wheelTimer.current)
    },
    []
  )

  const trigger = (action: SwipeAction) => {
    move(0)
    onAction(action)
  }

  return (
    <div
      className="relative overflow-hidden rounded-[10px]"
      onKeyDown={(event) => {
        if (event.key === "Escape" && offsetRef.current !== 0) move(0)
      }}
    >
      {/* Left side tray, revealed by swiping right */}
      {offset > 0 && (
        <div className="absolute inset-y-0 left-0 flex" style={{ width: SWIPE_TRAY_PX }}>
          <button
            type="button"
            onClick={() => trigger("delete")}
            className={cn(
              TRAY_BTN,
              "w-full bg-[#FF7A4D] text-[#141416] hover:bg-[#ff8c63]"
            )}
          >
            <Trash2Icon className="size-4" />
            Delete
          </button>
        </div>
      )}
      {/* Right side tray, revealed by swiping left */}
      {offset < 0 && (
        <div className="absolute inset-y-0 right-0 flex" style={{ width: SWIPE_TRAY_PX }}>
          <button
            type="button"
            onClick={() => trigger("archive")}
            className={cn(
              TRAY_BTN,
              "w-full bg-[#272729] text-[var(--ink)] hover:bg-[#303034]"
            )}
          >
            <ArchiveIcon className="size-4" />
            Archive
          </button>
        </div>
      )}
      <div
        className={cn(
          "relative touch-pan-y bg-[var(--ground)]",
          !dragging &&
            "transition-transform duration-200 ease-out motion-reduce:transition-none"
        )}
        style={{ transform: offset ? `translateX(${offset}px)` : undefined }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          drag.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            base: offsetRef.current,
            active: false,
          }
        }}
        onPointerMove={(event) => {
          const state = drag.current
          if (!state || state.pointerId !== event.pointerId) return
          const dx = event.clientX - state.startX
          const dy = event.clientY - state.startY
          if (!state.active) {
            // Below the slop, or mostly vertical: still a click / a scroll
            if (Math.abs(dx) <= SWIPE_DRAG_SLOP_PX || Math.abs(dx) <= Math.abs(dy)) return
            state.active = true
            setDragging(true)
            event.currentTarget.setPointerCapture(event.pointerId)
          }
          move(state.base + dx)
        }}
        onPointerUp={(event) => {
          const state = drag.current
          drag.current = null
          if (!state?.active || state.pointerId !== event.pointerId) return
          suppressClick.current = true
          release()
        }}
        onPointerCancel={() => {
          if (drag.current?.active) release()
          drag.current = null
        }}
        onClickCapture={(event) => {
          // The click that ends a drag must not open the thread
          if (suppressClick.current) {
            suppressClick.current = false
            event.preventDefault()
            event.stopPropagation()
          } else if (offsetRef.current !== 0) {
            // A tap on an open row closes its tray first
            event.preventDefault()
            event.stopPropagation()
            move(0)
          }
        }}
        onWheel={(event) => {
          // macOS two-finger horizontal swipe; vertical wheel keeps scrolling
          if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
          setDragging(true)
          move(offsetRef.current - event.deltaX)
          if (wheelTimer.current) window.clearTimeout(wheelTimer.current)
          wheelTimer.current = window.setTimeout(() => {
            wheelTimer.current = null
            release()
          }, WHEEL_SETTLE_MS)
        }}
      >
        {children}
      </div>
    </div>
  )
}

function ArchivedThreadRow({
  thread,
  onRestore,
  onDelete,
}: {
  thread: ThreadRowView
  onRestore: () => void
  onDelete: () => void
}) {
  return (
    <div className="flex items-center gap-2 rounded-[10px] px-2.5 py-1.5">
      <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink-muted)]">
        {thread.title?.trim() || "New chat"}
      </span>
      <button type="button" onClick={onRestore} className="gh-btn h-7 px-2.5 text-[12px]">
        Restore
      </button>
      <button
        type="button"
        onClick={onDelete}
        className="gh-btn h-7 px-2.5 text-[12px] text-[var(--down)]"
      >
        Delete
      </button>
    </div>
  )
}

/* ─────────────────────────── ActivityPanel ──────────────────────── */

export function workersCacheKey(agentId: string): string {
  return `workers:${agentId}`
}

const NO_WORKERS: WorkerView[] = []

async function fetchAgentWorkers(agentId: string): Promise<WorkerView[]> {
  const res = await fetch(`/api/workers?agentId=${encodeURIComponent(agentId)}`, {
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`Couldn't load workers (${res.status})`)
  const data = (await res.json()) as WorkersApiPayload
  return Array.isArray(data.workers) ? data.workers : []
}

// Memoized + cache-backed: switching bots shows that bot's cached workers
// immediately while a background revalidation runs
export const ActivityPanel = React.memo(function ActivityPanel({
  agentId,
  activeWorkerId = null,
  activeThreadId = null,
  onSelectWorker,
  refreshKey = 0,
}: {
  agentId: string | null
  activeWorkerId?: string | null
  activeThreadId?: string | null
  onSelectWorker: (worker: WorkerView) => void
  // Kept for existing callers; the Ghost header switch opens Issues
  onOpenIssues?: () => void
  onEditBot?: () => void
  refreshKey?: number
}) {
  const router = useRouter()
  const { nav, status } = useWorkspace()
  const agent = agentId ? (nav.agents.find((a) => a.id === agentId) ?? null) : null

  const workersQuery = useCachedFetch(
    agentId ? workersCacheKey(agentId) : null,
    () => fetchAgentWorkers(agentId!),
    { staleTimeMs: POLL_INTERVAL_MS }
  )
  const workers = workersQuery.data ?? NO_WORKERS
  const loading = workersQuery.data === undefined && !workersQuery.error
  const { refresh: refreshWorkers, mutate: setWorkers } = workersQuery
  const [threadsExpanded, setThreadsExpanded] = React.useState(false)
  const [creatingThread, setCreatingThread] = React.useState(false)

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

  // Background polling, only while the tab is visible
  React.useEffect(() => {
    if (!agentId) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshWorkers()
    }, POLL_INTERVAL_MS)
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshWorkers()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [agentId, refreshWorkers])

  const { working, finished } = React.useMemo(() => partitionWorkers(workers), [workers])
  // Rows already swiped away, hidden until the server list catches up
  const [removedIds, setRemovedIds] = React.useState<ReadonlySet<string>>(() => new Set())
  const [archivedOpen, setArchivedOpen] = React.useState(false)
  const { active: activeThreads, archived: archivedThreads } = React.useMemo(
    () =>
      partitionThreads(
        (agent?.threads ?? []).filter((thread) => !removedIds.has(thread.id))
      ),
    [agent?.threads, removedIds]
  )
  const threads = visibleRows(activeThreads, threadsExpanded, THREADS_PREVIEW_COUNT)

  const hideThread = (threadId: string, hidden: boolean) =>
    setRemovedIds((current) => {
      const next = new Set(current)
      if (hidden) next.add(threadId)
      else next.delete(threadId)
      return next
    })

  const removeThread = async (threadId: string) => {
    if (!agentId) return
    hideThread(threadId, true)
    try {
      // Leave the active thread first so its page never renders deleted
      if (threadId === activeThreadId) {
        const next = nextThreadId(activeThreads, threadId)
        router.push(
          next ? threadHref(agentId, next) : `/a/${encodeURIComponent(agentId)}`
        )
      }
      await deleteThread(threadId)
    } catch (error) {
      hideThread(threadId, false)
      toast.add({
        type: "error",
        title: "Couldn't delete the thread",
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const setThreadArchived = async (threadId: string, archived: boolean) => {
    try {
      if (archived) {
        await archiveThread(threadId)
        toast.add({ title: "Thread archived" })
      } else {
        await unarchiveThread(threadId)
      }
    } catch (error) {
      toast.add({
        type: "error",
        title: archived ? "Couldn't archive the thread" : "Couldn't restore the thread",
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }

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

  // A new chat with this bot; its 2-level memory is shared by all its threads
  const newChat = async () => {
    if (!agentId || creatingThread) return
    setCreatingThread(true)
    try {
      const id = await createAgentThread(agentId)
      router.push(threadHref(agentId, id))
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't start a new chat",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setCreatingThread(false)
    }
  }

  if (!agentId || !agent) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center text-[12px] text-[var(--ink-faint)]">
        Select a bot to see its workers and threads.
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-2 py-3">
      <section aria-label="Working">
        <div className={SECTION_HEAD}>
          <span>Working</span>
          {/* No "+" here: workers spawn from the composer's Create menu; only
              offer closing the spawn form once it is open */}
          {spawnOpen && (
            <button
              type="button"
              aria-label="Close spawn worker"
              title="Close"
              onClick={() => setSpawnOpen(false)}
              className="gh-icon-btn size-6"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
        </div>
        {spawnOpen && (
          <form
            onSubmit={handleSpawn}
            className="mx-1 mb-2 flex flex-col gap-2 rounded-[12px] bg-[var(--surface)] p-2.5"
          >
            <Input
              autoFocus
              value={spawnTitle}
              onChange={(event) => setSpawnTitle(event.target.value)}
              placeholder="Task title (e.g. Fix auth redirect)"
              maxLength={200}
              className="h-8 rounded-[8px] text-[12.5px]"
            />
            <div className="flex items-center justify-between gap-2">
              <div role="radiogroup" aria-label="Worker harness" className="gh-switch">
                {(["claude", "agy"] as const).map((harness) => (
                  <button
                    key={harness}
                    type="button"
                    role="radio"
                    aria-checked={spawnHarness === harness}
                    onClick={() => setSpawnHarness(harness)}
                  >
                    {formatHarnessBadge(harness)}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                disabled={spawning || !spawnTitle.trim()}
                className="gh-btn gh-btn-primary disabled:opacity-40"
              >
                {spawning ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <PlayIcon className="size-3.5" />
                )}
                Start
              </button>
            </div>
          </form>
        )}
        {loading && workers.length === 0 ? (
          <div className="flex justify-center py-2">
            <Spinner className="size-4 text-[var(--ink-faint)]" />
          </div>
        ) : working.length === 0 ? (
          <p className={EMPTY}>No active workers.</p>
        ) : (
          working.map((worker) => (
            <WorkerRow
              key={worker.id}
              worker={worker}
              active={activeWorkerId === worker.id}
              onSelect={onSelectWorker}
            />
          ))
        )}
      </section>

      <section aria-label="Threads">
        <div className={SECTION_HEAD}>
          <span>Threads</span>
          <button
            type="button"
            aria-label="New chat"
            title="New chat"
            disabled={creatingThread}
            onClick={() => void newChat()}
            className={ROUND_PLUS}
          >
            {creatingThread ? (
              <Spinner className="size-3" />
            ) : (
              <PlusIcon className="size-3.5" />
            )}
          </button>
        </div>
        {threads.rows.map((thread) => (
          <SwipeableThreadRow
            key={thread.id}
            onAction={(action) =>
              void (action === "delete"
                ? removeThread(thread.id)
                : setThreadArchived(thread.id, true))
            }
          >
            <ThreadRow
              agentId={agent.id}
              thread={thread}
              active={!activeWorkerId && thread.id === activeThreadId}
              onOpen={(href) => React.startTransition(() => router.push(href))}
              onPrefetch={(href) => router.prefetch(href)}
            />
          </SwipeableThreadRow>
        ))}
        {threads.hasMore && (
          <button
            type="button"
            onClick={() => setThreadsExpanded((value) => !value)}
            className={SHOW_MORE}
          >
            {threadsExpanded ? "Show less" : "Show more"}
          </button>
        )}
        {archivedThreads.length > 0 && (
          <div className="mt-1">
            <button
              type="button"
              aria-expanded={archivedOpen}
              onClick={() => setArchivedOpen((value) => !value)}
              className="flex h-8 items-center gap-1 px-2.5 text-[12px] text-[var(--ink-faint)] transition-colors hover:text-[var(--ink-muted)]"
            >
              <ChevronRightIcon
                className={cn(
                  "size-3.5 transition-transform",
                  archivedOpen && "rotate-90"
                )}
              />
              Archived ({archivedThreads.length})
            </button>
            {archivedOpen &&
              archivedThreads.map((thread) => (
                <ArchivedThreadRow
                  key={thread.id}
                  thread={thread}
                  onRestore={() => void setThreadArchived(thread.id, false)}
                  onDelete={() => void removeThread(thread.id)}
                />
              ))}
          </div>
        )}
      </section>

      <section aria-label="Finished">
        <div className={SECTION_HEAD}>
          <span>Finished</span>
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

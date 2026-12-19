"use client"

import * as React from "react"
import { usePathname, useRouter } from "next/navigation"
import { AlertCircleIcon, CheckIcon, CircleDashedIcon } from "lucide-react"

import type { WorkerView } from "@/components/workbench/activity-panel"
import { useNotifications } from "@/components/workspace/notifier"
import { useCachedFetch } from "@/lib/client-cache"
import { cn } from "@/lib/utils"

/* ─────────────────────────── pure helpers ───────────────────────── */

export const ORCHESTRATOR_WORKERS_CACHE_KEY = "workers:orchestrator"
export const ORCHESTRATOR_RECENT_LIMIT = 5
const POLL_INTERVAL_MS = 4000
const TICK_MS = 15_000

const ROLE_LABELS: Record<string, string> = {
  issue_writer: "Writer",
  writer: "Writer",
  lead_engineer: "Engineer",
  engineer: "Engineer",
  reviewer: "Reviewer",
}

export function orchestratorRoleLabel(role: string | null | undefined): string {
  const raw = role?.trim() ?? ""
  if (!raw) return "Worker"
  return ROLE_LABELS[raw] ?? raw
}

// "45s", "12m", "1h 05m"; "" for an unreadable start
export function formatElapsed(
  startedAt: string | Date,
  end: string | Date | number = Date.now()
): string {
  const start = new Date(startedAt).getTime()
  const stop = new Date(end).getTime()
  if (Number.isNaN(start) || Number.isNaN(stop)) return ""
  const seconds = Math.max(0, Math.floor((stop - start) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
}

type SessionFields = Pick<WorkerView, "status" | "lost" | "startedAt">

const newestFirst = (a: SessionFields, b: SessionFields) =>
  new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()

// Running (working, not lost) and up to `limit` finished, failed or lost, newest first
export function splitOrchestratorSessions<T extends SessionFields>(
  workers: readonly T[],
  limit: number = ORCHESTRATOR_RECENT_LIMIT
): { running: T[]; recent: T[] } {
  const running: T[] = []
  const recent: T[] = []
  for (const worker of workers) {
    if (worker.status === "working" && !worker.lost) running.push(worker)
    else recent.push(worker)
  }
  return {
    running: running.sort(newestFirst),
    recent: recent.sort(newestFirst).slice(0, limit),
  }
}

export function orchestratorSessionHref(workerId: string): string {
  return `/o/${encodeURIComponent(workerId)}`
}

// The worker id on /o/[workerId], else null
export function parseOrchestratorRoute(pathname: string | null): string | null {
  const segments = (pathname ?? "").split("?")[0].split("/").filter(Boolean)
  if (segments[0] !== "o" || segments.length !== 2) return null
  try {
    return decodeURIComponent(segments[1])
  } catch {
    return null
  }
}

export function sessionLabel(worker: Pick<WorkerView, "issueIdentifier" | "title">) {
  return worker.issueIdentifier || worker.title
}

export async function fetchOrchestratorWorkers(): Promise<WorkerView[]> {
  const response = await fetch("/api/workers?source=orchestrator", { cache: "no-store" })
  if (!response.ok) throw new Error(`Request failed (${response.status})`)
  const body = (await response.json()) as { workers?: WorkerView[] }
  return body.workers ?? []
}

/* ───────────────────────────── hooks ────────────────────────────── */

// Re-renders every TICK_MS so elapsed times stay current while visible
export function useNow(intervalMs: number = TICK_MS): number {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") setNow(Date.now())
    }
    const id = window.setInterval(tick, intervalMs)
    document.addEventListener("visibilitychange", tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [intervalMs])
  return now
}

// Orchestrator workers, polled while visible and refetched on worker-updated
export function useOrchestratorWorkers() {
  const query = useCachedFetch(ORCHESTRATOR_WORKERS_CACHE_KEY, fetchOrchestratorWorkers, {
    staleTimeMs: POLL_INTERVAL_MS,
  })
  const { refresh } = query
  const { listen } = useNotifications()

  React.useEffect(() => {
    const poll = () => {
      if (document.visibilityState === "visible") void refresh()
    }
    const id = window.setInterval(poll, POLL_INTERVAL_MS)
    document.addEventListener("visibilitychange", poll)
    const stop = listen((event) => {
      if (event.type === "worker-updated") void refresh()
    })
    return () => {
      window.clearInterval(id)
      document.removeEventListener("visibilitychange", poll)
      stop()
    }
  }, [refresh, listen])

  return query
}

/* ─────────────────────────── components ─────────────────────────── */

const SECTION_HEAD =
  "h-9 min-w-0 truncate px-2.5 leading-9 text-[12px] text-[var(--ink-muted)]"
const ROW =
  "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface)] active:bg-[var(--fill-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"

// Same icons as the Activity panel's WorkerRow
export function WorkerStatusIcon({
  worker,
}: {
  worker: Pick<WorkerView, "status" | "lost">
}) {
  if (worker.lost)
    return (
      <CircleDashedIcon
        aria-label="Lost"
        className="size-[18px] shrink-0 text-[var(--ink-faint)]"
      />
    )
  if (worker.status === "working")
    return (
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
    )
  if (worker.status === "failed")
    return (
      <AlertCircleIcon
        aria-label="Failed"
        className="size-[18px] shrink-0 text-[var(--down)]"
      />
    )
  return (
    <span
      aria-label="Finished"
      className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[var(--fill-active)]"
    >
      <CheckIcon className="size-3 text-[var(--ink-faint)]" strokeWidth={2.6} />
    </span>
  )
}

// Elapsed while running; finished duration, or "Lost"
export function sessionDuration(
  worker: Pick<WorkerView, "status" | "lost" | "startedAt" | "finishedAt">,
  now: number
): string {
  if (worker.lost) return "Lost"
  if (worker.status === "working") return formatElapsed(worker.startedAt, now)
  return worker.finishedAt ? formatElapsed(worker.startedAt, worker.finishedAt) : ""
}

function SessionRow({
  worker,
  active,
  now,
  onSelect,
}: {
  worker: WorkerView
  active: boolean
  now: number
  onSelect: (id: string) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(worker.id)}
      aria-current={active ? "true" : undefined}
      data-testid="worker-row"
      data-worker-id={worker.id}
      className={cn(ROW, active && "bg-[#222226]")}
    >
      <WorkerStatusIcon worker={worker} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium text-[var(--ink)]">
          {sessionLabel(worker)}
        </span>
        <span className="truncate text-[12px] text-[var(--ink-muted)]">
          {orchestratorRoleLabel(worker.role)}
        </span>
      </span>
      <span className="shrink-0 text-[12px] text-[var(--ink-faint)] tabular-nums">
        {sessionDuration(worker, now)}
      </span>
    </button>
  )
}

// Running and recent orchestrator sessions; renders nothing when there are none
export const OrchestratorSection = React.memo(function OrchestratorSection({
  workers,
}: {
  workers: readonly WorkerView[]
}) {
  const router = useRouter()
  const pathname = usePathname()
  const activeId = parseOrchestratorRoute(pathname)
  const now = useNow()
  const { running, recent } = React.useMemo(
    () => splitOrchestratorSessions(workers),
    [workers]
  )

  const select = React.useCallback(
    (id: string) => {
      React.startTransition(() => router.push(orchestratorSessionHref(id)))
    },
    [router]
  )

  if (workers.length === 0) return null

  return (
    <section
      aria-label="Orchestrator"
      className="min-w-0 shrink-0 overflow-hidden px-2 pb-2"
    >
      <h2 className="h-9 truncate px-2.5 text-[13px] leading-9 font-medium text-[var(--ink)]">
        Orchestrator
      </h2>
      <div className={SECTION_HEAD}>Running</div>
      {running.length === 0 ? (
        <p className="truncate px-2.5 py-1.5 text-[12px] text-[var(--ink-faint)]">
          Nothing running
        </p>
      ) : (
        running.map((worker) => (
          <SessionRow
            key={worker.id}
            worker={worker}
            active={worker.id === activeId}
            now={now}
            onSelect={select}
          />
        ))
      )}
      {recent.length > 0 && (
        <>
          <div className={SECTION_HEAD}>Recent</div>
          {recent.map((worker) => (
            <SessionRow
              key={worker.id}
              worker={worker}
              active={worker.id === activeId}
              now={now}
              onSelect={select}
            />
          ))}
        </>
      )}
    </section>
  )
})

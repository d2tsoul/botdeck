"use client"

import * as React from "react"
import Link from "next/link"
import { formatDistanceToNowStrict } from "date-fns"
import {
  AlarmClockIcon,
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ListTodoIcon,
  PlayIcon,
  PlusIcon,
  SettingsIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react"

import {
  listAgentRoutines,
  setRoutineEnabled,
  type AgentRoutineSummary,
} from "@/actions/routines"
import { Glyph } from "@/components/glyph"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useWorkspace } from "@/components/workspace/context"
import { cn } from "@/lib/utils"

/* ───────────────────────────── types ────────────────────────────── */

export type HarnessId = "claude" | "agy"
export type WorkerStatus = "working" | "finished" | "failed"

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

// Splits workers into { working, finished } while preserving newest-first input order
export function partitionWorkers<T extends Pick<WorkerView, "status">>(
  workers: readonly T[]
): { working: T[]; finished: T[] } {
  const working: T[] = []
  const finished: T[] = []
  for (const worker of workers) {
    if (worker.status === "working") working.push(worker)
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

/* ─────────────────────────── constants ──────────────────────────── */

const POLL_INTERVAL_MS = 4000
const MAX_DETECTED_SESSIONS = 6
const CARD_CLASS =
  "flex flex-col gap-2.5 rounded-2xl border border-border/60 bg-elevated/70 p-3.5"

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
  const isWorking = worker.status === "working"
  const isFailed = worker.status === "failed"

  return (
    <button
      type="button"
      onClick={() => onSelect(worker)}
      aria-current={active ? "true" : undefined}
      className={cn(
        "group flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-[background-color,border-color,transform] duration-150 active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100",
        active
          ? "border-rigel/50 bg-rigel/10 text-foreground"
          : "border-border/50 bg-surface/65 text-foreground/90 hover:border-foreground/15 hover:bg-surface"
      )}
    >
      {isWorking ? (
        <span
          aria-label="Working"
          className="size-2 shrink-0 animate-pulse-dot rounded-full bg-emerald-400 text-emerald-400"
        />
      ) : isFailed ? (
        <AlertCircleIcon
          aria-label="Failed"
          className="size-3.5 shrink-0 text-destructive"
        />
      ) : (
        <CheckCircle2Icon
          aria-label="Finished"
          className="size-3.5 shrink-0 text-emerald-500"
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[12.5px] leading-snug font-medium">
          {worker.title}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded bg-muted px-1.5 py-px font-mono text-[10px] text-muted-foreground">
            {worker.harness}
          </span>
          {worker.issueIdentifier && (
            <span className="rounded border border-border/60 bg-background/50 px-1.5 py-px font-mono text-[10px] text-muted-foreground">
              {worker.issueIdentifier}
            </span>
          )}
        </div>
      </div>
    </button>
  )
}

/* ─────────────────────────── ActivityPanel ──────────────────────── */

export function ActivityPanel({
  agentId,
  activeWorkerId = null,
  onSelectWorker,
  onOpenIssues,
  onEditBot,
  refreshKey = 0,
}: {
  agentId: string | null
  activeWorkerId?: string | null
  onSelectWorker: (worker: WorkerView) => void
  onOpenIssues: () => void
  onEditBot?: () => void
  refreshKey?: number
}) {
  const { nav, status } = useWorkspace()
  const agent = agentId ? (nav.agents.find((a) => a.id === agentId) ?? null) : null

  const [workers, setWorkers] = React.useState<WorkerView[]>([])
  const [detectedSessions, setDetectedSessions] = React.useState<DetectedSessionView[]>(
    []
  )
  const [loading, setLoading] = React.useState(Boolean(agentId))
  const [routinesState, setRoutinesState] = React.useState<{
    agentId: string | null
    items: AgentRoutineSummary[]
  }>({ agentId: null, items: [] })
  const [togglingRoutineId, setTogglingRoutineId] = React.useState<string | null>(null)
  const [localTick, setLocalTick] = React.useState(0)

  const routines = routinesState.agentId === agentId ? routinesState.items : []
  const routinesLoading = Boolean(agentId) && routinesState.agentId !== agentId

  // Inline "+ Spawn" form state
  const [spawnOpen, setSpawnOpen] = React.useState(false)
  const [spawnTitle, setSpawnTitle] = React.useState("")
  const [spawnHarness, setSpawnHarness] = React.useState<HarnessId>(() =>
    status.harnesses?.claude ? "claude" : status.harnesses?.agy ? "agy" : "claude"
  )
  const [spawning, setSpawning] = React.useState(false)
  const [attachingId, setAttachingId] = React.useState<string | null>(null)

  const refreshNow = React.useCallback(() => setLocalTick((n) => n + 1), [])

  React.useEffect(() => {
    if (!agentId) return

    let cancelled = false
    let controller = new AbortController()

    const fetchActivity = async () => {
      controller.abort()
      controller = new AbortController()
      try {
        const res = await fetch(`/api/workers?agentId=${encodeURIComponent(agentId)}`, {
          cache: "no-store",
          signal: controller.signal,
        })
        if (!res.ok) return
        const data = (await res.json()) as WorkersApiPayload
        if (cancelled) return
        if (Array.isArray(data.workers)) setWorkers(data.workers)
        if (Array.isArray(data.detectedSessions)) {
          setDetectedSessions(data.detectedSessions)
        }
      } catch {
        // Ignore abort / transient polling failures
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void fetchActivity()
    const timer = window.setInterval(() => {
      void fetchActivity()
    }, POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      controller.abort()
      window.clearInterval(timer)
    }
  }, [agentId, refreshKey, localTick])

  React.useEffect(() => {
    if (!agentId) return

    let cancelled = false

    const fetchRoutines = async () => {
      try {
        const rows = await listAgentRoutines(agentId)
        if (!cancelled) setRoutinesState({ agentId, items: rows })
      } catch {
        if (!cancelled) {
          setRoutinesState((current) =>
            current.agentId === agentId ? current : { agentId, items: [] }
          )
        }
      }
    }

    void fetchRoutines()

    return () => {
      cancelled = true
    }
  }, [agentId, refreshKey, localTick])

  const { working, finished } = React.useMemo(() => partitionWorkers(workers), [workers])

  const workersByExternalId = React.useMemo(() => {
    const map = new Map<string, WorkerView>()
    for (const worker of workers) {
      if (worker.externalSessionId && !map.has(worker.externalSessionId)) {
        map.set(worker.externalSessionId, worker)
      }
    }
    return map
  }, [workers])

  const visibleSessions = React.useMemo(
    () => detectedSessions.slice(0, MAX_DETECTED_SESSIONS),
    [detectedSessions]
  )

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
        }),
      })
      if (!res.ok) throw new Error(await readApiError(res))
      const data = (await res.json()) as { worker: WorkerView }
      setSpawnTitle("")
      setSpawnOpen(false)
      setWorkers((current) => [data.worker, ...current])
      refreshNow()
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

  const handleAttach = async (session: DetectedSessionView) => {
    if (!agentId || attachingId) return
    const existing = workersByExternalId.get(session.id)
    if (existing) {
      onSelectWorker(existing)
      return
    }

    setAttachingId(session.id)
    try {
      const res = await fetch("/api/workers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId,
          title: session.title,
          harness: session.harness,
          externalSessionId: session.id,
          cwd: session.cwd,
        }),
      })
      if (!res.ok) throw new Error(await readApiError(res))
      const data = (await res.json()) as { worker: WorkerView }
      setWorkers((current) => [data.worker, ...current])
      refreshNow()
      onSelectWorker(data.worker)
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't attach CLI session",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setAttachingId(null)
    }
  }

  const handleToggleRoutine = async (routine: AgentRoutineSummary, enabled: boolean) => {
    if (togglingRoutineId) return
    setTogglingRoutineId(routine.id)
    setRoutinesState((current) => ({
      ...current,
      items: current.items.map((item) =>
        item.id === routine.id ? { ...item, enabled } : item
      ),
    }))
    try {
      await setRoutineEnabled(routine.id, enabled)
    } catch (error) {
      setRoutinesState((current) => ({
        ...current,
        items: current.items.map((item) =>
          item.id === routine.id ? { ...item, enabled: routine.enabled } : item
        ),
      }))
      toast.add({
        type: "error",
        title: "Couldn't update routine",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setTogglingRoutineId(null)
    }
  }

  if (!agentId || !agent) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 p-8 text-center">
        <span className="font-mono text-[11px] text-faint">{"// no bot"}</span>
        <p className="max-w-[220px] text-[12.5px] text-muted-foreground">
          Select a bot to watch live workers, CLI sessions and routines.
        </p>
      </div>
    )
  }

  const harnessLabel = formatHarnessBadge(agent.model ?? status.defaultModel)

  return (
    <div
      key={agent.id}
      className="flex h-full min-h-0 animate-panel-enter flex-col gap-3 overflow-y-auto px-3.5 py-4"
    >
      {/* Centered Grok Bot Hero Portrait */}
      <header className="flex flex-col items-center px-2 pt-2 pb-1 text-center">
        <Glyph
          seed={agent.glyph}
          className="size-16 rounded-2xl shadow-sm ring-1 ring-border/70"
          title={agent.name}
        />
        <h2 className="mt-3 max-w-full truncate text-[18px] leading-tight font-semibold tracking-tight text-foreground">
          {agent.name}
        </h2>
        {agent.role && (
          <p className="mt-1 max-w-full truncate text-[12.5px] text-muted-foreground">
            {agent.role}
          </p>
        )}
        <div className="mt-2 flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-elevated/80 px-2.5 py-0.5 font-mono text-[11px] text-foreground/85">
            <TerminalIcon className="size-3 text-muted-foreground" />
            {harnessLabel}
          </span>
          {onEditBot && (
            <button
              type="button"
              onClick={onEditBot}
              aria-label="Edit bot"
              title="Edit bot"
              className="grid size-6 place-items-center rounded-full border border-border/60 bg-elevated/80 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <SettingsIcon className="size-3" />
            </button>
          )}
        </div>
      </header>

      {/* Working Section */}
      <section className={CARD_CLASS}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[12.5px] font-medium text-foreground">Working</h3>
            {working.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-px font-mono text-[10.5px] font-medium text-emerald-500 tabular-nums">
                <span className="size-1.5 animate-pulse-dot rounded-full bg-emerald-400" />
                {working.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSpawnOpen((open) => !open)}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-surface/70 px-2 text-[11px] font-medium text-foreground/85 transition-colors hover:border-foreground/20 hover:bg-surface hover:text-foreground"
          >
            {spawnOpen ? (
              <>
                <XIcon className="size-3" />
                Close
              </>
            ) : (
              <>
                <PlusIcon className="size-3" />
                Spawn
              </>
            )}
          </button>
        </div>

        {spawnOpen && (
          <form
            onSubmit={handleSpawn}
            className="flex flex-col gap-2 rounded-xl border border-border/60 bg-surface/80 p-2.5"
          >
            <Input
              autoFocus
              value={spawnTitle}
              onChange={(event) => setSpawnTitle(event.target.value)}
              placeholder="Task title (e.g. Fix auth redirect)"
              maxLength={200}
              className="h-8 rounded-lg border-border/70 bg-background/70 text-[12.5px]"
            />
            <div className="flex items-center justify-between gap-2">
              <div
                role="radiogroup"
                aria-label="Worker harness"
                className="inline-flex rounded-full border border-border/60 bg-background/50 p-0.5"
              >
                {(["claude", "agy"] as const).map((harness) => (
                  <button
                    key={harness}
                    type="button"
                    role="radio"
                    aria-checked={spawnHarness === harness}
                    onClick={() => setSpawnHarness(harness)}
                    className={cn(
                      "rounded-full px-2.5 py-0.5 font-mono text-[10.5px] transition-colors",
                      spawnHarness === harness
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {harness}
                  </button>
                ))}
              </div>
              <Button
                type="submit"
                size="xs"
                disabled={spawning || !spawnTitle.trim()}
                className="rounded-full"
              >
                {spawning ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <PlayIcon data-icon="inline-start" />
                )}
                Start
              </Button>
            </div>
          </form>
        )}

        {loading && workers.length === 0 ? (
          <div className="flex items-center justify-center py-3">
            <Spinner className="size-4 text-muted-foreground" />
          </div>
        ) : working.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">
            No active workers. Spawn one to work in parallel.
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {working.map((worker) => (
              <WorkerRow
                key={worker.id}
                worker={worker}
                active={activeWorkerId === worker.id}
                onSelect={onSelectWorker}
              />
            ))}
          </div>
        )}
      </section>

      {/* Active CLI Sessions Section */}
      <section className={CARD_CLASS}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12.5px] font-medium text-foreground">
            Active CLI Sessions
          </h3>
          {visibleSessions.length > 0 && (
            <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
              {visibleSessions.length}
            </span>
          )}
        </div>

        {visibleSessions.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">
            No local claude or agy sessions detected on this Mac.
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {visibleSessions.map((session) => {
              const attached = workersByExternalId.get(session.id)
              const busy = attachingId === session.id
              const isActive = session.status === "active"
              return (
                <div
                  key={`${session.harness}:${session.id}`}
                  className="flex items-center gap-2 rounded-xl border border-border/50 bg-surface/65 px-2.5 py-2"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      isActive
                        ? "animate-pulse-dot bg-emerald-400 text-emerald-400"
                        : "bg-muted-foreground/40"
                    )}
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[12px] font-medium text-foreground/90">
                      {session.projectName ?? session.title}
                    </span>
                    <div className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                      <span>{formatHarnessBadge(session.harness)}</span>
                      {session.pid ? (
                        <span>· pid {session.pid}</span>
                      ) : (
                        <span>
                          · {formatDistanceToNowStrict(new Date(session.updatedAt))} ago
                        </span>
                      )}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant={attached ? "secondary" : "outline"}
                    disabled={busy}
                    onClick={() => void handleAttach(session)}
                    className="shrink-0 rounded-full px-2.5 text-[11px]"
                  >
                    {busy ? <Spinner className="size-3" /> : attached ? "Open" : "Attach"}
                  </Button>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Finished Section */}
      <section className={CARD_CLASS}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12.5px] font-medium text-foreground">Finished</h3>
          {finished.length > 0 && (
            <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
              {finished.length}
            </span>
          )}
        </div>
        {finished.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">
            Completed workers land here so you can inspect or resume them.
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {finished.map((worker) => (
              <WorkerRow
                key={worker.id}
                worker={worker}
                active={activeWorkerId === worker.id}
                onSelect={onSelectWorker}
              />
            ))}
          </div>
        )}
      </section>

      {/* Routines Section */}
      <section className={CARD_CLASS}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <AlarmClockIcon className="size-3.5 text-muted-foreground" />
            <h3 className="text-[12.5px] font-medium text-foreground">Routines</h3>
            {routines.length > 0 && (
              <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                {routines.length}
              </span>
            )}
          </div>
          <Link
            href="/routines"
            className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Manage
            <ArrowUpRightIcon className="size-3" />
          </Link>
        </div>

        {routinesLoading && routines.length === 0 ? (
          <div className="flex items-center justify-center py-3">
            <Spinner className="size-4 text-muted-foreground" />
          </div>
        ) : routines.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">
            No routines scheduled for {agent.name} yet.
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {routines.map((routine) => (
              <div
                key={routine.id}
                className="flex items-center gap-2.5 rounded-xl border border-border/50 bg-surface/65 px-2.5 py-2"
              >
                <span
                  aria-label={
                    routine.running ? "Running" : routine.enabled ? "Enabled" : "Paused"
                  }
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    routine.running
                      ? "animate-pulse-dot bg-emerald-400 text-emerald-400"
                      : routine.enabled
                        ? "bg-rigel/80"
                        : "bg-muted-foreground/35"
                  )}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span
                    className={cn(
                      "truncate text-[12px] leading-snug font-medium",
                      routine.enabled ? "text-foreground/90" : "text-muted-foreground"
                    )}
                  >
                    {routine.name}
                  </span>
                  <span className="truncate font-mono text-[10px] text-muted-foreground">
                    {routine.scheduleLabel}
                    {routine.running ? " · running" : ""}
                  </span>
                </div>
                <Checkbox
                  checked={routine.enabled}
                  disabled={togglingRoutineId === routine.id}
                  aria-label={`Toggle ${routine.name}`}
                  onCheckedChange={(checked) =>
                    void handleToggleRoutine(routine, Boolean(checked))
                  }
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Compact Issues Summary Footer Button */}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="w-full shrink-0 rounded-2xl border border-border/60 bg-elevated/70 text-[12px] font-medium transition-[background-color,border-color,transform] duration-150 hover:border-foreground/15 hover:bg-elevated active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100"
        onClick={onOpenIssues}
      >
        <ListTodoIcon data-icon="inline-start" />
        View issues
      </Button>
    </div>
  )
}

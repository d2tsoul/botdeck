"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { ArrowLeftIcon, TriangleAlertIcon } from "lucide-react"

import { threadMessages } from "@/actions/threads"
import { Transcript, type AgentLite } from "@/components/thread/transcript"
import { Spinner } from "@/components/ui/spinner"
import type { WorkerView } from "@/components/workbench/activity-panel"
import {
  orchestratorRoleLabel,
  sessionDuration,
  sessionLabel,
  useNow,
  WorkerStatusIcon,
} from "@/components/workbench/orchestrator-section"
import { useWorkspace } from "@/components/workspace/context"
import { useNotifications } from "@/components/workspace/notifier"
import type { XirynMessage } from "@/lib/agent/tools"
import { useCachedFetch } from "@/lib/client-cache"

export const orchestratorWorkerKey = (workerId: string) =>
  `orchestrator-worker:${workerId}`

// The worker, or null when it doesn't exist or isn't an orchestrator worker
async function fetchOrchestratorWorker(workerId: string): Promise<WorkerView | null> {
  const response = await fetch(`/api/workers/${encodeURIComponent(workerId)}`, {
    cache: "no-store",
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Request failed (${response.status})`)
  const { worker } = (await response.json()) as { worker?: WorkerView }
  return worker?.source === "orchestrator" ? worker : null
}

function statusLabel(worker: Pick<WorkerView, "status" | "lost">) {
  if (worker.lost) return "Lost"
  if (worker.status === "working") return "Running"
  return worker.status === "failed" ? "Failed" : "Finished"
}

function InlineError({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto mt-8 flex max-w-[920px] items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[13px] text-destructive">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </div>
  )
}

// One orchestrator session, read-only: the orchestrator runs it, Ghost only shows it
export function OrchestratorSessionView({ workerId }: { workerId: string }) {
  const router = useRouter()
  const { nav } = useWorkspace()
  const { listen } = useNotifications()
  const now = useNow()

  const workerQuery = useCachedFetch(orchestratorWorkerKey(workerId), () =>
    fetchOrchestratorWorker(workerId)
  )
  const worker = workerQuery.data
  const threadId = worker?.threadId ?? null
  // Same key as the thread view's transcript cache
  const messagesQuery = useCachedFetch<XirynMessage[]>(
    threadId ? `thread-messages:${threadId}` : null,
    () => threadMessages(threadId!)
  )

  const refreshWorker = workerQuery.refresh
  const refreshMessages = messagesQuery.refresh
  React.useEffect(
    () =>
      listen((event) => {
        if (event.type !== "worker-updated" || event.workerId !== workerId) return
        void refreshWorker()
        void refreshMessages()
      }),
    [listen, workerId, refreshWorker, refreshMessages]
  )

  const members = React.useMemo<AgentLite[]>(
    () =>
      nav.agents.map(({ id, name, role, glyph, model, avatarUrl }) => ({
        id,
        name,
        role,
        glyph,
        model,
        avatarUrl,
      })),
    [nav.agents]
  )

  const back = React.useCallback(() => {
    if (window.history.length > 1) router.back()
    else router.push("/")
  }, [router])

  let body: React.ReactNode
  if (worker === null) {
    body = (
      <p className="mt-16 text-center text-[14px] text-[var(--ink-muted)]">
        Session not found
      </p>
    )
  } else if (worker === undefined) {
    body = workerQuery.error ? (
      <InlineError>Couldn&apos;t load this session.</InlineError>
    ) : (
      <Spinner className="mx-auto mt-16 size-5 text-[var(--ink-muted)]" />
    )
  } else if (messagesQuery.data) {
    body = (
      <Transcript
        messages={messagesQuery.data}
        members={members}
        status="ready"
        isSquad={false}
        empty={
          <p className="text-center text-[13px] text-[var(--ink-faint)]">
            No messages yet
          </p>
        }
      />
    )
  } else {
    body = messagesQuery.error ? (
      <InlineError>Couldn&apos;t load the transcript.</InlineError>
    ) : (
      <Spinner className="mx-auto mt-16 size-5 text-[var(--ink-muted)]" />
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--line)] px-4">
        <button
          type="button"
          onClick={back}
          className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--ink)]"
        >
          <ArrowLeftIcon className="size-3.5" />
          Back
        </button>
        {worker && (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <WorkerStatusIcon worker={worker} />
            <span className="truncate text-[14px] font-medium text-[var(--ink)]">
              {sessionLabel(worker)}
            </span>
            <span className="shrink-0 text-[13px] text-[var(--ink-muted)]">
              {orchestratorRoleLabel(worker.role)} · {statusLabel(worker)}
            </span>
            <span className="ml-auto shrink-0 text-[12px] text-[var(--ink-faint)] tabular-nums">
              {sessionDuration(worker, now)}
            </span>
          </div>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col">{body}</div>
    </div>
  )
}

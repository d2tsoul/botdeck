"use client"

import * as React from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { XIcon } from "lucide-react"

import {
  ActivityPanel,
  liveSessionHref,
  workerSessionHref,
  type LiveSessionView,
  type WorkerView,
} from "@/components/workbench/activity-panel"
import { FileViewer } from "@/components/workbench/file-viewer"
import { MemoryPanel } from "@/components/workbench/memory"
import {
  OrchestratorSection,
  useOrchestratorWorkers,
} from "@/components/workbench/orchestrator-section"
import { useWorkspace, type RightPanelTab } from "@/components/workspace/context"
import { cn } from "@/lib/utils"

export const RIGHT_PANEL_WIDTH = 336

export const RIGHT_PANEL_TABS = [
  { id: "activity", label: "Activity" },
  { id: "files", label: "Files" },
  { id: "memory", label: "Memory" },
] as const satisfies ReadonlyArray<{ id: RightPanelTab; label: string }>

export type RightPanelRoute = { agentId: string; threadId: string | null }

// The Activity / Files tabs belong to bot sessions only: /a/[agentId] and
// /a/[agentId]/[threadId]. Elsewhere the panel shows only the Orchestrator section.
export function parseRightPanelRoute(pathname: string | null): RightPanelRoute | null {
  if (!pathname) return null
  const segments = pathname.split("?")[0].split("/").filter(Boolean)
  if (segments[0] !== "a" || segments.length < 2 || segments.length > 3) return null
  try {
    return {
      agentId: decodeURIComponent(segments[1]),
      threadId: segments[2] ? decodeURIComponent(segments[2]) : null,
    }
  } catch {
    return null
  }
}

// Lives in the workspace layout next to <main>, so thread / bot / Chat <-> Issues
// navigation never unmounts the <aside> nor resets ActivityPanel / FileViewer.
// Orchestrator sessions show on every route while any exist.
export const PersistentRightPanel = React.memo(function PersistentRightPanel() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const router = useRouter()
  const {
    nav,
    rightPanelOpen,
    setRightPanelOpen,
    rightPanelTab,
    setRightPanelTab,
    activeThreadFiles,
    refreshWorkersKey,
  } = useWorkspace()

  const route = parseRightPanelRoute(pathname)
  const agentId =
    route && nav.agents.some((agent) => agent.id === route.agentId) ? route.agentId : null
  const threadId = route?.threadId ?? null
  const activeWorkerId = agentId ? searchParams.get("worker") : null
  const activeSessionId = agentId && !activeWorkerId ? searchParams.get("session") : null
  const activeTaskId = activeSessionId ? searchParams.get("task") : null

  const selectWorker = React.useCallback(
    (worker: WorkerView) => {
      React.startTransition(() => router.push(workerSessionHref(worker)))
    },
    [router]
  )
  const selectLiveSession = React.useCallback(
    (session: LiveSessionView) => {
      if (!agentId) return
      React.startTransition(() => router.push(liveSessionHref(agentId, session)))
    },
    [agentId, router]
  )
  const close = React.useCallback(() => setRightPanelOpen(false), [setRightPanelOpen])
  const { data: orchestratorWorkers } = useOrchestratorWorkers()
  const orchestrator = orchestratorWorkers?.length ? (
    <OrchestratorSection workers={orchestratorWorkers} />
  ) : null

  if (!rightPanelOpen || (!route && !orchestrator)) return null

  return (
    <aside
      aria-label="Right panel"
      data-slot="persistent-right-panel"
      style={{ width: RIGHT_PANEL_WIDTH }}
      className="hidden h-full min-h-0 min-w-0 shrink-0 flex-col overflow-hidden border-l border-border bg-background md:flex"
    >
      {/* One <aside> for every route, so the Orchestrator section never remounts */}
      {route && (
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 px-3">
          <div
            role="group"
            aria-label="Panel"
            className="inline-flex shrink-0 gap-0.5 rounded-full bg-muted p-0.5 whitespace-nowrap"
          >
            {RIGHT_PANEL_TABS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-current={rightPanelTab === option.id ? "true" : undefined}
                onClick={() => setRightPanelTab(option.id)}
                className="h-7 cursor-pointer rounded-full px-3 text-[13px] text-muted-foreground transition-colors duration-150 hover:text-foreground aria-[current]:bg-background aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:shadow-xs"
              >
                {option.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="Close panel"
            title="Close panel"
            onClick={close}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-secondary text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </div>
      )}
      {orchestrator && (
        <div
          className={cn(
            "min-h-0 min-w-0 shrink-0 overflow-x-hidden overflow-y-auto",
            route ? "max-h-[45%]" : "flex-1 pt-3",
            route && rightPanelTab !== "activity" && "hidden"
          )}
        >
          {orchestrator}
        </div>
      )}
      {/* Both tabs stay mounted so open files and worker polling survive switches */}
      {route && (
        <>
          <div
            className={cn(
              "min-h-0 min-w-0 flex-1",
              rightPanelTab !== "activity" && "hidden"
            )}
          >
            <ActivityPanel
              agentId={agentId}
              activeThreadId={threadId}
              activeWorkerId={activeWorkerId}
              activeSessionId={activeSessionId}
              activeTaskId={activeTaskId}
              refreshKey={refreshWorkersKey}
              onSelectWorker={selectWorker}
              onSelectLiveSession={selectLiveSession}
            />
          </div>
          <div
            className={cn(
              "min-h-0 min-w-0 flex-1 overflow-hidden",
              rightPanelTab !== "files" && "hidden"
            )}
          >
            <FileViewer threadFiles={activeThreadFiles} />
          </div>
          <div
            className={cn(
              "min-h-0 min-w-0 flex-1 overflow-hidden",
              rightPanelTab !== "memory" && "hidden"
            )}
          >
            {agentId && <MemoryPanel agentId={agentId} refreshKey={refreshWorkersKey} />}
          </div>
        </>
      )}
    </aside>
  )
})

"use client"

import * as React from "react"

import type { ThreadFileView } from "@/components/workbench/file-viewer"
import { useStableValue } from "@/lib/client-cache"
import type { AgentTemplate } from "@/lib/templates"
import type { Navigation, NavAgent, NavSquad, SystemStatus } from "@/queries/workspace"

// Kept here so components importing the dialog API find templates alongside it
export { agentTemplates, type AgentTemplate } from "@/lib/templates"

type DialogState =
  | { kind: "agent"; agent?: NavAgent; template?: AgentTemplate }
  | { kind: "squad"; squad?: NavSquad }
  | { kind: "palette" }
  | { kind: "plans" }
  | null

export type RightPanelTab = "activity" | "files" | "memory"

type WorkspaceContextValue = {
  nav: Navigation
  status: SystemStatus
  dialog: DialogState
  openAgentDialog: (options?: { agent?: NavAgent; template?: AgentTemplate }) => void
  openSquadDialog: (options?: { squad?: NavSquad }) => void
  openPalette: () => void
  openPlansDialog: () => void
  closeDialog: () => void
  mobileNavOpen: boolean
  setMobileNavOpen: (open: boolean) => void
  // Persistent shell state for the Right Panel (survives route changes)
  rightPanelOpen: boolean
  setRightPanelOpen: (open: boolean) => void
  rightPanelTab: RightPanelTab
  setRightPanelTab: (tab: RightPanelTab) => void
  activeThreadFiles: ThreadFileView[]
  setActiveThreadFiles: (files: ThreadFileView[]) => void
  refreshWorkersKey: number
  bumpWorkersRefresh: () => void
}

/* ───────────── Right Panel open state (xiryn_workbench) ───────────── */

export const WORKBENCH_COOKIE = "xiryn_workbench"
const panelListeners = new Set<() => void>()

function readRightPanelOpen(): boolean {
  const cookie = document.cookie.match(/(?:^|;\s*)xiryn_workbench=([^;]*)/)?.[1]
  let stored = cookie
  try {
    stored ??= window.localStorage.getItem(WORKBENCH_COOKIE) ?? undefined
  } catch {
    // Storage blocked: cookie (or the default) decides
  }
  return stored !== "closed"
}

function writeRightPanelOpen(open: boolean) {
  const value = open ? "open" : "closed"
  document.cookie = `${WORKBENCH_COOKIE}=${value}; path=/; max-age=31536000; samesite=lax`
  try {
    window.localStorage.setItem(WORKBENCH_COOKIE, value)
  } catch {
    // Storage blocked: the cookie still persists it
  }
  panelListeners.forEach((listener) => listener())
}

function subscribeRightPanel(listener: () => void) {
  panelListeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    panelListeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

const WorkspaceContext = React.createContext<WorkspaceContextValue | null>(null)

export function useWorkspace() {
  const value = React.useContext(WorkspaceContext)
  if (!value) throw new Error("useWorkspace must be used inside <WorkspaceProvider>")
  return value
}

export function WorkspaceProvider({
  nav: navProp,
  status: statusProp,
  children,
}: {
  nav: Navigation
  status: SystemStatus
  children: React.ReactNode
}) {
  const [dialog, setDialog] = React.useState<DialogState>(null)
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false)
  const [rightPanelTab, setRightPanelTab] = React.useState<RightPanelTab>("activity")
  const [activeThreadFiles, setActiveThreadFiles] = React.useState<ThreadFileView[]>([])
  const [refreshWorkersKey, setRefreshWorkersKey] = React.useState(0)
  const rightPanelOpen = React.useSyncExternalStore(
    subscribeRightPanel,
    readRightPanelOpen,
    () => true
  )

  // Layout payloads that didn't actually change keep their exact references,
  // so the memoized Sidebar never re-renders for a no-op RSC refresh
  const nav = useStableValue(navProp)
  const status = useStableValue(statusProp)

  const actions = React.useMemo(
    () => ({
      openAgentDialog: (options?: { agent?: NavAgent; template?: AgentTemplate }) =>
        setDialog({ kind: "agent", ...options }),
      openSquadDialog: (options?: { squad?: NavSquad }) =>
        setDialog({ kind: "squad", ...options }),
      openPalette: () => setDialog({ kind: "palette" }),
      openPlansDialog: () => setDialog({ kind: "plans" }),
      closeDialog: () => setDialog(null),
      setRightPanelOpen: writeRightPanelOpen,
      bumpWorkersRefresh: () => setRefreshWorkersKey((key) => key + 1),
    }),
    []
  )

  const value = React.useMemo<WorkspaceContextValue>(
    () => ({
      ...actions,
      nav,
      status,
      dialog,
      mobileNavOpen,
      setMobileNavOpen,
      rightPanelOpen,
      rightPanelTab,
      setRightPanelTab,
      activeThreadFiles,
      setActiveThreadFiles,
      refreshWorkersKey,
    }),
    [
      actions,
      nav,
      status,
      dialog,
      mobileNavOpen,
      rightPanelOpen,
      rightPanelTab,
      activeThreadFiles,
      refreshWorkersKey,
    ]
  )

  return <WorkspaceContext value={value}>{children}</WorkspaceContext>
}

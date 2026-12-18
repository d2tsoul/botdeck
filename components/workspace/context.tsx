"use client"

import * as React from "react"

import type { RoomDialogMode } from "@/components/dialogs/room-dialog"
import type { ThreadFileView } from "@/components/workbench/file-viewer"
import type { RelayRoom } from "@/lib/chat-relay/client"
import type { ChatRelayRoomsPayload } from "@/lib/chat-relay/invite-url"
import { stabilize, useStableValue } from "@/lib/client-cache"
import type { AgentTemplate } from "@/lib/templates"
import type { Navigation, NavAgent, NavSquad, SystemStatus } from "@/queries/workspace"

// Kept here so components importing the dialog API find templates alongside it
export { agentTemplates, type AgentTemplate } from "@/lib/templates"

export const CHAT_RELAY_UPDATED_EVENT = "ghost:chat-relay-updated"

export type RoomDialogState = { open: boolean; mode: RoomDialogMode }

type DialogState =
  | { kind: "agent"; agent?: NavAgent; template?: AgentTemplate }
  | { kind: "squad"; squad?: NavSquad }
  | { kind: "room"; mode: RoomDialogMode }
  | { kind: "palette" }
  | { kind: "plans" }
  | null

type RelayRoomsState = {
  rooms: RelayRoom[]
  connected: boolean
  configured: boolean
}

const INITIAL_RELAY_STATE: RelayRoomsState = {
  rooms: [],
  connected: false,
  configured: false,
}

async function fetchRelayRoomsPayload(): Promise<RelayRoomsState | null> {
  try {
    const response = await fetch("/api/chat-relay/rooms", { cache: "no-store" })
    if (!response.ok) return null
    const payload = (await response.json()) as Partial<ChatRelayRoomsPayload>
    return {
      rooms: Array.isArray(payload.rooms) ? payload.rooms : [],
      connected: Boolean(payload.connected),
      configured: Boolean(payload.configured),
    }
  } catch {
    // Non-blocking: keep last known relay rooms if the request fails
    return null
  }
}

export type RightPanelTab = "activity" | "files" | "memory"

type WorkspaceContextValue = {
  nav: Navigation
  status: SystemStatus
  dialog: DialogState
  roomDialog: RoomDialogState
  openAgentDialog: (options?: { agent?: NavAgent; template?: AgentTemplate }) => void
  openSquadDialog: (options?: { squad?: NavSquad }) => void
  openRoomDialog: (mode?: RoomDialogMode) => void
  openPalette: () => void
  openPlansDialog: () => void
  closeDialog: () => void
  relayRooms: RelayRoom[]
  relayConnected: boolean
  relayConfigured: boolean
  refreshRelayRooms: () => Promise<void>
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
  const [relayState, setRelayState] = React.useState<RelayRoomsState>(INITIAL_RELAY_STATE)
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false)
  const [rightPanelTab, setRightPanelTab] = React.useState<RightPanelTab>("activity")
  const [activeThreadFiles, setActiveThreadFiles] = React.useState<ThreadFileView[]>([])
  const [refreshWorkersKey, setRefreshWorkersKey] = React.useState(0)
  const mountedRef = React.useRef(true)
  const relayReqSeqRef = React.useRef(0)
  const rightPanelOpen = React.useSyncExternalStore(
    subscribeRightPanel,
    readRightPanelOpen,
    () => true
  )

  // Layout payloads that didn't actually change keep their exact references,
  // so the memoized Sidebar never re-renders for a no-op RSC refresh
  const nav = useStableValue(navProp)
  const status = useStableValue(statusProp)

  const refreshRelayRooms = React.useCallback(async () => {
    const seq = ++relayReqSeqRef.current
    const next = await fetchRelayRoomsPayload()
    if (!next || !mountedRef.current || relayReqSeqRef.current !== seq) return
    setRelayState((prev) => stabilize(prev, next))
  }, [])

  React.useEffect(() => {
    mountedRef.current = true
    const load = () => {
      const seq = ++relayReqSeqRef.current
      void fetchRelayRoomsPayload().then((next) => {
        if (!next || !mountedRef.current || relayReqSeqRef.current !== seq) return
        setRelayState((prev) => stabilize(prev, next))
      })
    }
    load()
    window.addEventListener(CHAT_RELAY_UPDATED_EVENT, load)
    return () => {
      mountedRef.current = false
      window.removeEventListener(CHAT_RELAY_UPDATED_EVENT, load)
    }
  }, [])

  const roomDialog = React.useMemo<RoomDialogState>(
    () =>
      dialog?.kind === "room"
        ? { open: true, mode: dialog.mode }
        : { open: false, mode: "create" },
    [dialog]
  )

  const actions = React.useMemo(
    () => ({
      openAgentDialog: (options?: { agent?: NavAgent; template?: AgentTemplate }) =>
        setDialog({ kind: "agent", ...options }),
      openSquadDialog: (options?: { squad?: NavSquad }) =>
        setDialog({ kind: "squad", ...options }),
      openRoomDialog: (mode: RoomDialogMode = "create") =>
        setDialog({ kind: "room", mode }),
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
      roomDialog,
      relayRooms: relayState.rooms,
      relayConnected: relayState.connected,
      relayConfigured: relayState.configured,
      refreshRelayRooms,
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
      roomDialog,
      relayState,
      refreshRelayRooms,
      mobileNavOpen,
      rightPanelOpen,
      rightPanelTab,
      activeThreadFiles,
      refreshWorkersKey,
    ]
  )

  return <WorkspaceContext value={value}>{children}</WorkspaceContext>
}

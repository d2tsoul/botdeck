"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { ArrowUpCircleIcon, HashIcon, PlusIcon, SettingsIcon } from "lucide-react"

import { searchMessagesAction } from "@/actions/search"
import { Wordmark } from "@/components/brand"
import { ContextMeter } from "@/components/ghost/context-meter"
import { NowPlaying } from "@/components/ghost/now-playing"
import { SearchButton } from "@/components/ghost/search-button"
import { BotProfileAvatar } from "@/components/glyph"
import { useWorkspace } from "@/components/workspace/context"
import { MessageSearchResults } from "@/components/workspace/message-search-results"
import { toast } from "@/components/ui/toast"
import type { RelayRoom } from "@/lib/chat-relay/client"
import { UPDATE_GUIDE_URL } from "@/lib/project"
import { cn } from "@/lib/utils"
import type { MessageSearchResult } from "@/queries/search"
import type { NavAgent, Navigation } from "@/queries/workspace"

export const SIDEBAR_COLLAPSED_WIDTH = 68
export const SIDEBAR_COLLAPSE_THRESHOLD = 132
export const SIDEBAR_MIN_EXPANDED_WIDTH = 188
export const SIDEBAR_DEFAULT_WIDTH = 232
export const SIDEBAR_MAX_WIDTH = 320
// Kept for backward compatibility: the default expanded width
export const SIDEBAR_WIDTH = SIDEBAR_DEFAULT_WIDTH
export const SIDEBAR_LAYOUT_KEY = "ghost.sidebar.layout"

export type SidebarLayout = { width: number; collapsed: boolean }

// Dragging narrower than the threshold snaps to the logo-only rail; otherwise
// the width clamps between the minimum expanded width and the hard max cap
export function resolveSidebarWidth(rawWidth: number): SidebarLayout {
  if (!Number.isFinite(rawWidth) || rawWidth < SIDEBAR_COLLAPSE_THRESHOLD) {
    return { width: SIDEBAR_COLLAPSED_WIDTH, collapsed: true }
  }
  return {
    width: Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_EXPANDED_WIDTH, rawWidth)),
    collapsed: false,
  }
}

const DEFAULT_LAYOUT: SidebarLayout = { width: SIDEBAR_DEFAULT_WIDTH, collapsed: false }

// Persisted layout: `width` is always the last expanded width, so expanding
// from the rail restores it. Unknown/corrupt values fall back to the default
export function parseSidebarLayout(raw: string | null): SidebarLayout {
  if (!raw) return DEFAULT_LAYOUT
  try {
    const value = JSON.parse(raw) as Partial<SidebarLayout>
    const expanded = resolveSidebarWidth(Number(value.width))
    return {
      width: expanded.collapsed ? SIDEBAR_DEFAULT_WIDTH : expanded.width,
      collapsed: value.collapsed === true,
    }
  } catch {
    return DEFAULT_LAYOUT
  }
}

// Tiny external store so the server snapshot (default layout) and the client
// snapshot (localStorage) reconcile without a hydration mismatch
const layoutListeners = new Set<() => void>()
let layoutCache: { raw: string | null; layout: SidebarLayout } | null = null

function readStoredLayout(): SidebarLayout {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(SIDEBAR_LAYOUT_KEY)
  } catch {}
  if (!layoutCache || layoutCache.raw !== raw) {
    layoutCache = { raw, layout: parseSidebarLayout(raw) }
  }
  return layoutCache.layout
}

function writeStoredLayout(layout: SidebarLayout) {
  try {
    window.localStorage.setItem(SIDEBAR_LAYOUT_KEY, JSON.stringify(layout))
  } catch {}
  layoutCache = null
  layoutListeners.forEach((listener) => listener())
}

function subscribeLayout(listener: () => void) {
  layoutListeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    layoutListeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

function useSidebarLayout() {
  return React.useSyncExternalStore(
    subscribeLayout,
    readStoredLayout,
    () => DEFAULT_LAYOUT
  )
}

/* ───────────────────────────── helpers ──────────────────────────── */

// The grey line under a bot's name in the sidebar
export function botSubtitle(agent: Pick<NavAgent, "glyph" | "role">): string {
  return agent.role?.trim() || "Personal assistant"
}

const matches = (query: string, ...values: (string | null | undefined)[]) =>
  values.some((value) => value?.toLowerCase().includes(query))

// The search field filters bots by name or role
export function filterSidebar<A extends Pick<NavAgent, "name" | "role">>(
  agents: A[],
  rawQuery: string
): { agents: A[] } {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return { agents }
  return { agents: agents.filter((agent) => matches(query, agent.name, agent.role)) }
}

// The grey line under a shared room's name in the sidebar
export function roomSubtitle(room: Pick<RelayRoom, "members" | "bots">): string {
  const people = room.members.length
  const bots = room.bots.length
  const peopleLabel = people === 1 ? "1 person" : `${people} people`
  const botsLabel = bots === 1 ? "1 bot" : `${bots} bots`
  return `${peopleLabel} · ${botsLabel}`
}

// Filters shared rooms by name without altering filterSidebar's contract
export function filterRelayRooms<R extends Pick<RelayRoom, "name">>(
  rooms: R[],
  rawQuery: string
): R[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return rooms
  return rooms.filter((room) => matches(query, room.name))
}

function roomHref(roomId: string): string {
  return `/r/${encodeURIComponent(roomId)}`
}

function isRoomActive(pathname: string, roomId: string): boolean {
  return pathname === `/r/${roomId}` || pathname === roomHref(roomId)
}

// Resolve the active thread from the current route so ContextMeter's
// Compact action operates strictly on the open thread (null on non-thread routes)
export function resolveActiveThreadId(
  pathname: string,
  nav: Pick<Navigation, "agents" | "squads">
): string | null {
  const agentThread = pathname.match(/^\/a\/([^/]+)\/([^/]+)/)
  if (agentThread) return decodeURIComponent(agentThread[2])

  const squadThread = pathname.match(/^\/s\/([^/]+)\/([^/]+)/)
  if (squadThread) return decodeURIComponent(squadThread[2])

  const agentRoot = pathname.match(/^\/a\/([^/]+)\/?$/)
  if (agentRoot) {
    const id = decodeURIComponent(agentRoot[1])
    return nav.agents.find((a) => a.id === id)?.latestThreadId ?? null
  }

  const squadRoot = pathname.match(/^\/s\/([^/]+)\/?$/)
  if (squadRoot) {
    const id = decodeURIComponent(squadRoot[1])
    return nav.squads.find((s) => s.id === id)?.latestThreadId ?? null
  }

  return null
}

// Inside the macOS Electron shell the native traffic lights sit over the
// sidebar's top-left corner (hiddenInset, 14/14), so its header leaves room
const subscribeNever = () => () => {}
export function useMacElectron() {
  return React.useSyncExternalStore(
    subscribeNever,
    () => /Electron/.test(navigator.userAgent) && /Mac/.test(navigator.platform),
    () => false
  )
}

/* ───────────────────────────── pieces ───────────────────────────── */

// Memoized: with a stabilized nav, unchanged bots keep their props and skip re-rendering
const BotRow = React.memo(function BotRow({
  agent,
  active,
  onSelect,
  onEdit,
}: {
  agent: NavAgent
  active: boolean
  onSelect: (agentId: string) => void
  onEdit: (agent: NavAgent) => void
}) {
  const router = useRouter()
  const href = `/a/${agent.id}`
  // Warm the route on intent so switching bots is instant
  const prefetch = () => router.prefetch(href)
  return (
    <Link
      href={href}
      prefetch={true}
      onClick={() => onSelect(agent.id)}
      // Double-click opens the bot's settings; the first click already navigated
      onDoubleClick={() => onEdit(agent)}
      // Keep a double-click from selecting the bot's name
      onMouseDown={(e) => {
        if (e.detail > 1) e.preventDefault()
      }}
      onMouseEnter={prefetch}
      onFocus={prefetch}
      aria-current={active ? "page" : undefined}
      data-testid="bot-item"
      className="gh-row transition-colors duration-150 motion-reduce:transition-none"
    >
      <BotProfileAvatar
        name={agent.name}
        glyph={agent.glyph}
        avatarUrl={agent.avatarUrl}
      />
      <span className="gh-row-text flex-1">
        <span className="gh-row-title truncate">{agent.name}</span>
        <span className="gh-row-sub truncate">{botSubtitle(agent)}</span>
      </span>
      {(agent.busy || agent.workingCount > 0) && (
        <span
          title={
            agent.workingCount > 0
              ? `${agent.workingCount} active worker${agent.workingCount === 1 ? "" : "s"}`
              : "Working"
          }
          className="size-1.5 shrink-0 animate-pulse-dot rounded-full bg-[var(--ink-icon)] text-[var(--ink-icon)]"
        />
      )}
    </Link>
  )
})

// Collapsed rail: just the bot's logo, centered, with a pill when active
const RailBot = React.memo(function RailBot({
  agent,
  active,
  onSelect,
}: {
  agent: NavAgent
  active: boolean
  onSelect: (agentId: string) => void
}) {
  const router = useRouter()
  const href = `/a/${agent.id}`
  const prefetch = () => router.prefetch(href)
  const busy = agent.busy || agent.workingCount > 0
  return (
    <Link
      href={href}
      prefetch={true}
      onClick={() => onSelect(agent.id)}
      onMouseEnter={prefetch}
      onFocus={prefetch}
      aria-label={agent.name}
      title={agent.name}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative mx-auto flex size-11 shrink-0 items-center justify-center rounded-[12px] transition-colors duration-150 hover:bg-[#222226] motion-reduce:transition-none",
        active && "bg-[#222226]"
      )}
    >
      <BotProfileAvatar
        name={agent.name}
        glyph={agent.glyph}
        avatarUrl={agent.avatarUrl}
      />
      {busy && (
        <span
          aria-hidden
          className="absolute top-1 right-1 size-1.5 animate-pulse-dot rounded-full bg-[var(--ink-icon)] text-[var(--ink-icon)]"
        />
      )}
    </Link>
  )
})

const RoomRow = React.memo(function RoomRow({
  room,
  active,
  live,
  onSelect,
}: {
  room: RelayRoom
  active: boolean
  live: boolean
  onSelect?: () => void
}) {
  const router = useRouter()
  const href = roomHref(room.id)
  const prefetch = () => router.prefetch(href)
  return (
    <Link
      href={href}
      prefetch={true}
      onClick={onSelect}
      onMouseEnter={prefetch}
      onFocus={prefetch}
      aria-current={active ? "page" : undefined}
      data-testid="room-item"
      className="gh-row transition-colors duration-150 motion-reduce:transition-none"
    >
      <span className="gh-avatar" aria-hidden>
        <HashIcon className="size-4 text-[var(--ink-icon)]" />
      </span>
      <span className="gh-row-text flex-1">
        <span className="gh-row-title truncate">{room.name}</span>
        <span className="gh-row-sub truncate">{roomSubtitle(room)}</span>
      </span>
      {live && (
        <span
          title="Relay connected"
          aria-label="Relay connected"
          className="size-1.5 shrink-0 rounded-full bg-[var(--up)]"
        />
      )}
    </Link>
  )
})

const RailRoom = React.memo(function RailRoom({
  room,
  active,
  live,
  onSelect,
}: {
  room: RelayRoom
  active: boolean
  live: boolean
  onSelect?: () => void
}) {
  const router = useRouter()
  const href = roomHref(room.id)
  const prefetch = () => router.prefetch(href)
  const initial = room.name.trim().charAt(0).toUpperCase()
  return (
    <Link
      href={href}
      prefetch={true}
      onClick={onSelect}
      onMouseEnter={prefetch}
      onFocus={prefetch}
      aria-label={room.name}
      title={`${room.name} · ${roomSubtitle(room)}`}
      aria-current={active ? "page" : undefined}
      data-testid="rail-room-item"
      className={cn(
        "relative mx-auto flex size-11 shrink-0 items-center justify-center rounded-[12px] transition-colors duration-150 hover:bg-[#222226] motion-reduce:transition-none",
        active && "bg-[#222226]"
      )}
    >
      <span className="gh-avatar text-[12px]" aria-hidden>
        {initial ? (
          <span className="flex items-center gap-0.5">
            <HashIcon className="size-3 text-[var(--ink-muted)]" />
            <span>{initial}</span>
          </span>
        ) : (
          <HashIcon className="size-4 text-[var(--ink-icon)]" />
        )}
      </span>
      {live && (
        <span
          aria-hidden
          className="absolute top-1 right-1 size-1.5 rounded-full bg-[var(--up)]"
        />
      )}
    </Link>
  )
})

function ResizeHandle({
  dragging,
  onPointerDown,
  onDoubleClick,
}: {
  dragging: boolean
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
  onDoubleClick: () => void
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      title="Drag to resize, double-click to collapse"
      data-dragging={dragging ? "" : undefined}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      className="group absolute inset-y-0 right-0 z-10 w-[6px] cursor-col-resize touch-none"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-[2px] bg-transparent transition-colors duration-150 group-hover:bg-[#2B2B2E] group-data-[dragging]:bg-[#2B2B2E] motion-reduce:transition-none"
      />
    </div>
  )
}

type SidebarUpdate = {
  available: boolean
  latestVersion: string | null
  dmgUrl: string | null
  releaseUrl: string | null
}

type UpdateProgress = {
  phase: "downloading" | "installing" | "relaunching" | "downloaded"
  percent: number
}

type UpdaterBridge = {
  installUpdate?: (dmgUrl: string, version: string) => Promise<unknown>
  onUpdateProgress?: (callback: (payload: UpdateProgress) => void) => () => void
}

const UPDATE_CHECK_INTERVAL_MS = 5 * 60_000

function updaterBridge(): UpdaterBridge | undefined {
  return (window as unknown as { botdeckDesktop?: UpdaterBridge }).botdeckDesktop
}

// Asks /api/updates on mount, every 5 minutes and whenever the window regains
// focus (the server caches for 60s, so this never hits GitHub rate limits)
function useUpdateCheck() {
  const [update, setUpdate] = React.useState<SidebarUpdate | null>(null)
  React.useEffect(() => {
    let cancelled = false
    const check = async () => {
      try {
        const response = await fetch("/api/updates", { cache: "no-store" })
        if (!response.ok) return
        const info = (await response.json()) as SidebarUpdate
        if (!cancelled) setUpdate(info)
      } catch {
        // Offline: keep whatever we knew
      }
    }
    void check()
    const timer = window.setInterval(check, UPDATE_CHECK_INTERVAL_MS)
    const onFocus = () => void check()
    const onVisibility = () => {
      if (document.visibilityState === "visible") void check()
    }
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [])
  return update
}

export function updateButtonLabel(progress: UpdateProgress | null): string {
  if (!progress || progress.phase === "downloaded") return "Update"
  if (progress.phase === "downloading") return `Updating ${progress.percent}%`
  return "Installing\u2026"
}

// Downloads, swaps /Applications/Ghost.app and relaunches in Electron; opens the
// release page in a plain browser. Shared by the expanded and rail buttons so
// download progress survives collapsing the sidebar.
function useUpdateInstaller(update: SidebarUpdate | null) {
  const [progress, setProgress] = React.useState<UpdateProgress | null>(null)
  const busy = progress !== null && progress.phase !== "downloaded"

  React.useEffect(() => updaterBridge()?.onUpdateProgress?.(setProgress), [])

  const install = async () => {
    if (busy || !update?.available) return
    const bridge = updaterBridge()
    if (bridge?.installUpdate && update.dmgUrl) {
      setProgress({ phase: "downloading", percent: 0 })
      try {
        await bridge.installUpdate(update.dmgUrl, update.latestVersion ?? "")
      } catch (error) {
        setProgress(null)
        toast.add({
          type: "error",
          title: "Couldn't update Ghost",
          description: error instanceof Error ? error.message : String(error),
        })
      }
      return
    }
    const url = update.releaseUrl ?? UPDATE_GUIDE_URL
    window.open(url, "_blank", "noopener,noreferrer")
  }

  return { progress, busy, install }
}

type UpdateInstaller = ReturnType<typeof useUpdateInstaller>

// Prominent blue button shown only when a newer release is out
function UpdateButton({
  update,
  installer,
  rail = false,
}: {
  update: SidebarUpdate | null
  installer: UpdateInstaller
  rail?: boolean
}) {
  if (!update?.available) return null
  const { progress, busy, install } = installer
  const title = update.latestVersion ? `Update to v${update.latestVersion}` : "Update"

  if (rail) {
    return (
      <button
        type="button"
        data-slot="sidebar-update-rail"
        title={title}
        aria-label={busy ? updateButtonLabel(progress) : title}
        aria-busy={busy || undefined}
        disabled={busy}
        onClick={install}
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-[#2563EB] text-white shadow-sm transition-colors hover:bg-[#1D4ED8] active:bg-[#1E40AF] disabled:cursor-default disabled:opacity-75"
      >
        <ArrowUpCircleIcon
          aria-hidden
          className={cn("size-4", busy && "animate-pulse")}
        />
      </button>
    )
  }

  return (
    <button
      type="button"
      data-slot="sidebar-update"
      title={title}
      aria-busy={busy || undefined}
      disabled={busy}
      onClick={install}
      className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[10px] bg-[#2563EB] px-3 text-[12px] font-medium text-white tabular-nums shadow-sm transition-colors hover:bg-[#1D4ED8] active:bg-[#1E40AF] disabled:cursor-default disabled:opacity-75"
    >
      <ArrowUpCircleIcon aria-hidden className="size-4 shrink-0" />
      <span>{updateButtonLabel(progress)}</span>
      {update.latestVersion && !busy && (
        <span className="rounded-full bg-white/20 px-1.5 text-[10px] leading-4">
          v{update.latestVersion}
        </span>
      )}
    </button>
  )
}

export const Sidebar = React.memo(function Sidebar({
  onNavigate,
}: {
  onNavigate?: () => void
}) {
  const {
    nav,
    status,
    relayRooms,
    relayConnected,
    openAgentDialog,
    openRoomDialog,
    openPlansDialog,
  } = useWorkspace()
  const update = useUpdateCheck()
  const updateInstaller = useUpdateInstaller(update)
  const pathname = usePathname()
  const macElectron = useMacElectron()
  const inSheet = onNavigate !== undefined
  const activeThreadId = resolveActiveThreadId(pathname, nav)

  const headerRef = React.useRef<HTMLDivElement>(null)
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [searchWidth, setSearchWidth] = React.useState(0)
  const [messageSearch, setMessageSearch] = React.useState<{
    query: string
    results: MessageSearchResult[]
  }>({ query: "", results: [] })
  const searchSeqRef = React.useRef(0)
  const openSearch = (next: boolean) => {
    if (next) setSearchWidth((headerRef.current?.clientWidth ?? 208) - 16)
    setSearchOpen(next)
  }

  const trimmedQuery = query.trim()
  const showMessages = trimmedQuery.length >= 2
  const searchingMessages = showMessages && messageSearch.query !== trimmedQuery
  const messageResults =
    showMessages && messageSearch.query === trimmedQuery ? messageSearch.results : []

  React.useEffect(() => {
    const seq = ++searchSeqRef.current
    if (trimmedQuery.length < 2) return
    const timer = window.setTimeout(() => {
      void searchMessagesAction(trimmedQuery)
        .then((hits) => {
          if (searchSeqRef.current !== seq) return
          setMessageSearch({ query: trimmedQuery, results: hits })
        })
        .catch(() => {
          if (searchSeqRef.current !== seq) return
          setMessageSearch({ query: trimmedQuery, results: [] })
        })
    }, 150)
    return () => window.clearTimeout(timer)
  }, [trimmedQuery])

  const handleSelectMessage = React.useCallback(() => {
    setQuery("")
    setSearchOpen(false)
    setMessageSearch({ query: "", results: [] })
    onNavigate?.()
  }, [onNavigate])

  const layout = useSidebarLayout()
  // Live width while dragging; committed to localStorage on pointerup
  const [dragWidth, setDragWidth] = React.useState<number | null>(null)
  const dragging = dragWidth !== null
  const live = dragging ? resolveSidebarWidth(dragWidth) : null
  const collapsed = !inSheet && (live ? live.collapsed : layout.collapsed)
  const width = live ? live.width : collapsed ? SIDEBAR_COLLAPSED_WIDTH : layout.width

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = width
    let latest = startWidth
    let frame = 0
    const prevUserSelect = document.body.style.userSelect
    document.body.style.userSelect = "none"
    setDragWidth(startWidth)

    const onMove = (e: PointerEvent) => {
      latest = startWidth + e.clientX - startX
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        setDragWidth(latest)
      })
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      if (frame) cancelAnimationFrame(frame)
      document.body.style.userSelect = prevUserSelect
      const next = resolveSidebarWidth(latest)
      writeStoredLayout(next.collapsed ? { width: layout.width, collapsed: true } : next)
      setDragWidth(null)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
  }

  const toggleCollapsed = () =>
    writeStoredLayout({ width: layout.width, collapsed: !layout.collapsed })

  const results = filterSidebar(nav.agents, query)
  const filteredRooms = filterRelayRooms(relayRooms, query)

  const handleOpenRoomDialog = React.useCallback(() => {
    onNavigate?.()
    openRoomDialog("create")
  }, [onNavigate, openRoomDialog])

  // 1 Agent = 1 Session: return the middle view from any open worker dialogue
  const handleSelectAgent = React.useCallback(
    (agentId: string) => {
      window.dispatchEvent(
        new CustomEvent("botdeck:return-main-session", { detail: { agentId } })
      )
      onNavigate?.()
    },
    [onNavigate]
  )
  const handleEditAgent = React.useCallback(
    (agent: NavAgent) => openAgentDialog({ agent }),
    [openAgentDialog]
  )

  const resizeHandle = !inSheet && (
    <ResizeHandle
      dragging={dragging}
      onPointerDown={startResize}
      onDoubleClick={toggleCollapsed}
    />
  )

  if (collapsed) {
    return (
      <aside
        aria-label="Sidebar"
        data-slot="ghost-sidebar"
        data-collapsed=""
        style={{ width }}
        className="gh relative flex h-full flex-col items-center gap-4 overflow-hidden bg-[var(--sidebar)] px-0 py-3"
      >
        <div
          className={cn("gh-drag flex shrink-0 justify-center", macElectron && "pt-7")}
        >
          <button
            type="button"
            aria-label="New bot"
            title="New bot"
            onClick={() => openAgentDialog()}
            className="gh-icon-btn"
          >
            <PlusIcon aria-hidden className="size-4" />
          </button>
        </div>
        <nav
          aria-label="Bots"
          className="flex min-h-0 w-full flex-1 flex-col items-center gap-1.5 overflow-x-hidden overflow-y-auto"
        >
          {nav.agents.map((agent) => (
            <RailBot
              key={agent.id}
              agent={agent}
              active={pathname.startsWith(`/a/${agent.id}`)}
              onSelect={handleSelectAgent}
            />
          ))}
          <div aria-hidden className="my-1 h-px w-6 shrink-0 bg-[var(--line)]" />
          {relayRooms.length > 0 ? (
            relayRooms.map((room) => (
              <RailRoom
                key={room.id}
                room={room}
                active={isRoomActive(pathname, room.id)}
                live={relayConnected}
                onSelect={onNavigate}
              />
            ))
          ) : (
            <button
              type="button"
              aria-label="Create or join room"
              title="Create or join room"
              onClick={handleOpenRoomDialog}
              className="mx-auto flex size-11 shrink-0 items-center justify-center rounded-[12px] text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[#222226] hover:text-[var(--ink)] motion-reduce:transition-none"
            >
              <span className="gh-avatar text-[var(--ink-muted)]" aria-hidden>
                <HashIcon className="size-4" />
              </span>
            </button>
          )}
        </nav>
        <UpdateButton update={update} installer={updateInstaller} rail />
        <Link
          href="/settings"
          data-testid="settings-link"
          aria-label="Settings"
          title="Settings"
          className="gh-icon-btn size-8 shrink-0"
        >
          <SettingsIcon aria-hidden className="size-4" />
        </Link>
        {resizeHandle}
      </aside>
    )
  }

  return (
    <aside
      aria-label="Sidebar"
      data-slot="ghost-sidebar"
      style={inSheet ? undefined : { width }}
      className={cn(
        "gh relative flex h-full flex-col gap-6 overflow-hidden bg-[var(--sidebar)] p-3",
        inSheet && "w-full"
      )}
    >
      {/* Top chrome: drags the window; clears the macOS traffic lights */}
      <div className={cn("gh-drag shrink-0", macElectron && "pt-7")}>
        <div ref={headerRef} className="flex h-8 items-center justify-between gap-1 px-2">
          {!searchOpen && <Wordmark />}
          <div
            className={cn(
              "flex items-center gap-1 text-[var(--ink-muted)]",
              searchOpen && "flex-1 justify-end"
            )}
          >
            <SearchButton
              open={searchOpen}
              onOpenChange={openSearch}
              value={query}
              onValueChange={setQuery}
              expandedWidth={searchWidth}
              placeholder="Search bots and messages"
            />
            {!searchOpen && (
              <button
                type="button"
                aria-label="New bot"
                title="New bot"
                onClick={() => openAgentDialog()}
                className="gh-icon-btn"
              >
                <PlusIcon aria-hidden className="size-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      <nav
        aria-label="Bots"
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto"
      >
        <div className="gh-rows">
          <h2 className="gh-section-title">Bots</h2>
          {nav.agents.length === 0 ? (
            <button
              type="button"
              onClick={() => openAgentDialog()}
              className="gh-row text-[var(--ink-muted)]"
            >
              <BotProfileAvatar
                name=""
                fallback={<PlusIcon aria-hidden className="size-4" />}
              />
              New bot
            </button>
          ) : results.agents.length === 0 ? (
            <p className="gh-row-sub px-2">No bots match.</p>
          ) : (
            results.agents.map((agent) => (
              <BotRow
                key={agent.id}
                agent={agent}
                active={pathname.startsWith(`/a/${agent.id}`)}
                onSelect={handleSelectAgent}
                onEdit={handleEditAgent}
              />
            ))
          )}
        </div>
        <div className="gh-rows" data-testid="sidebar-rooms">
          <div className="mb-0.5 flex items-center justify-between gap-1 pr-1">
            <h2 className="gh-section-title pb-0">Rooms</h2>
            <button
              type="button"
              aria-label="Create or join room"
              title="Create or join room"
              onClick={handleOpenRoomDialog}
              className="gh-icon-btn size-6"
            >
              <PlusIcon aria-hidden className="size-3.5" />
            </button>
          </div>
          {relayRooms.length === 0 ? (
            <button
              type="button"
              onClick={handleOpenRoomDialog}
              className="gh-row text-[var(--ink-muted)] transition-colors duration-150 motion-reduce:transition-none"
            >
              <span className="gh-avatar" aria-hidden>
                <PlusIcon className="size-4" />
              </span>
              <span className="truncate">Create or join room</span>
            </button>
          ) : filteredRooms.length === 0 ? (
            <p className="gh-row-sub px-2">No rooms match.</p>
          ) : (
            filteredRooms.map((room) => (
              <RoomRow
                key={room.id}
                room={room}
                active={isRoomActive(pathname, room.id)}
                live={relayConnected}
                onSelect={onNavigate}
              />
            ))
          )}
        </div>
        {showMessages && (
          <MessageSearchResults
            results={messageResults}
            loading={searchingMessages}
            onSelect={handleSelectMessage}
          />
        )}
      </nav>

      <div className="flex shrink-0 flex-col gap-3">
        {/* Spotify NowPlaying card: renders null until Spotify is connected, and
            empty:hidden drops the wrapper (and its flex gap) so it takes 0px */}
        <div data-slot="sidebar-now-playing" className="w-full empty:hidden">
          <NowPlaying className="w-full" />
        </div>

        {update?.available && (
          <div className="px-2">
            <UpdateButton update={update} installer={updateInstaller} />
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-2">
          <span className="gh-status" data-state={status.ready ? "on" : "off"}>
            {status.ready ? "Connected" : "Not connected"}
          </span>
          <div className="flex items-center gap-1">
            {/* Usage ^ button + animated ContextMeter popover */}
            <ContextMeter
              threadId={activeThreadId}
              onNavigate={onNavigate}
              onOpenPlans={openPlansDialog}
            />
            <Link
              href="/settings"
              data-testid="settings-link"
              aria-label="Settings"
              title="Settings"
              onClick={onNavigate}
              className="gh-icon-btn size-7"
            >
              <SettingsIcon aria-hidden className="size-4" />
            </Link>
          </div>
        </div>
      </div>
      {resizeHandle}
    </aside>
  )
})

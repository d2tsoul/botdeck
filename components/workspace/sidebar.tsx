"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { PlusIcon, SettingsIcon } from "lucide-react"

import { Wordmark } from "@/components/brand"
import { ContextMeter } from "@/components/ghost/context-meter"
import { NowPlaying } from "@/components/ghost/now-playing"
import { SearchButton } from "@/components/ghost/search-button"
import { BotAvatar } from "@/components/glyph"
import {
  COMPANION_PET_IDS,
  getPetDisplayMeta,
  useCompanionPet,
  type CompanionPetControls,
} from "@/components/pet/desktop-pet-launcher"
import { useWorkspace } from "@/components/workspace/context"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import type { NavAgent, Navigation, NavThread } from "@/queries/workspace"

export const SIDEBAR_WIDTH = 232

/* ───────────────────────────── helpers ──────────────────────────── */

const PET_GLYPH = /^pet:[a-z0-9-]+$/

// The grey line under a bot's name in the sidebar
export function botSubtitle(agent: Pick<NavAgent, "glyph" | "role">): string {
  if (PET_GLYPH.test(agent.glyph)) return "Desktop companion"
  return agent.role?.trim() || "Personal assistant"
}

const matches = (query: string, ...values: (string | null | undefined)[]) =>
  values.some((value) => value?.toLowerCase().includes(query))

// The search field filters bots by name or role and threads by title
export function filterSidebar<
  A extends Pick<NavAgent, "name" | "role">,
  T extends Pick<NavThread, "title">,
>(agents: A[], threads: T[], rawQuery: string): { agents: A[]; threads: T[] } {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return { agents, threads: [] }
  return {
    agents: agents.filter((agent) => matches(query, agent.name, agent.role)),
    threads: threads.filter((thread) => matches(query, thread.title)),
  }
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
}: {
  agent: NavAgent
  active: boolean
  onSelect: (agentId: string) => void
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
      onMouseEnter={prefetch}
      onFocus={prefetch}
      aria-current={active ? "page" : undefined}
      className="gh-row transition-colors duration-150 motion-reduce:transition-none"
    >
      <BotAvatar name={agent.name} glyph={agent.glyph} avatarUrl={agent.avatarUrl} />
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

const POP_CLASS =
  "w-56 gap-1 rounded-[var(--radius-lg)] bg-[var(--surface)] p-2 text-[13px] text-[var(--ink)] shadow-[var(--shadow-pop)] ring-0"
const POP_ITEM =
  "flex h-8 w-full items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2 text-left text-[13px] text-[var(--ink)] transition-colors hover:bg-[var(--fill)] active:bg-[var(--fill-strong)]"

function DesktopPetRow({ pet }: { pet: CompanionPetControls }) {
  const [open, setOpen] = React.useState(false)
  return (
    <div className="flex items-center gap-2.5 px-2 py-1">
      <span className={cn("gh-row-text min-w-0 flex-1", !pet.visible && "opacity-40")}>
        <span className="gh-row-sub">On your desktop</span>
        <span className="gh-row-title truncate text-[13px] text-[var(--ink)]">
          {pet.activeMeta.name}
        </span>
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger aria-label="Switch desktop pet" className="gh-btn">
          Switch
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className={POP_CLASS}>
          <span className="gh-label px-2 pt-1 pb-0.5">Desktop pet</span>
          {COMPANION_PET_IDS.map((id) => {
            const meta = getPetDisplayMeta(id)
            const active = pet.activePetId === id
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  pet.selectPet(id)
                  setOpen(false)
                }}
                className={cn(POP_ITEM, active && "bg-[var(--fill)] font-medium")}
              >
                {meta.name}
                {active && <span className="gh-label">On desktop</span>}
              </button>
            )
          })}
          <div className="my-1 h-px bg-[var(--track)]" />
          <button
            type="button"
            role="switch"
            aria-checked={pet.visible}
            onClick={pet.toggleFloatingPet}
            className={POP_ITEM}
          >
            Show on desktop
            <span aria-hidden className="gh-toggle" aria-checked={pet.visible} />
          </button>
        </PopoverContent>
      </Popover>
    </div>
  )
}

export const Sidebar = React.memo(function Sidebar({
  onNavigate,
}: {
  onNavigate?: () => void
}) {
  const { nav, status, openAgentDialog, openPlansDialog } = useWorkspace()
  const pathname = usePathname()
  const pet = useCompanionPet({ onNavigate })
  const macElectron = useMacElectron()
  const inSheet = onNavigate !== undefined
  const activeThreadId = resolveActiveThreadId(pathname, nav)

  const headerRef = React.useRef<HTMLDivElement>(null)
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [searchWidth, setSearchWidth] = React.useState(0)
  const openSearch = (next: boolean) => {
    if (next) setSearchWidth((headerRef.current?.clientWidth ?? 208) - 16)
    setSearchOpen(next)
  }

  const results = filterSidebar(nav.agents, nav.threads, query)
  const searching = query.trim().length > 0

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

  return (
    <aside
      aria-label="Sidebar"
      data-slot="ghost-sidebar"
      className={cn(
        "gh flex h-full flex-col gap-6 overflow-hidden bg-[var(--sidebar)] p-3",
        inSheet ? "w-full" : "w-[232px]"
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
              placeholder="Search bots and threads"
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
              <span className="gh-avatar">
                <PlusIcon aria-hidden className="size-4" />
              </span>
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
              />
            ))
          )}
        </div>

        {searching && (
          <div className="gh-rows">
            <h2 className="gh-section-title">Threads</h2>
            {results.threads.length === 0 ? (
              <p className="gh-row-sub px-2">No threads match.</p>
            ) : (
              results.threads.slice(0, 12).map((thread) => (
                <Link
                  key={thread.id}
                  href={
                    thread.agentId
                      ? `/a/${thread.agentId}/${thread.id}`
                      : `/s/${thread.squadId}/${thread.id}`
                  }
                  onClick={onNavigate}
                  className="gh-row truncate"
                >
                  <span className="truncate">{thread.title || "Untitled thread"}</span>
                </Link>
              ))
            )}
          </div>
        )}
      </nav>

      <div className="flex shrink-0 flex-col gap-3">
        {/* Spotify NowPlaying card */}
        <div data-slot="sidebar-now-playing" className="empty:hidden">
          <NowPlaying />
        </div>

        <DesktopPetRow pet={pet} />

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
    </aside>
  )
})

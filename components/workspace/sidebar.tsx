"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import {
  ActivityIcon,
  AlarmClockIcon,
  ArrowUpCircleIcon,
  BellIcon,
  BellOffIcon,
  LayoutGridIcon,
  LayoutTemplateIcon,
  MailIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  StarIcon,
  SunIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react"
import { useTheme } from "next-themes"

import { deleteThread } from "@/actions/threads"
import { checkForUpdates } from "@/actions/updates"
import { LogoMark } from "@/components/brand"
import { Confirm } from "@/components/confirm"
import { useFeedbackContext } from "@/components/feedback/feedback-prompt"
import { Glyph, SquadGlyph } from "@/components/glyph"
import {
  COMPANION_PET_IDS,
  getPetDisplayMeta,
  useCompanionPet,
  type CompanionPetControls,
} from "@/components/pet/desktop-pet-launcher"
import { useWorkspace } from "@/components/workspace/context"
import { useNotifications } from "@/components/workspace/notifier"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { feedbackMailto } from "@/lib/feedback"
import { UPDATE_GUIDE_URL } from "@/lib/project"
import type { UpdateInfo } from "@/lib/updates"
import { cn } from "@/lib/utils"

export const SIDEBAR_EXPANDED_STORAGE_KEY = "botdeck.sidebar.expanded"
const SIDEBAR_EXPANDED_EVENT = "botdeck:sidebar-expanded"

// What the server last knew, then what GitHub says now: asked once each
// time the page loads, so a new push shows up on the next reload
function useUpdates(initial: UpdateInfo | null) {
  const [fetched, setFetched] = React.useState<UpdateInfo | null | undefined>()
  React.useEffect(() => {
    checkForUpdates()
      .then(setFetched)
      .catch(() => {})
  }, [])
  return fetched === undefined ? initial : fetched
}

function readSidebarExpanded(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_EXPANDED_STORAGE_KEY) !== "false"
  } catch {
    return true
  }
}

function subscribeSidebarExpanded(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SIDEBAR_EXPANDED_STORAGE_KEY) onChange()
  }
  window.addEventListener(SIDEBAR_EXPANDED_EVENT, onChange)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(SIDEBAR_EXPANDED_EVENT, onChange)
    window.removeEventListener("storage", onStorage)
  }
}

// Rail ↔ drawer preference, persisted in localStorage; expanded by default
function useSidebarExpanded() {
  const expanded = React.useSyncExternalStore(
    subscribeSidebarExpanded,
    readSidebarExpanded,
    () => true
  )
  const setExpanded = React.useCallback((next: boolean) => {
    try {
      window.localStorage.setItem(SIDEBAR_EXPANDED_STORAGE_KEY, String(next))
    } catch {
      // Ignore storage quota or private browsing errors.
    }
    window.dispatchEvent(new Event(SIDEBAR_EXPANDED_EVENT))
  }, [])
  return [expanded, setExpanded] as const
}

const ICON_BUTTON_CLASS =
  "grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-[color,background-color,transform] duration-150 ease-out hover:scale-105 hover:bg-accent hover:text-foreground active:scale-95 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none motion-reduce:transition-none motion-reduce:hover:scale-100"

function IconButton({
  label,
  side = "top",
  className,
  children,
  ...props
}: React.ComponentProps<"button"> & {
  label: string
  side?: "top" | "right" | "bottom"
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        className={cn(ICON_BUTTON_CLASS, className)}
        {...props}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  )
}

function PetPortrait({
  pet,
  className,
  badgeClassName,
}: {
  pet: CompanionPetControls
  className?: string
  badgeClassName?: string
}) {
  return (
    <span className={cn("relative inline-block shrink-0", className)}>
      <span className="block size-full overflow-hidden rounded-[30%] bg-muted ring-1 ring-black/10 ring-inset dark:ring-white/10">
        {/* eslint-disable-next-line @next/next/no-img-element -- static pet portrait */}
        <img
          key={pet.activeMeta.id}
          src={pet.activeMeta.avatarUrl}
          alt={pet.activeMeta.name}
          draggable={false}
          className="size-full animate-panel-enter object-cover"
        />
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "absolute -right-0.5 -bottom-0.5 grid place-items-center rounded-full bg-amber-400 text-black ring-2 ring-surface",
          badgeClassName ?? "size-4"
        )}
      >
        <StarIcon className="size-2.5 fill-current" />
      </span>
    </span>
  )
}

function PetSwitcher({ pet }: { pet: CompanionPetControls }) {
  return (
    <div
      role="radiogroup"
      aria-label="Choose companion"
      className="inline-flex items-center rounded-full bg-muted p-0.5"
    >
      {COMPANION_PET_IDS.map((id) => {
        const active = pet.activePetId === id
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => pet.selectPet(id)}
            className={cn(
              "h-6 rounded-full px-2.5 text-[11.5px] font-medium transition-[color,background-color] duration-150 motion-reduce:transition-none",
              active
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {getPetDisplayMeta(id).name}
          </button>
        )
      })}
    </div>
  )
}

function FloatingPetToggle({
  pet,
  side = "top",
}: {
  pet: CompanionPetControls
  side?: "top" | "right"
}) {
  const label = pet.visible
    ? `Hide floating ${pet.activeMeta.name}`
    : `Show floating ${pet.activeMeta.name}`
  return (
    <IconButton
      label={label}
      side={side}
      aria-pressed={pet.visible}
      onClick={pet.toggleFloatingPet}
      className={cn(
        pet.visible &&
          "bg-sky-500/15 text-sky-500 ring-1 ring-sky-500/30 hover:bg-sky-500/20 hover:text-sky-500 dark:text-sky-400"
      )}
    >
      <SparklesIcon className="size-4" />
    </IconButton>
  )
}

function BotRow({
  href,
  active,
  icon,
  title,
  subtitle,
  busy,
  onNavigate,
}: {
  href: string
  active: boolean
  icon: React.ReactNode
  title: string
  subtitle?: string | null
  busy?: boolean
  onNavigate?: () => void
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group flex items-center gap-3 rounded-2xl px-2.5 py-2 transition-colors duration-150 motion-reduce:transition-none",
        active
          ? "bg-[#ececf0] text-foreground dark:bg-[#232328]"
          : "text-foreground/85 hover:bg-accent/70 hover:text-foreground"
      )}
    >
      <span className="shrink-0 transition-transform duration-200 ease-out group-hover:scale-105 motion-reduce:transition-none">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-[13.5px] font-semibold">{title}</span>
        {subtitle && (
          <span className="truncate text-[12px] text-muted-foreground">{subtitle}</span>
        )}
      </span>
      {busy && (
        <span
          title="Working"
          className="size-1.5 shrink-0 animate-pulse-dot rounded-full bg-rigel text-rigel"
        />
      )}
    </Link>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="px-2.5 pt-4 pb-1 text-[12px] font-medium text-muted-foreground">
      {children}
    </h2>
  )
}

const MENU_ITEM_CLASS =
  "flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] text-foreground/90 transition-colors hover:bg-accent hover:text-foreground"

function StatusRow({
  on,
  warn,
  children,
}: {
  on: boolean
  warn?: boolean
  children: React.ReactNode
}) {
  return (
    <li className="flex items-center gap-2">
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          on ? "bg-ok" : warn ? "bg-betelgeuse" : "bg-faint/60"
        )}
      />
      <span className="truncate">{children}</span>
    </li>
  )
}

// The single home for every utility: pages, feedback, theme, alerts and the
// live system status that used to live in the bottom status bar
function WorkspaceMenu({
  pet,
  compact,
  onNavigate,
}: {
  pet: CompanionPetControls
  compact: boolean
  onNavigate?: () => void
}) {
  const { status, openSquadDialog } = useWorkspace()
  const pathname = usePathname()
  const { resolvedTheme, setTheme } = useTheme()
  const updates = useUpdates(status.updates)
  const feedback = useFeedbackContext()
  const alerts = useNotifications()
  const [open, setOpen] = React.useState(false)
  const close = () => setOpen(false)
  const navigate = () => {
    close()
    onNavigate?.()
  }

  const links = [
    { href: "/templates", label: "Templates", icon: LayoutTemplateIcon },
    { href: "/routines", label: "Routines", icon: AlarmClockIcon },
    { href: "/usage", label: "Usage", icon: ActivityIcon },
    { href: "/settings", label: "Settings", icon: SettingsIcon },
  ] as const

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Workspace menu"
        title={status.ready ? "BotDeck · all systems ready" : "BotDeck · setup incomplete"}
        className={cn(
          "relative flex shrink-0 items-center gap-2 rounded-full transition-[background-color,transform] duration-150 hover:bg-accent active:scale-95 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none motion-reduce:transition-none",
          compact ? "size-10 justify-center" : "h-9 min-w-0 flex-1 pr-2.5 pl-1"
        )}
      >
        <span className="relative grid size-8 shrink-0 place-items-center rounded-full bg-muted">
          {compact ? (
            /* eslint-disable-next-line @next/next/no-img-element -- static pet portrait */
            <img
              src={pet.activeMeta.avatarUrl}
              alt=""
              draggable={false}
              className="size-full rounded-full object-cover"
            />
          ) : (
            <LogoMark className="size-[18px]" />
          )}
          <span
            aria-hidden="true"
            className={cn(
              "absolute -right-px -bottom-px size-2.5 rounded-full ring-2 ring-surface",
              status.ready ? "bg-ok" : "bg-warn"
            )}
          />
        </span>
        {!compact && (
          <span className="truncate text-[13px] font-semibold">BotDeck</span>
        )}
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-64 gap-1 rounded-2xl p-1.5">
        <div className="flex items-center gap-2 px-2 pt-1 pb-1.5">
          <LogoMark className="size-4" />
          <span className="text-[13px] font-semibold">BotDeck</span>
          {updates?.available ? (
            <a
              href={UPDATE_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Update available"
              title={
                updates.behind
                  ? `${updates.behind} new commit${updates.behind === 1 ? "" : "s"} on GitHub — see how to update`
                  : `BotDeck ${updates.latestVersion} is out — see how to update`
              }
              className="ml-auto flex items-center gap-1 rounded-full bg-betelgeuse-soft px-1.5 py-px text-[10.5px] text-betelgeuse hover:bg-betelgeuse/20"
            >
              <ArrowUpCircleIcon className="size-2.5" />
              update
            </a>
          ) : (
            <span className="ml-auto text-[10.5px] text-muted-foreground">
              v{status.version}
            </span>
          )}
        </div>

        {links.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`)
          return (
            <Link
              key={href}
              href={href}
              onClick={navigate}
              aria-current={active ? "page" : undefined}
              className={cn(MENU_ITEM_CLASS, active && "bg-accent")}
            >
              <Icon className="size-4 text-muted-foreground" />
              {label}
              {href === "/settings" && !status.ready && (
                <span
                  title="Setup incomplete"
                  className="ml-auto size-1.5 rounded-full bg-betelgeuse"
                />
              )}
            </Link>
          )
        })}
        <button
          type="button"
          className={MENU_ITEM_CLASS}
          onClick={() => {
            close()
            openSquadDialog()
          }}
        >
          <UsersIcon className="size-4 text-muted-foreground" />
          New squad
        </button>
        <a href={feedbackMailto(feedback)} onClick={close} className={MENU_ITEM_CLASS}>
          <MailIcon className="size-4 text-muted-foreground" />
          Feedback
        </a>
        <button
          type="button"
          className={MENU_ITEM_CLASS}
          onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
        >
          <SunIcon className="hidden size-4 text-muted-foreground dark:block" />
          <MoonIcon className="size-4 text-muted-foreground dark:hidden" />
          <span className="hidden dark:inline">Light theme</span>
          <span className="dark:hidden">Dark theme</span>
        </button>
        <button type="button" className={MENU_ITEM_CLASS} onClick={alerts.toggle}>
          {alerts.enabled ? (
            <BellIcon className="size-4 text-muted-foreground" />
          ) : (
            <BellOffIcon className="size-4 text-muted-foreground" />
          )}
          {alerts.enabled ? "Alerts on" : "Alerts off"}
        </button>
        <button
          type="button"
          aria-pressed={pet.visible}
          className={MENU_ITEM_CLASS}
          onClick={pet.toggleFloatingPet}
        >
          <SparklesIcon
            className={cn("size-4", pet.visible ? "text-sky-500" : "text-muted-foreground")}
          />
          {pet.visible ? "Hide" : "Show"} floating {pet.activeMeta.name}
        </button>
        {compact && (
          <div className="flex justify-center px-2 py-1">
            <PetSwitcher pet={pet} />
          </div>
        )}

        <div className="mt-1 border-t border-border px-2 pt-2 pb-1">
          <p className="pb-1.5 text-[11px] font-medium text-muted-foreground">
            System status
          </p>
          <ul className="flex flex-col gap-1 text-[12px] text-foreground/85">
            <StatusRow on>local · {status.host ?? "localhost"}</StatusRow>
            <StatusRow on={!!status.defaultModel} warn>
              {status.defaultModel ?? "no model configured"}
            </StatusRow>
            <StatusRow on={status.workstation}>
              workstations{" "}
              {status.docker === "ready" ? "on" : status.workstation ? "idle" : "off"}
            </StatusRow>
            <StatusRow on={status.web}>web {status.web ? "on" : "off"}</StatusRow>
            {status.running.length > 0 && (
              <StatusRow on>{status.running.length} running</StatusRow>
            )}
            <li className="truncate pt-0.5 text-[11px] text-faint">
              node {status.node.replace(/^v/, "")} · sqlite
            </li>
          </ul>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { nav, openAgentDialog, openPalette } = useWorkspace()
  const pathname = usePathname()
  const router = useRouter()
  const pet = useCompanionPet({ onNavigate })
  const [storedExpanded, setExpanded] = useSidebarExpanded()
  // The mobile sheet (which passes onNavigate) always shows the full drawer
  const inSheet = onNavigate !== undefined
  const expanded = inSheet || storedExpanded

  const agentHref = (agent: (typeof nav.agents)[number]) =>
    agent.latestThreadId ? `/a/${agent.id}/${agent.latestThreadId}` : `/a/${agent.id}`

  const recent = nav.threads.slice(0, 8)
  const ownerOf = (thread: (typeof nav.threads)[number]) =>
    thread.agentId
      ? nav.agents.find((agent) => agent.id === thread.agentId)
      : nav.squads.find((squad) => squad.id === thread.squadId)

  if (!expanded) {
    return (
      <aside
        aria-label="Sidebar"
        className="flex h-full w-[68px] flex-col items-center overflow-hidden bg-surface py-3 transition-[width] duration-200 ease-out motion-reduce:transition-none"
      >
        <Tooltip>
          <TooltipTrigger
            aria-label={`Chat with ${pet.activeMeta.name}`}
            disabled={pet.openingChat}
            onClick={() => void pet.openChat()}
            className="rounded-[30%] transition-transform duration-150 hover:scale-105 active:scale-95 motion-reduce:transition-none"
          >
            <PetPortrait pet={pet} className="size-10" badgeClassName="size-3.5" />
          </TooltipTrigger>
          <TooltipContent side="right">Chat with {pet.activeMeta.name}</TooltipContent>
        </Tooltip>

        <div className="my-3 h-px w-8 bg-border" />

        <nav
          aria-label="Bots"
          className="flex min-h-0 w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto"
        >
          {nav.agents.map((agent) => {
            const active = pathname.startsWith(`/a/${agent.id}`)
            return (
              <Tooltip key={agent.id}>
                <TooltipTrigger
                  render={<Link href={agentHref(agent)} />}
                  aria-label={agent.name}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative grid size-12 shrink-0 place-items-center rounded-2xl transition-[background-color,transform] duration-150 hover:scale-105 hover:bg-accent/70 motion-reduce:transition-none motion-reduce:hover:scale-100",
                    active && "bg-accent"
                  )}
                >
                  <Glyph seed={agent.glyph} className="size-10" />
                  {agent.busy && (
                    <span className="absolute top-1 right-1 size-1.5 animate-pulse-dot rounded-full bg-rigel text-rigel" />
                  )}
                </TooltipTrigger>
                <TooltipContent side="right">{agent.name}</TooltipContent>
              </Tooltip>
            )
          })}
        </nav>

        <div className="flex flex-col items-center gap-1.5 pt-3">
          <IconButton label="New bot" side="right" onClick={() => openAgentDialog()}>
            <PlusIcon className="size-4" />
          </IconButton>
          <IconButton label="Expand sidebar" side="right" onClick={() => setExpanded(true)}>
            <LayoutGridIcon className="size-4" />
          </IconButton>
          <WorkspaceMenu pet={pet} compact onNavigate={onNavigate} />
        </div>
      </aside>
    )
  }

  return (
    <aside
      aria-label="Sidebar"
      className={cn(
        "flex h-full flex-col overflow-hidden bg-surface transition-[width] duration-200 ease-out motion-reduce:transition-none",
        inSheet ? "w-full" : "w-[244px]"
      )}
    >
      <div className="flex h-12 shrink-0 items-center justify-end gap-1 px-3">
        <IconButton label="Search ⌘K" side="bottom" onClick={openPalette}>
          <SearchIcon className="size-4" />
        </IconButton>
        <IconButton label="New bot" side="bottom" onClick={() => openAgentDialog()}>
          <PlusIcon className="size-4" />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-4">
        <div className="flex flex-col items-center gap-1.5 pt-1 pb-2">
          <button
            type="button"
            disabled={pet.openingChat}
            onClick={() => void pet.openChat()}
            aria-label={`Chat with ${pet.activeMeta.name}`}
            title={`Chat with ${pet.activeMeta.name}`}
            className="relative rounded-[30%] transition-transform duration-150 hover:scale-105 active:scale-95 motion-reduce:transition-none"
          >
            <PetPortrait pet={pet} className="size-14" />
            {pet.openingChat && (
              <span className="absolute inset-0 grid place-items-center rounded-[30%] bg-background/60">
                <Spinner className="size-4" />
              </span>
            )}
          </button>
          <span className="text-[13.5px] font-semibold">{pet.activeMeta.name}</span>
          <PetSwitcher pet={pet} />
        </div>

        <SectionLabel>Bots</SectionLabel>
        <div className="flex flex-col gap-0.5">
          {nav.agents.length === 0 ? (
            <button
              type="button"
              onClick={() => openAgentDialog()}
              className="flex items-center gap-2 rounded-2xl px-2.5 py-2 text-left text-[13px] text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
            >
              <PlusIcon className="size-4" />
              Create your first bot
            </button>
          ) : (
            nav.agents.map((agent) => (
              <BotRow
                key={agent.id}
                href={agentHref(agent)}
                active={pathname.startsWith(`/a/${agent.id}`)}
                icon={<Glyph seed={agent.glyph} className="size-9" />}
                title={agent.name}
                subtitle={agent.role}
                busy={agent.busy}
                onNavigate={onNavigate}
              />
            ))
          )}
        </div>

        {nav.squads.length > 0 && (
          <>
            <SectionLabel>Squads</SectionLabel>
            <div className="flex flex-col gap-0.5">
              {nav.squads.map((squad) => (
                <BotRow
                  key={squad.id}
                  href={
                    squad.latestThreadId
                      ? `/s/${squad.id}/${squad.latestThreadId}`
                      : `/s/${squad.id}`
                  }
                  active={pathname.startsWith(`/s/${squad.id}`)}
                  icon={<SquadGlyph seeds={squad.glyphs} className="size-9" />}
                  title={squad.name}
                  subtitle={`${squad.agentIds.length} agent${squad.agentIds.length === 1 ? "" : "s"}`}
                  busy={squad.busy}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          </>
        )}

        {recent.length > 0 && (
          <>
            <SectionLabel>Recent</SectionLabel>
            <div className="flex flex-col gap-px">
              {recent.map((thread) => {
                const owner = ownerOf(thread)
                const base = thread.agentId
                  ? `/a/${thread.agentId}`
                  : `/s/${thread.squadId}`
                return (
                  <div key={thread.id} className="group/thread relative">
                    <Link
                      href={`${base}/${thread.id}`}
                      onClick={onNavigate}
                      title={owner && "name" in owner ? owner.name : undefined}
                      className={cn(
                        "flex items-center gap-2 rounded-xl px-2.5 py-1.5 pr-7 text-[12.5px] transition-colors",
                        pathname.endsWith(thread.id)
                          ? "bg-accent text-foreground"
                          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                      )}
                    >
                      {thread.busy && (
                        <span className="size-1.5 shrink-0 animate-pulse-dot rounded-full bg-rigel text-rigel" />
                      )}
                      <span className="min-w-0 flex-1 truncate">
                        {thread.title ?? "New thread"}
                      </span>
                    </Link>
                    <Confirm
                      trigger={
                        <button
                          type="button"
                          aria-label={`Delete thread ${thread.title ?? "New thread"}`}
                          className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-sm text-faint opacity-0 transition-opacity group-hover/thread:opacity-100 hover:bg-accent hover:text-destructive focus-visible:opacity-100"
                        >
                          <Trash2Icon className="size-3.5" />
                        </button>
                      }
                      title="Delete this thread?"
                      description={`"${thread.title ?? "New thread"}" and its messages are deleted. The agent, its memory and its workstation stay.`}
                      action="Delete thread"
                      onConfirm={async () => {
                        await deleteThread(thread.id)
                        toast.add({ type: "success", title: "Thread deleted" })
                        if (pathname.endsWith(thread.id)) router.push(base)
                      }}
                    />
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1 px-2.5 py-2.5">
        <WorkspaceMenu pet={pet} compact={false} onNavigate={onNavigate} />
        {!inSheet && (
          <IconButton label="Collapse sidebar" onClick={() => setExpanded(false)}>
            <LayoutGridIcon className="size-4" />
          </IconButton>
        )}
        <FloatingPetToggle pet={pet} />
      </div>
    </aside>
  )
}

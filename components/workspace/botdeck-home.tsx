"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { formatDistanceToNowStrict } from "date-fns"
import {
  ArrowRightIcon,
  BotIcon,
  ChevronDownIcon,
  FolderTreeIcon,
  LayoutGridIcon,
  ListTodoIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PlusIcon,
} from "lucide-react"

import { createThread } from "@/actions/threads"
import { Glyph, SquadGlyph } from "@/components/glyph"
import { StarterTeamButton, TemplateGrid } from "@/components/home/actions"
import { IssueView } from "@/components/issues/issue-view"
import { FloatingPetHost } from "@/components/pet/desktop-pet-launcher"
import { AnimatedTabs, type AnimatedTabItem } from "@/components/ui/animated-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { BotInfoPanel } from "@/components/workbench/bot-info-panel"
import { FileViewer } from "@/components/workbench/file-viewer"
import { useWorkspace } from "@/components/workspace/context"
import { agentTemplates } from "@/lib/templates"
import { cn } from "@/lib/utils"

type MiddleMode = "chat" | "issues"

type RightTab = "info" | "files"

const MODE_TABS: ReadonlyArray<AnimatedTabItem<MiddleMode>> = [
  { id: "chat", label: "Chat", icon: <MessageSquareIcon className="size-3.5" /> },
  { id: "issues", label: "Issues", icon: <ListTodoIcon className="size-3.5" /> },
]

const RIGHT_TABS: ReadonlyArray<AnimatedTabItem<RightTab>> = [
  { id: "info", label: "Bot Info", icon: <BotIcon className="size-3.5" /> },
  { id: "files", label: "Files", icon: <FolderTreeIcon className="size-3.5" /> },
]

function Check({
  ok,
  name,
  detail,
  href,
  optional,
}: {
  ok: boolean
  name: string
  detail: string
  href?: string
  optional?: boolean
}) {
  return (
    <div className="flex items-baseline gap-3 py-0.5">
      <span
        className={cn(
          "w-12 shrink-0 text-center",
          ok ? "text-ok" : optional ? "text-faint" : "text-betelgeuse"
        )}
      >
        [{ok ? " ok " : optional ? " -- " : "warn"}]
      </span>
      <span className="w-24 shrink-0 text-foreground">{name}</span>
      <span className="min-w-0 truncate text-muted-foreground">{detail}</span>
      {!ok && href && (
        <Link href={href} className="ml-auto shrink-0 text-rigel hover:underline">
          configure →
        </Link>
      )}
    </div>
  )
}

// One-line status pill; expands into the full diagnostics list on click
function SystemStatus() {
  const { status } = useWorkspace()
  const [open, setOpen] = React.useState(false)
  const panelId = React.useId()

  return (
    <section className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "interactive-row inline-flex h-7 items-center gap-1.5 self-start rounded-full border px-3 font-mono text-[11px]",
          status.ready
            ? "text-ok"
            : "border-betelgeuse/40 bg-betelgeuse-soft text-betelgeuse"
        )}
      >
        {status.ready ? "● Ready" : "● Setup needed"}
        <ChevronDownIcon
          className={cn(
            "size-3 transition-transform duration-200 ease-out motion-reduce:transition-none",
            open && "rotate-180"
          )}
        />
      </button>
      {open && (
        <div
          id={panelId}
          className="flex animate-panel-enter flex-col rounded-xl border bg-surface/50 px-4 py-3 font-mono text-[12px]"
        >
          <Check ok name="database" detail={`sqlite · ${status.dbPath}`} />
          <Check
            ok={!!status.defaultModel}
            name="model"
            detail={
              status.defaultModel
                ? `${status.defaultModel} · ${status.providers.length} provider${status.providers.length === 1 ? "" : "s"} configured`
                : "no provider key found — add one to .env or Settings"
            }
            href="/settings#providers"
          />
          <Check
            ok={status.workstation}
            optional
            name="workstation"
            detail={
              status.docker === "ready"
                ? "docker · one container per bot, on this computer"
                : status.workstation
                  ? "docker stopped · starts when a bot needs it"
                  : "docker not found — bots can't run code or use a desktop"
            }
            href="/settings#integrations"
          />
          <Check
            ok={status.web}
            optional
            name="web"
            detail={
              status.web
                ? "firecrawl · search and page fetch"
                : "firecrawl not configured — bots can't browse the web"
            }
            href="/settings#integrations"
          />
          <Check
            ok
            name="network"
            detail="bound to loopback · no accounts, no telemetry"
          />
        </div>
      )}
    </section>
  )
}

function RightSidebar({
  agentId,
  onOpenIssues,
}: {
  agentId: string | null
  onOpenIssues: () => void
}) {
  const [tab, setTab] = React.useState<RightTab>("info")

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface/40">
      <div className="hairline-b flex h-10 shrink-0 items-center overflow-x-auto px-2">
        <AnimatedTabs
          ariaLabel="Sidebar"
          value={tab}
          onChange={setTab}
          items={RIGHT_TABS}
        />
      </div>
      {/* Panels stay mounted so open files and state survive tab switches */}
      <div
        className={cn("min-h-0 flex-1 animate-panel-enter", tab !== "info" && "hidden")}
      >
        <BotInfoPanel agentId={agentId} onOpenIssues={onOpenIssues} />
      </div>
      <div
        className={cn("min-h-0 flex-1 animate-panel-enter", tab !== "files" && "hidden")}
      >
        <FileViewer />
      </div>
    </div>
  )
}

export function BotDeckHome({
  workbenchOpen,
  initialMode = "chat",
}: {
  workbenchOpen: boolean
  initialMode?: MiddleMode
}) {
  const router = useRouter()
  const { nav, status, openAgentDialog, openSquadDialog } = useWorkspace()
  const [mode, setMode] = React.useState<MiddleMode>(initialMode)
  const [prevInitialMode, setPrevInitialMode] = React.useState<MiddleMode>(initialMode)
  if (initialMode !== prevInitialMode) {
    setPrevInitialMode(initialMode)
    setMode(initialMode)
  }
  const [selectedAgentId, setSelectedAgentId] = React.useState<string | null>(
    () => nav.agents[0]?.id ?? null
  )
  const [rightOpen, setRightOpen] = React.useState(workbenchOpen)
  const [startingAgentId, setStartingAgentId] = React.useState<string | null>(null)

  const activeAgent =
    nav.agents.find((agent) => agent.id === selectedAgentId) ?? nav.agents[0] ?? null
  const activeAgentId = activeAgent?.id ?? null
  const hasAgents = nav.agents.length > 0

  const issueAgents = React.useMemo(
    () =>
      nav.agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        role: agent.role,
        glyph: agent.glyph,
      })),
    [nav.agents]
  )

  const toggleRightSidebar = () => {
    const next = !rightOpen
    document.cookie = `xiryn_workbench=${next ? "open" : "closed"}; path=/; max-age=31536000; samesite=lax`
    setRightOpen(next)
  }

  const startNewChat = async (agentId: string) => {
    setStartingAgentId(agentId)
    try {
      const id = await createThread({ agentId })
      router.push(`/a/${agentId}/${id}`)
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't start a new thread",
        description: error instanceof Error ? error.message : String(error),
      })
      setStartingAgentId(null)
    }
  }

  const chatPane = (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-6">
        <section className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <h1 className="text-[15px] font-semibold tracking-[-0.01em]">Your Bots</h1>
            {hasAgents && (
              <span className="font-mono text-[10.5px] text-faint tabular-nums">
                {nav.agents.length}
              </span>
            )}
            <div className="ml-auto flex items-center gap-1">
              <Button
                size="xs"
                variant="ghost"
                className="interactive-row"
                onClick={() => openAgentDialog()}
              >
                <PlusIcon data-icon="inline-start" />
                New bot
              </Button>
              <Link
                href="/templates"
                className="interactive-row inline-flex h-6 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-muted-foreground hover:text-foreground"
              >
                <LayoutGridIcon className="size-3.5" />
                Templates
                <span className="font-mono text-[10px] text-faint tabular-nums">
                  {agentTemplates.length}
                </span>
              </Link>
            </div>
          </div>

          {hasAgents ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {nav.agents.map((agent) => {
                const selected = agent.id === activeAgentId
                const chatHref = agent.latestThreadId
                  ? `/a/${agent.id}/${agent.latestThreadId}`
                  : `/a/${agent.id}`
                const starting = startingAgentId === agent.id
                return (
                  <div
                    key={agent.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={selected}
                    onClick={() => setSelectedAgentId(agent.id)}
                    onKeyDown={(event) => {
                      if (
                        event.target === event.currentTarget &&
                        (event.key === "Enter" || event.key === " ")
                      ) {
                        event.preventDefault()
                        setSelectedAgentId(agent.id)
                      }
                    }}
                    className={cn(
                      "group interactive-card relative flex cursor-pointer items-center gap-3 rounded-xl border p-4 text-left outline-none focus-visible:border-ring",
                      selected
                        ? "border-rigel/50 bg-rigel/5 ring-1 ring-rigel/20"
                        : "bg-surface/50 hover:bg-surface"
                    )}
                  >
                    <Glyph
                      seed={agent.glyph}
                      className="size-10 shrink-0 transition-transform duration-200 ease-out group-hover:scale-105 motion-reduce:transition-none"
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[14px] font-semibold">
                          {agent.name}
                        </span>
                        {agent.busy && (
                          <span
                            title="Working"
                            className="size-1.5 shrink-0 animate-pulse-dot rounded-full bg-rigel text-rigel"
                          />
                        )}
                      </span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground">
                        {agent.role}
                      </span>
                      <span className="truncate font-mono text-[10.5px] text-faint">
                        {agent.model ?? status.defaultModel ?? "no model"}
                      </span>
                    </div>
                    <div
                      className={cn(
                        "flex shrink-0 items-center gap-1 transition-opacity duration-150 motion-reduce:transition-none [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
                        selected || starting
                          ? "pointer-events-auto opacity-100"
                          : "pointer-events-none opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
                      )}
                    >
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={starting}
                        aria-label={`New chat with ${agent.name}`}
                        onClick={(event) => {
                          event.stopPropagation()
                          void startNewChat(agent.id)
                        }}
                      >
                        {starting ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <MessageSquarePlusIcon data-icon="inline-start" />
                        )}
                        New
                      </Button>
                      <Link
                        href={chatHref}
                        onClick={(event) => event.stopPropagation()}
                        className="inline-flex h-6 items-center gap-1 rounded-md border bg-background px-2 text-[11.5px] font-medium text-foreground transition-[background-color,border-color,transform] duration-150 hover:border-input hover:bg-accent active:scale-[0.97] motion-reduce:transition-none"
                      >
                        Chat
                        <ArrowRightIcon className="size-3" />
                      </Link>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-3 rounded-xl border border-rigel/25 bg-rigel/5 p-5 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-[14px] font-semibold">Start with a team</span>
                  <span className="text-[12.5px] leading-relaxed text-muted-foreground">
                    Atlas (browser and desktop), Vega (research), Rigel (code) and Lyra
                    (data), together in one squad. Ask the squad anything and they hand it
                    to whoever fits.
                  </span>
                </div>
                <StarterTeamButton className="shrink-0" />
              </div>
              <TemplateGrid ids={["altair", "polaris", "capella", "sirius"]} />
            </div>
          )}
        </section>

        {(nav.squads.length > 0 || nav.agents.length >= 2) && (
          <section className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <h2 className="label-mono">Squads</h2>
              {nav.agents.length >= 2 && (
                <button
                  type="button"
                  onClick={() => openSquadDialog()}
                  className="interactive-row ml-auto inline-flex h-6 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground hover:text-foreground"
                >
                  <PlusIcon className="size-3.5" />
                  Squad
                </button>
              )}
            </div>
            {nav.squads.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {nav.squads.map((squad) => (
                  <Link
                    key={squad.id}
                    href={
                      squad.latestThreadId
                        ? `/s/${squad.id}/${squad.latestThreadId}`
                        : `/s/${squad.id}`
                    }
                    className="interactive-card flex min-w-0 items-center gap-2 rounded-lg border bg-surface/50 py-1.5 pr-3 pl-2"
                  >
                    <SquadGlyph seeds={squad.glyphs} className="size-6" />
                    <span className="truncate text-[13px] font-medium">{squad.name}</span>
                    <span className="font-mono text-[10.5px] text-faint">
                      {squad.agentIds.length} bot
                      {squad.agentIds.length === 1 ? "" : "s"}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        )}

        {nav.threads.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="label-mono">Recent</h2>
            <div className="flex flex-col gap-px">
              {nav.threads.slice(0, 6).map((thread) => {
                const agent = nav.agents.find((a) => a.id === thread.agentId)
                const squad = nav.squads.find((s) => s.id === thread.squadId)
                const href = agent
                  ? `/a/${agent.id}/${thread.id}`
                  : `/s/${squad?.id}/${thread.id}`
                return (
                  <Link
                    key={thread.id}
                    href={href}
                    title={thread.preview ?? undefined}
                    className="interactive-row flex items-center gap-2.5 rounded-md px-2 py-1.5"
                  >
                    {agent ? (
                      <Glyph seed={agent.glyph} className="size-5" />
                    ) : (
                      <SquadGlyph seeds={squad?.glyphs ?? []} className="size-5" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-[13px]">
                      {thread.title ?? "New thread"}
                      {thread.preview && (
                        <span className="ml-2 text-[12px] text-muted-foreground">
                          {thread.preview}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 font-mono text-[10.5px] text-faint">
                      {formatDistanceToNowStrict(new Date(thread.activeAt), {
                        addSuffix: true,
                      })}
                    </span>
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        <SystemStatus />
      </div>
    </div>
  )

  const middlePane = (
    <div key={mode} className="h-full min-h-0 animate-panel-enter">
      {mode === "chat" ? (
        chatPane
      ) : (
        <IssueView
          activeAgentId={activeAgentId}
          agents={issueAgents}
          defaultScope="all"
        />
      )}
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="hairline-b flex h-12 shrink-0 items-center gap-3 px-4">
        {activeAgent ? (
          <DropdownMenu>
            <DropdownMenuTrigger className="interactive-row flex min-w-0 items-center gap-2 rounded-md py-1 pr-2 text-left">
              <Glyph seed={activeAgent.glyph} className="size-7" />
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate text-[13.5px] font-semibold">
                  {activeAgent.name}
                </span>
                <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                  {activeAgent.role}
                </span>
              </span>
              {nav.agents.length > 1 && (
                <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              {nav.agents.map((agent) => (
                <DropdownMenuItem
                  key={agent.id}
                  onClick={() => setSelectedAgentId(agent.id)}
                  className={cn(agent.id === activeAgentId && "bg-accent")}
                >
                  <Glyph seed={agent.glyph} className="size-5" />
                  <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                  <span className="truncate font-mono text-[10px] text-muted-foreground">
                    {agent.role}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold">BotDeck</span>
            <span className="hidden font-mono text-[10.5px] text-muted-foreground sm:inline">
              workspace
            </span>
          </div>
        )}

        <AnimatedTabs
          ariaLabel="Workspace view"
          className="shrink-0"
          value={mode}
          onChange={setMode}
          items={MODE_TABS}
        />

        <div className="ml-auto flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="New bot"
                  onClick={() => openAgentDialog()}
                />
              }
            >
              <PlusIcon />
            </TooltipTrigger>
            <TooltipContent>New bot</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant={rightOpen ? "secondary" : "ghost"}
                  aria-label="Toggle right sidebar"
                  aria-pressed={rightOpen}
                  onClick={toggleRightSidebar}
                />
              }
            >
              {rightOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
            </TooltipTrigger>
            <TooltipContent>Sidebar · bot info, files</TooltipContent>
          </Tooltip>
        </div>
      </header>

      {rightOpen ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel id="home-middle" minSize="38%">
            {middlePane}
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel id="home-right" defaultSize="36%" minSize="24%" maxSize="58%">
            <RightSidebar
              agentId={activeAgentId}
              onOpenIssues={() => setMode("issues")}
            />
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        <div className="min-h-0 flex-1">{middlePane}</div>
      )}
      <FloatingPetHost />
    </div>
  )
}

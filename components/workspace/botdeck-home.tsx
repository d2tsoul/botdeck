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
  ListTodoIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PlusIcon,
} from "lucide-react"

import { createThread } from "@/actions/threads"
import { Glyph, SquadGlyph } from "@/components/glyph"
import {
  NewAgentCard,
  NewSquadButton,
  StarterTeamButton,
  TemplateGrid,
} from "@/components/home/actions"
import { IssueView } from "@/components/issues/issue-view"
import { FloatingPetHost } from "@/components/pet/desktop-pet-launcher"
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

const RIGHT_TABS = [
  { id: "info", label: "Bot Info", icon: BotIcon },
  { id: "files", label: "Files", icon: FolderTreeIcon },
] as const

type RightTab = (typeof RIGHT_TABS)[number]["id"]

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

function SectionTitle({
  children,
  aside,
}: {
  children: React.ReactNode
  aside?: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-3">
      <h2 className="label-mono">{children}</h2>
      <span className="h-px flex-1 bg-hairline" />
      {aside}
    </div>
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
      <div className="hairline-b flex h-10 shrink-0 items-stretch gap-1 overflow-x-auto px-2">
        {RIGHT_TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn(
              "relative flex shrink-0 items-center gap-1.5 px-2 font-mono text-[11px] tracking-wide whitespace-nowrap uppercase transition-colors",
              tab === id
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Icon className="size-3.5" />
            {label}
            {tab === id && (
              <span className="absolute inset-x-1 -bottom-px h-px bg-rigel" />
            )}
          </button>
        ))}
      </div>
      {/* Panels stay mounted so open files and state survive tab switches */}
      <div className={cn("min-h-0 flex-1", tab !== "info" && "hidden")}>
        <BotInfoPanel agentId={agentId} onOpenIssues={onOpenIssues} />
      </div>
      <div className={cn("min-h-0 flex-1", tab !== "files" && "hidden")}>
        <FileViewer />
      </div>
    </div>
  )
}

export function BotDeckHome({ workbenchOpen }: { workbenchOpen: boolean }) {
  const router = useRouter()
  const { nav, status, openAgentDialog } = useWorkspace()
  const [mode, setMode] = React.useState<MiddleMode>("chat")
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
    <div className="relative h-full min-h-0 overflow-y-auto">
      <div className="bg-grid bg-grid-fade pointer-events-none absolute inset-x-0 top-0 h-[360px]" />
      <div className="relative mx-auto flex max-w-4xl flex-col gap-8 px-6 py-8">
        <section className="flex flex-col gap-2">
          <span className="label-mono">{"// botdeck workspace"}</span>
          <h1 className="max-w-2xl text-2xl font-semibold tracking-[-0.025em] text-balance sm:text-3xl">
            {hasAgents
              ? "Pick a bot to chat or switch to Issues."
              : "Your machine. Your keys. Your bots."}
          </h1>
          <p className="max-w-2xl text-[14px] leading-relaxed text-muted-foreground">
            {hasAgents
              ? "Select a bot to inspect its profile, memories and open issues on the right, or jump straight into a conversation."
              : "Your bots work on their own sandboxed Linux desktops — never on your screen — while you keep using this computer."}
          </p>
        </section>

        <section className="flex flex-col gap-4">
          <SectionTitle
            aside={
              <span className="flex items-center gap-3 font-mono text-[10.5px] text-faint">
                {hasAgents && `${nav.agents.length} total`}
                <Link href="/templates" className="text-rigel hover:underline">
                  {agentTemplates.length} templates →
                </Link>
              </span>
            }
          >
            Bots
          </SectionTitle>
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
                      "group relative flex min-h-[136px] cursor-pointer flex-col gap-3 rounded-xl border p-4 text-left transition-colors outline-none focus-visible:border-ring",
                      selected
                        ? "border-rigel/50 bg-rigel/5 ring-1 ring-rigel/20"
                        : "bg-surface/50 hover:border-input hover:bg-surface"
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <Glyph seed={agent.glyph} className="size-10" />
                      <div className="flex min-w-0 flex-col leading-tight">
                        <span className="truncate text-[14.5px] font-semibold">
                          {agent.name}
                        </span>
                        <span className="truncate font-mono text-[11px] text-muted-foreground">
                          {agent.role}
                        </span>
                      </div>
                      {agent.busy && (
                        <span className="ml-auto flex items-center gap-1.5 font-mono text-[10.5px] text-rigel">
                          <span className="size-1.5 animate-pulse-dot rounded-full bg-rigel text-rigel" />
                          working
                        </span>
                      )}
                    </div>
                    <div className="mt-auto flex items-center gap-2 pt-1">
                      <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-faint">
                        {agent.model ?? status.defaultModel ?? "no model"}
                      </span>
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
                        className="inline-flex h-6 items-center gap-1 rounded-md border bg-background px-2 text-[11.5px] font-medium text-foreground transition-colors hover:border-input hover:bg-accent"
                      >
                        Chat
                        <ArrowRightIcon className="size-3" />
                      </Link>
                    </div>
                  </div>
                )
              })}
              <NewAgentCard />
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
              <Link
                href="/templates"
                className="self-start font-mono text-[11.5px] text-rigel hover:underline"
              >
                Browse all {agentTemplates.length} templates →
              </Link>
            </div>
          )}
        </section>

        {hasAgents && (
          <section className="flex flex-col gap-4">
            <SectionTitle aside={<NewSquadButton disabled={nav.agents.length < 2} />}>
              Squads
            </SectionTitle>
            {nav.squads.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">
                A squad puts several bots in one thread. Address any of them, and they
                delegate to whoever fits the job.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {nav.squads.map((squad) => (
                  <Link
                    key={squad.id}
                    href={
                      squad.latestThreadId
                        ? `/s/${squad.id}/${squad.latestThreadId}`
                        : `/s/${squad.id}`
                    }
                    className="flex items-center gap-3 rounded-xl border bg-surface/50 p-4 transition-colors hover:border-input hover:bg-surface"
                  >
                    <SquadGlyph seeds={squad.glyphs} className="size-10" />
                    <div className="flex min-w-0 flex-col leading-tight">
                      <span className="truncate text-[14px] font-semibold">
                        {squad.name}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {squad.agentIds.length} bot
                        {squad.agentIds.length === 1 ? "" : "s"}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        )}

        {nav.threads.length > 0 && (
          <section className="flex flex-col gap-3">
            <SectionTitle>Recent conversations</SectionTitle>
            <div className="divide-y rounded-xl border bg-surface/40">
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
                    className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40"
                  >
                    {agent ? (
                      <Glyph seed={agent.glyph} className="size-6" />
                    ) : (
                      <SquadGlyph seeds={squad?.glyphs ?? []} className="size-6" />
                    )}
                    <span className="flex min-w-0 flex-1 flex-col leading-tight">
                      <span className="truncate text-[13px] font-medium">
                        {thread.title ?? "New thread"}
                      </span>
                      {thread.preview && (
                        <span className="truncate text-[12px] text-muted-foreground">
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

        <section className="overflow-hidden rounded-xl border bg-surface/70 shadow-[0_1px_0_0_var(--hairline)] backdrop-blur-sm">
          <div className="flex items-center gap-2 border-b px-4 py-2">
            <span className="flex gap-1.5">
              <span className="size-2.5 rounded-full bg-foreground/10" />
              <span className="size-2.5 rounded-full bg-foreground/10" />
              <span className="size-2.5 rounded-full bg-foreground/10" />
            </span>
            <span className="ml-2 font-mono text-[11px] text-muted-foreground">
              botdeck — system check
            </span>
            <span
              className={cn(
                "ml-auto font-mono text-[10.5px]",
                status.ready ? "text-ok" : "text-betelgeuse"
              )}
            >
              {status.ready ? "● ready" : "● setup needed"}
            </span>
          </div>
          <div className="flex flex-col px-4 py-3 font-mono text-[12px]">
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
        </section>
      </div>
    </div>
  )

  const middlePane =
    mode === "chat" ? (
      chatPane
    ) : (
      <IssueView activeAgentId={activeAgentId} agents={issueAgents} />
    )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="hairline-b flex h-12 shrink-0 items-center gap-3 px-4">
        {activeAgent ? (
          <DropdownMenu>
            <DropdownMenuTrigger className="flex min-w-0 items-center gap-2 rounded-md py-1 pr-2 text-left hover:bg-accent/50">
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

        <div
          role="group"
          aria-label="Workspace view"
          className="flex shrink-0 items-center rounded-lg border bg-surface/60 p-0.5"
        >
          <button
            type="button"
            aria-pressed={mode === "chat"}
            onClick={() => setMode("chat")}
            className={cn(
              "flex h-6 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors",
              mode === "chat"
                ? "bg-accent text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <MessageSquareIcon className="size-3.5" />
            Chat
          </button>
          <button
            type="button"
            aria-pressed={mode === "issues"}
            onClick={() => setMode("issues")}
            className={cn(
              "flex h-6 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors",
              mode === "issues"
                ? "bg-accent text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <ListTodoIcon className="size-3.5" />
            Issues
          </button>
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          {!status.ready && (
            <Link
              href="/settings#providers"
              className="hidden rounded-md border border-betelgeuse/40 bg-betelgeuse-soft px-2 py-0.5 font-mono text-[10.5px] text-betelgeuse transition-colors hover:bg-betelgeuse/20 sm:inline-flex"
            >
              ● setup needed
            </Link>
          )}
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

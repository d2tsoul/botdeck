"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ActivityIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  FolderTreeIcon,
  LayoutGridIcon,
  ListTodoIcon,
  MessageSquareIcon,
  MonitorIcon,
  PanelRightIcon,
  PlusIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react"

import { Glyph } from "@/components/glyph"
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ActivityPanel, type WorkerView } from "@/components/workbench/activity-panel"
import { FileViewer } from "@/components/workbench/file-viewer"
import { useWorkspace } from "@/components/workspace/context"
import { cn } from "@/lib/utils"

type MiddleMode = "chat" | "issues"

type RightTab = "activity" | "files"

const MODE_TABS: ReadonlyArray<AnimatedTabItem<MiddleMode>> = [
  { id: "chat", label: "Chat", icon: <MessageSquareIcon className="size-3.5" /> },
  { id: "issues", label: "Issues", icon: <ListTodoIcon className="size-3.5" /> },
]

const RIGHT_TABS: ReadonlyArray<AnimatedTabItem<RightTab>> = [
  { id: "activity", label: "Activity", icon: <ActivityIcon className="size-3.5" /> },
  { id: "files", label: "Files", icon: <FolderTreeIcon className="size-3.5" /> },
]

const PILL_TABS = "rounded-full border-border/70 bg-background/40"

const CORNER_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-full border border-transparent text-muted-foreground transition-[color,background-color,transform] duration-150 hover:border-border/70 hover:bg-elevated hover:text-foreground active:scale-95 disabled:opacity-30 motion-reduce:transition-none [&_svg]:size-4"

function CornerButton({
  label,
  onClick,
  children,
  pressed,
  disabled,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
  pressed?: boolean
  disabled?: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-pressed={pressed}
            disabled={disabled}
            onClick={onClick}
            className={cn(
              CORNER_BUTTON,
              pressed && "border-border/70 bg-elevated text-foreground"
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function RightSidebar({
  agentId,
  onSelectWorker,
  onOpenIssues,
  onEditBot,
  onClose,
}: {
  agentId: string | null
  onSelectWorker: (worker: WorkerView) => void
  onOpenIssues: () => void
  onEditBot?: () => void
  onClose: () => void
}) {
  const [tab, setTab] = React.useState<RightTab>("activity")

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface/40">
      <div className="flex h-12 shrink-0 items-center gap-2 px-2.5">
        <CornerButton
          label="Edit bot"
          disabled={!onEditBot}
          onClick={() => onEditBot?.()}
        >
          <SettingsIcon />
        </CornerButton>
        <div className="flex min-w-0 flex-1 justify-center">
          <AnimatedTabs
            ariaLabel="Sidebar"
            className={PILL_TABS}
            value={tab}
            onChange={setTab}
            items={RIGHT_TABS}
          />
        </div>
        <CornerButton label="Close panel" onClick={onClose}>
          <XIcon />
        </CornerButton>
      </div>
      {/* Panels stay mounted so open files and worker polling survive tab switches */}
      <div
        className={cn(
          "min-h-0 flex-1 animate-panel-enter",
          tab !== "activity" && "hidden"
        )}
      >
        <ActivityPanel
          agentId={agentId}
          onSelectWorker={onSelectWorker}
          onOpenIssues={onOpenIssues}
          onEditBot={onEditBot}
        />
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
  const { nav, status, openAgentDialog } = useWorkspace()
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
  const [draft, setDraft] = React.useState("")

  const activeAgent =
    nav.agents.find((agent) => agent.id === selectedAgentId) ?? nav.agents[0] ?? null
  const activeAgentId = activeAgent?.id ?? null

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

  const editActiveAgent = activeAgent
    ? () => openAgentDialog({ agent: activeAgent })
    : undefined

  // 1 Agent = 1 Session: open /a/<agentId> directly, carrying any typed draft
  const openAgentChat = (agent: (typeof nav.agents)[number], text: string) => {
    if (text && agent.latestThreadId) {
      try {
        sessionStorage.setItem(`xiryn:draft:${agent.latestThreadId}`, text)
      } catch {}
    }
    router.push(`/a/${agent.id}`)
  }

  const openWorkerDialogue = (worker: WorkerView) => {
    router.push(`/a/${worker.agentId}?worker=${encodeURIComponent(worker.id)}`)
  }

  const chatPane = (
    <div className="h-full min-h-0 overflow-y-auto">
      {activeAgent ? (
        <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center gap-6 px-6 py-10 text-center">
          <div className="relative">
            <div className="absolute -inset-8 rounded-full bg-rigel/10 blur-2xl" />
            <Glyph seed={activeAgent.glyph} className="relative size-16 rounded-2xl" />
          </div>
          <div className="flex flex-col gap-1">
            <h1 className="flex items-center justify-center gap-1.5 text-xl font-semibold tracking-tight">
              {activeAgent.name}
              {activeAgent.workingCount > 0 ? (
                <span
                  title={`${activeAgent.workingCount} active worker${activeAgent.workingCount === 1 ? "" : "s"}`}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-emerald-500 tabular-nums"
                >
                  <span className="size-1.5 animate-pulse-dot rounded-full bg-emerald-400" />
                  {activeAgent.workingCount}
                </span>
              ) : activeAgent.busy ? (
                <span
                  title="Working"
                  className="size-1.5 animate-pulse-dot rounded-full bg-rigel text-rigel"
                />
              ) : null}
            </h1>
            <p className="line-clamp-1 text-[13px] text-muted-foreground">
              {activeAgent.role}
            </p>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              openAgentChat(activeAgent, draft.trim())
            }}
            className="flex w-full items-center gap-2 rounded-[26px] border border-border/80 bg-elevated/90 py-2 pr-2 pl-4 shadow-[0_8px_28px_-12px_rgba(0,0,0,0.45)] transition-colors focus-within:border-input"
          >
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={`Message ${activeAgent.name}…`}
              aria-label={`Message ${activeAgent.name}`}
              className="h-8 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint"
            />
            <button
              type="submit"
              aria-label={`Open ${activeAgent.name} session`}
              className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-background transition-[transform,opacity] duration-150 ease-out hover:scale-105 active:scale-95 motion-reduce:transition-none"
            >
              <ArrowUpIcon className="size-4" />
            </button>
          </form>
          <div className="flex items-center gap-3 text-[12px] text-faint">
            <Link
              href={`/a/${activeAgent.id}`}
              className="inline-flex items-center gap-1 text-foreground/80 transition-colors hover:text-foreground"
            >
              <MessageSquareIcon className="size-3.5" />
              Open session
            </Link>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => openAgentDialog()}
              className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
            >
              <PlusIcon className="size-3.5" />
              New bot
            </button>
            <span aria-hidden="true">·</span>
            <Link
              href="/templates"
              className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
            >
              <LayoutGridIcon className="size-3.5" />
              Templates
            </Link>
            {!status.ready && (
              <>
                <span aria-hidden="true">·</span>
                <Link
                  href="/settings#providers"
                  className="text-betelgeuse transition-colors hover:underline"
                >
                  Setup needed
                </Link>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="mx-auto flex min-h-full max-w-md flex-col items-center justify-center px-6 py-10">
          <div className="flex w-full flex-col items-center gap-4 rounded-2xl border border-border/70 bg-surface/50 p-6 text-center">
            <span className="text-[15px] font-semibold">Create your first bot</span>
            <span className="text-[12.5px] leading-relaxed text-muted-foreground">
              Each bot has one persistent session and spawns parallel Claude Code or
              Antigravity workers for every task.
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                className="rounded-full"
                onClick={() => openAgentDialog()}
              >
                <PlusIcon data-icon="inline-start" />
                New bot
              </Button>
              <Link
                href="/templates"
                className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <LayoutGridIcon className="size-3.5" />
                Browse templates
              </Link>
            </div>
          </div>
        </div>
      )}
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
          onOpenWorker={openWorkerDialogue}
        />
      )}
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 px-4">
        <span aria-hidden="true" />
        <div className="flex min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-elevated/90 px-2 py-1 shadow-sm backdrop-blur-md">
          {activeAgent ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="Switch bot"
                className="flex min-w-0 items-center gap-2 rounded-full py-0.5 pr-2 pl-0.5 text-left transition-colors hover:bg-accent/50"
              >
                <Glyph seed={activeAgent.glyph} className="size-6 rounded-full" />
                <span className="max-w-40 truncate text-[13px] font-semibold">
                  {activeAgent.name}
                </span>
                {nav.agents.length > 1 && (
                  <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="w-64">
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
            <span className="px-2 text-[13px] font-semibold">BotDeck</span>
          )}
          <AnimatedTabs
            ariaLabel="Workspace view"
            className={cn("shrink-0", PILL_TABS)}
            value={mode}
            onChange={setMode}
            items={MODE_TABS}
          />
        </div>
        <div className="flex items-center justify-end">
          <CornerButton
            label={rightOpen ? "Close panel" : "Open panel"}
            pressed={rightOpen}
            onClick={toggleRightSidebar}
          >
            {rightOpen ? <PanelRightIcon /> : <MonitorIcon />}
          </CornerButton>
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
              onSelectWorker={openWorkerDialogue}
              onOpenIssues={() => setMode("issues")}
              onEditBot={editActiveAgent}
              onClose={toggleRightSidebar}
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

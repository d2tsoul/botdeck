"use client"

import * as React from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport } from "ai"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { formatDistanceToNowStrict } from "date-fns"
import {
  BotIcon,
  BrainIcon,
  CopyIcon,
  CpuIcon,
  DownloadIcon,
  FolderTreeIcon,
  ListTodoIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  MonitorIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  PencilIcon,
  SettingsIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import {
  createThread,
  deleteThread,
  renameThread,
  threadMessages,
} from "@/actions/threads"
import { Confirm } from "@/components/confirm"
import { Glyph, SquadGlyph } from "@/components/glyph"
import { Composer } from "@/components/thread/composer"
import { TakeoverContext } from "@/components/thread/takeover"
import type { VaultMarker } from "@/lib/vault-requests"
import { Transcript, type AgentLite } from "@/components/thread/transcript"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { IssueView } from "@/components/issues/issue-view"
import { BotInfoPanel } from "@/components/workbench/bot-info-panel"
import { FileViewer } from "@/components/workbench/file-viewer"
import { Machine } from "@/components/workbench/machine"
import { MemoryPanel } from "@/components/workbench/memory"
import { Screen } from "@/components/workbench/screen"
import { useWorkspace } from "@/components/workspace/context"
import { useNotifications } from "@/components/workspace/notifier"
import type { XirynMessage } from "@/lib/agent/tools"
import { exportFilename, threadToMarkdown } from "@/lib/export"
import { cn } from "@/lib/utils"
import { AnimatedTabs, type AnimatedTabItem } from "@/components/ui/animated-tabs"

export type ThreadSummary = { id: string; title: string | null; activeAt: string }

export type ThreadViewProps = {
  threadId: string
  title: string | null
  kind: "agent" | "squad"
  owner: { id: string; name: string; subtitle: string; glyphs: string[] }
  members: AgentLite[]
  threads: ThreadSummary[]
  initialMessages: XirynMessage[]
  workbenchOpen: boolean
}

function errorText(error: Error) {
  try {
    const parsed = JSON.parse(error.message)
    if (typeof parsed?.error === "string") return parsed.error
  } catch {}
  return error.message || "Something went wrong."
}

/* ─────────────────────────── workbench ─────────────────────────── */

type WorkbenchTab = "info" | "files" | "computer"
type ComputerTab = "screen" | "machine" | "memory"

const WORKBENCH_TABS: ReadonlyArray<AnimatedTabItem<WorkbenchTab>> = [
  { id: "info", label: "Info", icon: <BotIcon className="size-3.5" /> },
  { id: "files", label: "Files", icon: <FolderTreeIcon className="size-3.5" /> },
  { id: "computer", label: "Computer", icon: <MonitorIcon className="size-3.5" /> },
]

const COMPUTER_TABS: ReadonlyArray<AnimatedTabItem<ComputerTab>> = [
  { id: "screen", label: "Screen", icon: <MonitorIcon className="size-3.5" /> },
  { id: "machine", label: "Machine", icon: <CpuIcon className="size-3.5" /> },
  { id: "memory", label: "Memory", icon: <BrainIcon className="size-3.5" /> },
]

type MiddleMode = "chat" | "issues"

const MODE_TABS: ReadonlyArray<AnimatedTabItem<MiddleMode>> = [
  { id: "chat", label: "Chat", icon: <MessageSquareIcon className="size-3.5" /> },
  { id: "issues", label: "Issues", icon: <ListTodoIcon className="size-3.5" /> },
]

const PILL_TABS = "rounded-full border-border/70 bg-background/40"

function CornerButton({
  label,
  onClick,
  children,
  pressed,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
  pressed?: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-pressed={pressed}
            onClick={onClick}
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-full border border-transparent text-muted-foreground transition-[color,background-color,transform] duration-150 hover:border-border/70 hover:bg-elevated hover:text-foreground active:scale-95 motion-reduce:transition-none [&_svg]:size-4",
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

function Workbench({
  agentId,
  agentName,
  refreshKey,
  workstationEnabled,
  takeover,
  onTakeover,
  onHandBack,
  onLeaveTakeover,
  onOpenIssues,
  onEditBot,
  onClose,
}: {
  agentId: string
  agentName: string
  refreshKey: number
  workstationEnabled: boolean
  takeover: boolean
  onTakeover: () => void
  onHandBack: (note: string) => void
  onLeaveTakeover: () => void
  onOpenIssues: () => void
  onEditBot: () => void
  onClose: () => void
}) {
  const [chosenTab, setTab] = React.useState<WorkbenchTab>("info")
  const [chosenComputerTab, setComputerTab] = React.useState<ComputerTab>("screen")
  // A take-over always happens on the screen
  const tab = takeover ? "computer" : chosenTab
  const computerTab = takeover ? "screen" : chosenComputerTab
  const openComputer = (next: ComputerTab) => {
    setComputerTab(next)
    setTab("computer")
  }
  return (
    <div className="flex h-full min-h-0 flex-col bg-surface/40">
      <div className="flex h-12 shrink-0 items-center gap-2 px-2.5">
        <CornerButton label="Edit bot" onClick={onEditBot}>
          <SettingsIcon />
        </CornerButton>
        <div className="flex min-w-0 flex-1 justify-center overflow-x-auto">
          <AnimatedTabs
            ariaLabel="Workbench"
            className={PILL_TABS}
            value={tab}
            onChange={setTab}
            items={WORKBENCH_TABS}
          />
        </div>
        <CornerButton label="Close panel" onClick={onClose}>
          <XIcon />
        </CornerButton>
      </div>
      {/* Panels stay mounted so the desktop stream and open files survive tab switches */}
      <div
        className={cn("min-h-0 flex-1 animate-panel-enter", tab !== "info" && "hidden")}
      >
        <BotInfoPanel
          agentId={agentId}
          refreshKey={refreshKey}
          onOpenIssues={onOpenIssues}
          onOpenComputer={() => openComputer("screen")}
          onOpenMemory={() => openComputer("memory")}
          workstationReady={workstationEnabled}
        />
      </div>
      <div
        className={cn("min-h-0 flex-1 animate-panel-enter", tab !== "files" && "hidden")}
      >
        <FileViewer />
      </div>
      <div
        className={cn(
          "flex min-h-0 flex-1 animate-panel-enter flex-col",
          tab !== "computer" && "hidden"
        )}
      >
        <div className="flex shrink-0 justify-center px-2 pb-2">
          <AnimatedTabs
            ariaLabel="Computer"
            className={PILL_TABS}
            value={computerTab}
            onChange={setComputerTab}
            items={COMPUTER_TABS}
          />
        </div>
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto",
            computerTab !== "screen" && "hidden"
          )}
        >
          <Screen
            agentId={agentId}
            agentName={agentName}
            enabled={workstationEnabled}
            takeover={takeover}
            onTakeover={onTakeover}
            onHandBack={onHandBack}
            onLeaveTakeover={onLeaveTakeover}
          />
        </div>
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto",
            computerTab !== "machine" && "hidden"
          )}
        >
          <Machine agentId={agentId} refreshKey={refreshKey} />
        </div>
        <div className={cn("min-h-0 flex-1", computerTab !== "memory" && "hidden")}>
          <MemoryPanel agentId={agentId} refreshKey={refreshKey} />
        </div>
      </div>
    </div>
  )
}

/* ──────────────────────────── header ───────────────────────────── */

function RenameThreadDialog({
  open,
  onOpenChange,
  initial,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial: string
  onSave: (title: string) => Promise<void>
}) {
  const [value, setValue] = React.useState(initial)
  const [saving, setSaving] = React.useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setValue(initial)
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (!value.trim()) return
            setSaving(true)
            try {
              await onSave(value.trim())
              onOpenChange(false)
            } finally {
              setSaving(false)
            }
          }}
          className="flex flex-col gap-4"
        >
          <DialogTitle>Rename thread</DialogTitle>
          <Input
            autoFocus
            value={value}
            maxLength={80}
            onChange={(event) => setValue(event.target.value)}
            placeholder="Thread title"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !value.trim()}>
              {saving && <Spinner data-icon="inline-start" />}
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ThreadHeader({
  props,
  messages,
  mode,
  onModeChange,
  onNewThread,
  onConfigure,
  workbenchOpen,
  onToggleWorkbench,
}: {
  props: ThreadViewProps
  messages: XirynMessage[]
  mode: MiddleMode
  onModeChange: (mode: MiddleMode) => void
  onNewThread: () => void
  onConfigure: () => void
  workbenchOpen: boolean
  onToggleWorkbench?: () => void
}) {
  const router = useRouter()
  const { threadId, kind, owner, threads, title } = props
  const base = kind === "agent" ? `/a/${owner.id}` : `/s/${owner.id}`
  const [renaming, setRenaming] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)

  const markdown = () =>
    threadToMarkdown({ title, owner: owner.name, members: props.members, messages })

  const download = () => {
    const url = URL.createObjectURL(new Blob([markdown()], { type: "text/markdown" }))
    const link = document.createElement("a")
    link.href = url
    link.download = exportFilename(title)
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown())
      toast.add({ type: "success", title: "Copied as Markdown" })
    } catch {
      toast.add({ type: "error", title: "Couldn't copy to the clipboard" })
    }
  }

  return (
    <header className="grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 px-4">
      <span aria-hidden="true" />
      <div className="flex min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-elevated/90 px-2 py-1 shadow-sm backdrop-blur-md">
        <button
          type="button"
          onClick={onConfigure}
          title={`${owner.name} · ${owner.subtitle}`}
          className="flex min-w-0 items-center gap-2 rounded-full py-0.5 pr-2 pl-0.5 text-left transition-colors hover:bg-accent/50"
        >
          {kind === "agent" ? (
            <Glyph seed={owner.glyphs[0]} className="size-6 rounded-full" />
          ) : (
            <SquadGlyph seeds={owner.glyphs} className="size-6" />
          )}
          <span className="max-w-40 truncate text-[13px] font-semibold">
            {owner.name}
          </span>
        </button>
        <AnimatedTabs
          ariaLabel="Workspace view"
          className={cn("shrink-0", PILL_TABS)}
          value={mode}
          onChange={onModeChange}
          items={MODE_TABS}
        />
      </div>

      <div className="flex items-center justify-end gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="Thread options"
            className="grid size-8 place-items-center rounded-full border border-transparent text-muted-foreground transition-[color,background-color,transform] duration-150 hover:border-border/70 hover:bg-elevated hover:text-foreground active:scale-95 motion-reduce:transition-none"
          >
            <MoreHorizontalIcon className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuGroup className="max-h-72 overflow-y-auto">
              <DropdownMenuLabel className="label-mono">Threads</DropdownMenuLabel>
              {threads.map((thread) => (
                <DropdownMenuItem
                  key={thread.id}
                  onClick={() => router.push(`${base}/${thread.id}`)}
                  className={cn(thread.id === threadId && "bg-accent")}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {thread.title ?? "New thread"}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-faint">
                    {formatDistanceToNowStrict(new Date(thread.activeAt))}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onNewThread}>
              <MessageSquarePlusIcon />
              New thread
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setRenaming(true)}>
              <PencilIcon />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!messages.length} onClick={copy}>
              <CopyIcon />
              Copy as Markdown
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!messages.length} onClick={download}>
              <DownloadIcon />
              Export as Markdown
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onConfigure}>
              <SettingsIcon />
              Edit {kind === "agent" ? "bot" : "squad"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
              <Trash2Icon />
              Delete thread
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {onToggleWorkbench && (
          <CornerButton
            label={workbenchOpen ? "Close panel" : "Open panel"}
            pressed={workbenchOpen}
            onClick={onToggleWorkbench}
          >
            {workbenchOpen ? <PanelRightIcon /> : <MonitorIcon />}
          </CornerButton>
        )}
      </div>
      <Confirm
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this thread?"
        description={`"${title ?? "New thread"}" and its messages are deleted. ${owner.name} keeps its memory${kind === "agent" ? " and workstation" : ""}.`}
        action="Delete thread"
        onConfirm={async () => {
          await deleteThread(threadId)
          toast.add({ type: "success", title: "Thread deleted" })
          router.push(base)
        }}
      />
      <RenameThreadDialog
        open={renaming}
        onOpenChange={setRenaming}
        initial={title ?? ""}
        onSave={async (next) => {
          await renameThread(threadId, next)
          router.refresh()
        }}
      />
    </header>
  )
}

/* ─────────────────────────── empty state ───────────────────────── */

function EmptyThread({
  props,
  onPick,
}: {
  props: ThreadViewProps
  onPick: (text: string) => void
}) {
  const { status } = useWorkspace()
  const suggestions = [
    status.workstation &&
      "Set up a Python project on your workstation, write a small script and run it.",
    status.web &&
      "Research the three most important developments in your field this month, with sources.",
    status.workstation &&
      "Open a browser on your desktop, go to news.ycombinator.com and show me the screen.",
    "Remember that I prefer short answers with code examples.",
    props.kind === "squad" &&
      "Plan a small project and have each of you take the part that fits your role.",
  ].filter((value): value is string => !!value)

  return (
    <div className="flex flex-col items-center gap-6 pt-[8vh] text-center">
      <div className="relative">
        <div className="absolute -inset-10 rounded-full bg-rigel/10 blur-2xl" />
        {props.kind === "agent" ? (
          <Glyph seed={props.owner.glyphs[0]} className="relative size-16" />
        ) : (
          <SquadGlyph seeds={props.owner.glyphs} className="relative size-16" />
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <h2 className="text-xl font-semibold tracking-tight">{props.owner.name}</h2>
        <p className="font-mono text-[12px] text-muted-foreground">
          {props.owner.subtitle}
        </p>
      </div>
      <div className="grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {suggestions.slice(0, 4).map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            onClick={() => onPick(suggestion)}
            className="interactive-card rounded-lg border bg-surface/50 px-3 py-2.5 text-left text-[12.5px] leading-snug text-muted-foreground hover:border-input hover:text-foreground"
          >
            {suggestion}
          </button>
        ))}
      </div>
    </div>
  )
}

/* ──────────────────────────── thread ───────────────────────────── */

export function ThreadView(props: ThreadViewProps) {
  const { threadId, kind, members, initialMessages } = props
  const router = useRouter()
  const { nav, status, openAgentDialog, openSquadDialog } = useWorkspace()
  const [mode, setMode] = React.useState<MiddleMode>("chat")
  const base = kind === "agent" ? `/a/${props.owner.id}` : `/s/${props.owner.id}`

  const configure = () => {
    if (kind === "agent") {
      const agent = nav.agents.find((a) => a.id === props.owner.id)
      if (agent) openAgentDialog({ agent })
    } else {
      const squad = nav.squads.find((s) => s.id === props.owner.id)
      if (squad) openSquadDialog({ squad })
    }
  }

  const newThread = async () => {
    try {
      const id = await createThread(
        kind === "agent" ? { agentId: props.owner.id } : { squadId: props.owner.id }
      )
      router.push(`${base}/${id}`)
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't start a new thread",
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const [addresseeId, setAddresseeId] = React.useState(members[0]?.id)
  const [refreshKey, setRefreshKey] = React.useState(0)
  // Remembered in a cookie so the server renders the right layout first time
  const [workbenchOpen, setWorkbenchOpen] = React.useState(props.workbenchOpen)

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

  const toggleWorkbench = () => {
    const next = !workbenchOpen
    document.cookie = `xiryn_workbench=${next ? "open" : "closed"}; path=/; max-age=31536000; samesite=lax`
    setWorkbenchOpen(next)
  }

  const api = `/api/threads/${threadId}/turn`
  const transport = React.useMemo(
    () =>
      new DefaultChatTransport<XirynMessage>({
        api,
        prepareSendMessagesRequest: ({ messages, body }) => ({
          body: { message: messages[messages.length - 1], agentId: body?.agentId },
        }),
        prepareReconnectToStreamRequest: () => ({ api }),
      }),
    [api]
  )

  const {
    messages,
    sendMessage,
    setMessages,
    resumeStream,
    status: chatStatus,
    stop,
    error,
    clearError,
  } = useChat<XirynMessage>({
    id: threadId,
    messages: initialMessages,
    transport,
    resume: true,
    onFinish: () => {
      // The server settles the run (ledger, preview) just after the last chunk
      setTimeout(() => {
        setRefreshKey((key) => key + 1)
        router.refresh()
      }, 700)
    },
  })

  const busy = chatStatus === "submitted" || chatStatus === "streaming"

  // A turn that starts elsewhere (Telegram, an answer to a request) shows up
  // here live: catch up with what's saved, then follow the stream
  const { listen } = useNotifications()
  const busyRef = React.useRef(busy)
  React.useEffect(() => {
    busyRef.current = busy
  }, [busy])
  React.useEffect(
    () =>
      listen((event) => {
        if (event.type !== "turn-started" || event.threadId !== threadId) return
        if (busyRef.current) return
        void threadMessages(threadId)
          .then((saved) => {
            setMessages(saved as XirynMessage[])
            return resumeStream()
          })
          .catch(() => {})
      }),
    [listen, threadId, setMessages, resumeStream]
  )
  const addressee = members.find((member) => member.id === addresseeId) ?? members[0]
  const modelSpec = addressee?.model ?? status.defaultModel

  const send = (text: string) => {
    clearError()
    sendMessage(
      { text, metadata: kind === "squad" ? { agentId: addressee.id } : undefined },
      { body: { agentId: addressee?.id } }
    )
    // Let the sidebar pick up the new title and the busy indicator
    setTimeout(() => router.refresh(), 400)
  }

  const halt = () => {
    stop()
    fetch(api, { method: "DELETE" }).finally(() => router.refresh())
  }

  /* Take-over: the person borrows the agent's desktop; the agent pauses */
  const [takeover, setTakeover] = React.useState(false)
  const canTakeOver = kind === "agent" && status.workstation

  // Shows the desktop and hands it to the person
  const openTakeover = () => {
    if (!workbenchOpen) toggleWorkbench()
    setTakeover(true)
  }

  const takeOver = () => {
    if (!canTakeOver) return
    if (busy) halt()
    openTakeover()
  }

  const handBack = (note: string) => {
    setTakeover(false)
    clearError()
    const text = [
      "I've handed your desktop back to you.",
      note && `Note from me: ${note}`,
      "Take a fresh look at the screen, work out what changed while I had control, and carry on with the task.",
    ]
      .filter(Boolean)
      .join(" ")
    sendMessage(
      { text, metadata: { handback: note ? { note } : {} } },
      { body: { agentId: addressee?.id } }
    )
    setTimeout(() => router.refresh(), 400)
  }

  // Answers to a payment approval or a request for a detail
  const answer = (text: string, vault?: VaultMarker) => {
    clearError()
    sendMessage(
      {
        text,
        metadata: {
          ...(kind === "squad" && { agentId: addressee.id }),
          ...(vault && { vault }),
        },
      },
      { body: { agentId: addressee?.id } }
    )
    setTimeout(() => router.refresh(), 400)
  }

  const takeoverControl = React.useMemo(
    () => ({ available: canTakeOver, active: takeover, start: takeOver, send: answer }),
    // takeOver closes over fresh state on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canTakeOver, takeover, busy, workbenchOpen]
  )

  // When the agent hands its screen over while you're watching, open it.
  // Requests already in the history when the page loaded are left alone.
  const seenRequests = React.useRef<Set<string> | null>(null)
  React.useEffect(() => {
    const ids = messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-request_takeover" && part.state === "output-available"
          ? [part.toolCallId]
          : []
      )
    )
    if (seenRequests.current === null) {
      seenRequests.current = new Set(ids)
      return
    }
    const fresh = ids.filter((id) => !seenRequests.current!.has(id))
    fresh.forEach((id) => seenRequests.current!.add(id))
    if (fresh.length > 0 && canTakeOver) openTakeover()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, canTakeOver])

  // Links from hand-off notices (?takeover=1) open straight into control
  React.useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.get("takeover") !== "1") return
    url.searchParams.delete("takeover")
    window.history.replaceState(null, "", url.pathname + url.search)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (canTakeOver) openTakeover()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const chat = (
    <div className="flex h-full min-h-0 flex-col">
      <Transcript
        messages={messages}
        members={members}
        status={chatStatus}
        isSquad={kind === "squad"}
        empty={<EmptyThread props={props} onPick={send} />}
        footer={
          error ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[13px]">
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div className="flex min-w-0 flex-col gap-1">
                <span className="font-medium text-destructive">The turn failed</span>
                <span className="break-words text-muted-foreground">
                  {errorText(error)}
                </span>
                {!status.ready && (
                  <Link href="/settings#providers" className="text-rigel hover:underline">
                    Configure a model provider →
                  </Link>
                )}
              </div>
            </div>
          ) : null
        }
      />
      <Composer
        draftKey={threadId}
        placeholder={
          kind === "squad"
            ? `Message ${addressee?.name ?? "the squad"}…`
            : `Message ${props.owner.name}…`
        }
        busy={busy}
        onSend={send}
        onStop={halt}
        members={kind === "squad" ? members : undefined}
        addressee={kind === "squad" ? addressee : undefined}
        onAddresseeChange={setAddresseeId}
        modelSpec={modelSpec}
        onNewThread={newThread}
      />
    </div>
  )

  const middlePane = (
    <div key={mode} className="h-full min-h-0 animate-panel-enter">
      {mode === "chat" ? (
        chat
      ) : (
        <IssueView
          activeAgentId={kind === "agent" ? props.owner.id : null}
          agents={issueAgents}
        />
      )}
    </div>
  )

  return (
    <TakeoverContext value={takeoverControl}>
      <div className="flex min-h-0 flex-1 flex-col">
        <ThreadHeader
          props={props}
          messages={messages}
          mode={mode}
          onModeChange={setMode}
          onNewThread={newThread}
          onConfigure={configure}
          workbenchOpen={workbenchOpen}
          onToggleWorkbench={kind === "agent" ? toggleWorkbench : undefined}
        />
        {kind === "agent" && workbenchOpen ? (
          <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
            <ResizablePanel id="chat" minSize="35%">
              {middlePane}
            </ResizablePanel>
            <ResizableHandle />
            <ResizablePanel id="workbench" defaultSize="38%" minSize="24%" maxSize="60%">
              <Workbench
                agentId={members[0].id}
                agentName={members[0].name}
                refreshKey={refreshKey}
                workstationEnabled={status.workstation}
                takeover={takeover}
                onTakeover={takeOver}
                onHandBack={handBack}
                onLeaveTakeover={() => setTakeover(false)}
                onOpenIssues={() => setMode("issues")}
                onEditBot={configure}
                onClose={toggleWorkbench}
              />
            </ResizablePanel>
          </ResizablePanelGroup>
        ) : (
          <div className="min-h-0 flex-1">{middlePane}</div>
        )}
      </div>
    </TakeoverContext>
  )
}

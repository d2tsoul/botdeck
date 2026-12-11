"use client"

import * as React from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport } from "ai"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ActivityIcon,
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FolderTreeIcon,
  ListTodoIcon,
  MessageSquareIcon,
  MonitorIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  SettingsIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { threadMessages } from "@/actions/threads"
import { Glyph, SquadGlyph } from "@/components/glyph"
import { IssueView } from "@/components/issues/issue-view"
import { Composer } from "@/components/thread/composer"
import { TakeoverContext } from "@/components/thread/takeover"
import { Transcript, type AgentLite } from "@/components/thread/transcript"
import { AnimatedTabs, type AnimatedTabItem } from "@/components/ui/animated-tabs"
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
import {
  ActivityPanel,
  formatHarnessBadge,
  isWorkerOwnedByAgent,
  workerSessionHref,
  type WorkerView,
} from "@/components/workbench/activity-panel"
import { FileViewer } from "@/components/workbench/file-viewer"
import { useWorkspace } from "@/components/workspace/context"
import { useNotifications } from "@/components/workspace/notifier"
import type { XirynMessage } from "@/lib/agent/tools"
import { exportFilename, threadToMarkdown } from "@/lib/export"
import { cn } from "@/lib/utils"
import type { VaultMarker } from "@/lib/vault-requests"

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

/* ─────────────────────────── right panel ───────────────────────── */

type RightTab = "activity" | "files"
type MiddleMode = "chat" | "issues"

const RIGHT_TABS: ReadonlyArray<AnimatedTabItem<RightTab>> = [
  { id: "activity", label: "Activity", icon: <ActivityIcon className="size-3.5" /> },
  { id: "files", label: "Files", icon: <FolderTreeIcon className="size-3.5" /> },
]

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

function RightSidebar({
  agentId,
  activeWorkerId,
  refreshKey,
  onSelectWorker,
  onOpenIssues,
  onEditBot,
  onClose,
}: {
  agentId: string
  activeWorkerId: string | null
  refreshKey: number
  onSelectWorker: (worker: WorkerView) => void
  onOpenIssues: () => void
  onEditBot: () => void
  onClose: () => void
}) {
  const [tab, setTab] = React.useState<RightTab>("activity")

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface/40">
      <div className="flex h-12 shrink-0 items-center gap-2 px-2.5">
        <CornerButton label="Edit bot" onClick={onEditBot}>
          <SettingsIcon />
        </CornerButton>
        <div className="flex min-w-0 flex-1 justify-center overflow-x-auto">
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
      {/* Keep panels mounted so open files and worker polling survive tab switches */}
      <div
        className={cn(
          "min-h-0 flex-1 animate-panel-enter",
          tab !== "activity" && "hidden"
        )}
      >
        <ActivityPanel
          agentId={agentId}
          activeWorkerId={activeWorkerId}
          refreshKey={refreshKey}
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

/* ──────────────────────────── header ───────────────────────────── */

function ThreadHeader({
  props,
  activeWorker,
  finishingWorker,
  messages,
  mode,
  onModeChange,
  onReturnToMain,
  onMarkFinished,
  onConfigure,
  workbenchOpen,
  onToggleWorkbench,
}: {
  props: ThreadViewProps
  activeWorker: WorkerView | null
  finishingWorker: boolean
  messages: XirynMessage[]
  mode: MiddleMode
  onModeChange: (mode: MiddleMode) => void
  onReturnToMain: () => void
  onMarkFinished: () => void
  onConfigure: () => void
  workbenchOpen: boolean
  onToggleWorkbench?: () => void
}) {
  const { kind, owner, title } = props
  const exportTitle = activeWorker ? activeWorker.title : title

  const markdown = () =>
    threadToMarkdown({
      title: exportTitle,
      owner: activeWorker ? `${owner.name} · ${activeWorker.title}` : owner.name,
      members: props.members,
      messages,
    })

  const download = () => {
    const url = URL.createObjectURL(new Blob([markdown()], { type: "text/markdown" }))
    const link = document.createElement("a")
    link.href = url
    link.download = exportFilename(exportTitle)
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
      {activeWorker ? (
        <div className="flex min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-elevated/90 px-2 py-1 shadow-sm backdrop-blur-md">
          <button
            type="button"
            onClick={onReturnToMain}
            title={`Return to ${owner.name}`}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeftIcon className="size-3.5" />
            <span className="max-w-28 truncate">{owner.name}</span>
          </button>
          <span aria-hidden="true" className="h-3.5 w-px bg-border/80" />
          <div className="flex min-w-0 items-center gap-1.5 px-1.5 text-[12.5px]">
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                activeWorker.status === "working"
                  ? "animate-pulse-dot bg-emerald-400 text-emerald-400"
                  : activeWorker.status === "failed"
                    ? "bg-destructive"
                    : "bg-emerald-500"
              )}
            />
            <span className="max-w-52 truncate font-medium text-foreground">
              Worker: {activeWorker.title}
            </span>
            {activeWorker.issueIdentifier && (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                · {activeWorker.issueIdentifier}
              </span>
            )}
          </div>
          {activeWorker.status === "working" && (
            <button
              type="button"
              disabled={finishingWorker}
              onClick={onMarkFinished}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11.5px] font-medium text-emerald-500 transition-colors hover:bg-emerald-500/25 disabled:opacity-50"
            >
              {finishingWorker ? (
                <Spinner className="size-3" />
              ) : (
                <CheckIcon className="size-3" />
              )}
              Mark finished
            </button>
          )}
        </div>
      ) : (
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
      )}

      <div className="flex items-center justify-end gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="Session options"
            className="grid size-8 place-items-center rounded-full border border-transparent text-muted-foreground transition-[color,background-color,transform] duration-150 hover:border-border/70 hover:bg-elevated hover:text-foreground active:scale-95 motion-reduce:transition-none"
          >
            <MoreHorizontalIcon className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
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
    </header>
  )
}

/* ─────────────────────────── empty state ───────────────────────── */

function EmptyThread({
  props,
  activeWorker,
  onPick,
}: {
  props: ThreadViewProps
  activeWorker: WorkerView | null
  onPick: (text: string) => void
}) {
  const { status } = useWorkspace()

  if (activeWorker) {
    return (
      <div className="flex flex-col items-center gap-4 pt-[10vh] text-center">
        <Glyph seed={props.owner.glyphs[0]} className="size-14 rounded-2xl" />
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold tracking-tight">{activeWorker.title}</h2>
          <p className="font-mono text-[11.5px] text-muted-foreground">
            {formatHarnessBadge(activeWorker.harness)}
            {activeWorker.issueIdentifier ? ` · ${activeWorker.issueIdentifier}` : ""}
            {activeWorker.cwd ? ` · ${activeWorker.cwd}` : ""}
          </p>
        </div>
        <p className="max-w-md text-[13px] text-muted-foreground">
          {activeWorker.status === "working"
            ? "Send instructions to guide this worker live."
            : "This worker is finished. Send a message to continue it via --resume."}
        </p>
      </div>
    )
  }

  const suggestions = [
    status.workstation &&
      "Set up a Python project on your workstation, write a small script and run it.",
    status.web &&
      "Research the three most important developments in your field this month, with sources.",
    "Break down the current backlog and spawn a worker for the highest priority task.",
    "Remember that I prefer short answers with code examples.",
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

/* ─────────────────────────── chat session ──────────────────────── */

function ChatSession({
  threadId,
  initialMessages,
  props,
  activeWorker,
  onMessagesChange,
  onTurnFinished,
}: {
  threadId: string
  initialMessages: XirynMessage[]
  props: ThreadViewProps
  activeWorker: WorkerView | null
  onMessagesChange: (messages: XirynMessage[]) => void
  onTurnFinished: () => void
}) {
  const router = useRouter()
  const { status } = useWorkspace()
  const { kind, members } = props
  const [addresseeId, setAddresseeId] = React.useState(members[0]?.id)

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
        onTurnFinished()
        router.refresh()
      }, 700)
    },
  })

  React.useEffect(() => {
    onMessagesChange(messages)
  }, [messages, onMessagesChange])

  const busy = chatStatus === "submitted" || chatStatus === "streaming"

  // Catch up with turns started elsewhere (Telegram, routine, another tab)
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
  const targetAgentId = activeWorker ? activeWorker.agentId : addressee?.id
  const modelSpec = activeWorker
    ? `harness:${activeWorker.harness}`
    : (addressee?.model ?? status.defaultModel)

  const send = (text: string) => {
    clearError()
    sendMessage(
      { text, metadata: kind === "squad" ? { agentId: addressee.id } : undefined },
      { body: { agentId: targetAgentId } }
    )
    setTimeout(() => router.refresh(), 400)
  }

  const halt = () => {
    stop()
    fetch(api, { method: "DELETE" }).finally(() => router.refresh())
  }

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
      { body: { agentId: targetAgentId } }
    )
    setTimeout(() => router.refresh(), 400)
  }

  const takeoverControl = React.useMemo(
    () => ({ available: false, active: false, start: () => {}, send: answer }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kind, addressee?.id]
  )

  return (
    <TakeoverContext value={takeoverControl}>
      <div className="flex h-full min-h-0 flex-col">
        <Transcript
          messages={messages}
          members={members}
          status={chatStatus}
          isSquad={kind === "squad"}
          empty={<EmptyThread props={props} activeWorker={activeWorker} onPick={send} />}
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
                    <Link
                      href="/settings#providers"
                      className="text-rigel hover:underline"
                    >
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
            activeWorker
              ? `Message worker "${activeWorker.title}"…`
              : kind === "squad"
                ? `Message ${addressee?.name ?? "the squad"}…`
                : `Message ${props.owner.name}…`
          }
          busy={busy}
          onSend={send}
          onStop={halt}
          members={kind === "squad" && !activeWorker ? members : undefined}
          addressee={kind === "squad" && !activeWorker ? addressee : undefined}
          onAddresseeChange={setAddresseeId}
          modelSpec={modelSpec}
        />
      </div>
    </TakeoverContext>
  )
}

/* ──────────────────────────── thread ───────────────────────────── */

export function ThreadView(props: ThreadViewProps) {
  const { threadId, kind, members, initialMessages } = props
  const router = useRouter()
  const { nav, openAgentDialog, openSquadDialog } = useWorkspace()
  const [mode, setMode] = React.useState<MiddleMode>("chat")
  const [refreshKey, setRefreshKey] = React.useState(0)
  // Remembered in a cookie so the server renders the right layout first time
  const [workbenchOpen, setWorkbenchOpen] = React.useState(props.workbenchOpen)

  // Active spawned/attached worker opened in the middle screen (null = main session)
  const [activeWorker, setActiveWorker] = React.useState<WorkerView | null>(null)
  const [workerMessages, setWorkerMessages] = React.useState<XirynMessage[] | null>(null)
  const [loadingWorker, setLoadingWorker] = React.useState(false)
  const [finishingWorker, setFinishingWorker] = React.useState(false)
  const [visibleMessages, setVisibleMessages] =
    React.useState<XirynMessage[]>(initialMessages)
  const loadSeqRef = React.useRef(0)

  const configure = () => {
    if (kind === "agent") {
      const agent = nav.agents.find((a) => a.id === props.owner.id)
      if (agent) openAgentDialog({ agent })
    } else {
      const squad = nav.squads.find((s) => s.id === props.owner.id)
      if (squad) openSquadDialog({ squad })
    }
  }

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

  const selectWorker = React.useCallback(
    (worker: WorkerView) => {
      if (kind !== "agent" || !isWorkerOwnedByAgent(worker, props.owner.id)) {
        router.push(workerSessionHref(worker))
        return
      }
      const seq = ++loadSeqRef.current
      setActiveWorker(worker)
      setMode("chat")
      setLoadingWorker(true)
      setWorkerMessages(null)

      void threadMessages(worker.threadId)
        .then((saved) => {
          if (loadSeqRef.current !== seq) return
          setWorkerMessages(saved as XirynMessage[])
          setLoadingWorker(false)
        })
        .catch(() => {
          if (loadSeqRef.current !== seq) return
          setWorkerMessages([])
          setLoadingWorker(false)
        })
    },
    [kind, props.owner.id, router]
  )

  const returnToMainSession = React.useCallback(() => {
    loadSeqRef.current++
    setActiveWorker(null)
    setWorkerMessages(null)
    setLoadingWorker(false)
    setMode("chat")
  }, [])

  // Clicking the agent on the left sidebar immediately returns to its main session
  React.useEffect(() => {
    const onReturnMain = (event: Event) => {
      const detail = (event as CustomEvent<{ agentId?: string }>).detail
      if (detail?.agentId && detail.agentId !== props.owner.id) return
      returnToMainSession()
    }
    window.addEventListener("botdeck:return-main-session", onReturnMain)
    return () => window.removeEventListener("botdeck:return-main-session", onReturnMain)
  }, [props.owner.id, returnToMainSession])

  // Deep-link support: /a/<agentId>?worker=<workerId> opens that worker directly
  React.useEffect(() => {
    if (kind !== "agent") return
    const url = new URL(window.location.href)
    const workerId = url.searchParams.get("worker")
    if (!workerId) return
    url.searchParams.delete("worker")
    window.history.replaceState(null, "", url.pathname + url.search)

    const controller = new AbortController()
    void fetch(`/api/workers/${encodeURIComponent(workerId)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { worker?: WorkerView } | null) => {
        if (data?.worker && isWorkerOwnedByAgent(data.worker, props.owner.id)) {
          selectWorker(data.worker)
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [kind, props.owner.id, selectWorker])

  const markWorkerFinished = async () => {
    if (!activeWorker || finishingWorker) return
    setFinishingWorker(true)
    try {
      const res = await fetch(`/api/workers/${encodeURIComponent(activeWorker.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "finished" }),
      })
      if (!res.ok) throw new Error(`Request failed (${res.status})`)
      const data = (await res.json()) as { worker?: WorkerView }
      if (data.worker) setActiveWorker(data.worker)
      setRefreshKey((key) => key + 1)
      router.refresh()
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't mark worker finished",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setFinishingWorker(false)
    }
  }

  const handleTurnFinished = React.useCallback(() => {
    setRefreshKey((key) => key + 1)
  }, [])

  const chatPane = activeWorker ? (
    loadingWorker || workerMessages === null ? (
      <div className="grid h-full place-items-center">
        <Spinner className="text-muted-foreground" />
      </div>
    ) : (
      <ChatSession
        key={activeWorker.threadId}
        threadId={activeWorker.threadId}
        initialMessages={workerMessages}
        props={props}
        activeWorker={activeWorker}
        onMessagesChange={setVisibleMessages}
        onTurnFinished={handleTurnFinished}
      />
    )
  ) : (
    <ChatSession
      key={threadId}
      threadId={threadId}
      initialMessages={initialMessages}
      props={props}
      activeWorker={null}
      onMessagesChange={setVisibleMessages}
      onTurnFinished={handleTurnFinished}
    />
  )

  const middlePane = (
    <div
      key={activeWorker ? `worker:${activeWorker.id}` : mode}
      className="h-full min-h-0 animate-panel-enter"
    >
      {mode === "chat" || activeWorker ? (
        chatPane
      ) : (
        <IssueView
          activeAgentId={kind === "agent" ? props.owner.id : null}
          agents={issueAgents}
          onOpenWorker={selectWorker}
        />
      )}
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ThreadHeader
        props={props}
        activeWorker={activeWorker}
        finishingWorker={finishingWorker}
        messages={visibleMessages}
        mode={mode}
        onModeChange={(next) => {
          if (activeWorker) returnToMainSession()
          setMode(next)
        }}
        onReturnToMain={returnToMainSession}
        onMarkFinished={() => void markWorkerFinished()}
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
            <RightSidebar
              agentId={members[0].id}
              activeWorkerId={activeWorker?.id ?? null}
              refreshKey={refreshKey}
              onSelectWorker={selectWorker}
              onOpenIssues={() => {
                if (activeWorker) returnToMainSession()
                setMode("issues")
              }}
              onEditBot={configure}
              onClose={toggleWorkbench}
            />
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        <div className="min-h-0 flex-1">{middlePane}</div>
      )}
    </div>
  )
}

"use client"

import * as React from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport } from "ai"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeftIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  CreditCardIcon,
  DownloadIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  SettingsIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { threadMessages } from "@/actions/threads"
import { Glyph, SquadGlyph } from "@/components/glyph"
import { IssueView } from "@/components/issues/issue-view"
import type { CreateActionId } from "@/components/ghost/create-menu"
import { VoiceCallBar, type VoiceCallResult } from "@/components/ghost/voice-call-bar"
import {
  Composer,
  VOICE_CALL_EVENT,
  type VoiceCallDetail,
} from "@/components/thread/composer"
import { TakeoverContext } from "@/components/thread/takeover"
import { Transcript, type AgentLite } from "@/components/thread/transcript"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  ActivityPanel,
  formatHarnessBadge,
  isWorkerOwnedByAgent,
  SPAWN_WORKER_EVENT,
  workerSessionHref,
  type WorkerView,
} from "@/components/workbench/activity-panel"
import {
  fileKindOf,
  FileViewer,
  type ThreadFileView,
} from "@/components/workbench/file-viewer"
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

export const RIGHT_PANEL_WIDTH = 336
export const MORE_MENU_ITEMS = [
  "Edit bot",
  "Settings",
  "Plans",
  "Export Markdown",
] as const

// Pictures generated (Nano Banana / generate_image) or attached in this thread
export function threadFilesFrom(messages: readonly XirynMessage[]): ThreadFileView[] {
  const files: ThreadFileView[] = []
  for (const message of messages) {
    message.parts.forEach((part, index) => {
      if (part.type !== "file") return
      const name = part.filename ?? part.url.split("/").pop() ?? "file"
      files.push({
        id: `${message.id}:${index}`,
        name,
        url: part.url,
        kind: part.mediaType.startsWith("image/") ? "Picture" : fileKindOf(name),
      })
    })
  }
  return files.reverse()
}

function PillSwitch<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: ReadonlyArray<{ id: T; label: string }>
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="gh-switch">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-current={value === option.id ? "true" : undefined}
          onClick={() => onChange(option.id)}
          className="transition-colors duration-150"
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

const RIGHT_TABS = [
  { id: "activity", label: "Activity" },
  { id: "files", label: "Files" },
] as const satisfies ReadonlyArray<{ id: RightTab; label: string }>

const MODE_TABS = [
  { id: "chat", label: "Chat" },
  { id: "issues", label: "Issues" },
] as const satisfies ReadonlyArray<{ id: MiddleMode; label: string }>

function RightSidebar({
  agentId,
  threadId,
  activeWorkerId,
  refreshKey,
  tab,
  onTabChange,
  threadFiles,
  onSelectWorker,
  onClose,
}: {
  agentId: string
  threadId: string
  activeWorkerId: string | null
  refreshKey: number
  tab: RightTab
  onTabChange: (tab: RightTab) => void
  threadFiles: ThreadFileView[]
  onSelectWorker: (worker: WorkerView) => void
  onClose: () => void
}) {
  return (
    <aside
      style={{ width: RIGHT_PANEL_WIDTH }}
      className="flex h-full min-h-0 shrink-0 animate-panel-enter flex-col border-l border-[#1F1F23]"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 px-3">
        <PillSwitch
          label="Panel"
          value={tab}
          options={RIGHT_TABS}
          onChange={onTabChange}
        />
        <button
          type="button"
          aria-label="Close panel"
          title="Close panel"
          onClick={onClose}
          className="gh-icon-btn gh-icon-btn-round"
        >
          <XIcon className="size-4" />
        </button>
      </div>
      {/* Keep panels mounted so open files and worker polling survive tab switches */}
      <div className={cn("min-h-0 flex-1", tab !== "activity" && "hidden")}>
        <ActivityPanel
          agentId={agentId}
          activeThreadId={threadId}
          activeWorkerId={activeWorkerId}
          refreshKey={refreshKey}
          onSelectWorker={onSelectWorker}
        />
      </div>
      <div className={cn("min-h-0 flex-1", tab !== "files" && "hidden")}>
        <FileViewer threadFiles={threadFiles} />
      </div>
    </aside>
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
  const router = useRouter()
  const { openPlansDialog } = useWorkspace()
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
      <div className="flex min-w-0 items-center">
        {!activeWorker && (
          <PillSwitch
            label="Workspace view"
            value={mode}
            options={MODE_TABS}
            onChange={onModeChange}
          />
        )}
      </div>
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
        <span aria-hidden="true" />
      )}

      <div className="flex items-center justify-end gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="More" className="gh-icon-btn">
            <MoreHorizontalIcon className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onClick={onConfigure}>
              <BotIcon />
              Edit {kind === "agent" ? "bot" : "squad"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => router.push("/settings")}>
              <SettingsIcon />
              Settings
            </DropdownMenuItem>
            <DropdownMenuItem onClick={openPlansDialog}>
              <CreditCardIcon />
              Plans
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!messages.length} onClick={download}>
              <DownloadIcon />
              Export Markdown
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!messages.length} onClick={copy}>
              <CopyIcon />
              Copy as Markdown
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {onToggleWorkbench && (
          <button
            type="button"
            aria-label={workbenchOpen ? "Close panel" : "Open panel"}
            title={workbenchOpen ? "Close panel" : "Open panel"}
            aria-pressed={workbenchOpen}
            onClick={onToggleWorkbench}
            className="gh-icon-btn aria-pressed:bg-[var(--fill)] aria-pressed:text-[var(--ink)]"
          >
            <PanelRightIcon className="size-4" />
          </button>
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
  onCreate,
}: {
  threadId: string
  initialMessages: XirynMessage[]
  props: ThreadViewProps
  activeWorker: WorkerView | null
  onMessagesChange: (messages: XirynMessage[]) => void
  onTurnFinished: () => void
  onCreate: (action: CreateActionId) => void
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

  // The floating voice call bar, opened by the composer's voice wave button
  const [call, setCall] = React.useState<{ agentId: string; name: string } | null>(null)
  React.useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<VoiceCallDetail>).detail
      if (!detail?.agentId || (detail.threadId && detail.threadId !== threadId)) return
      const bot = members.find((member) => member.id === detail.agentId)
      setCall(
        (current) => current ?? { agentId: detail.agentId!, name: bot?.name ?? "Bot" }
      )
    }
    window.addEventListener(VOICE_CALL_EVENT, open)
    return () => window.removeEventListener(VOICE_CALL_EVENT, open)
  }, [threadId, members])

  const closeCall = React.useCallback(
    (_result: VoiceCallResult, failure?: string) => {
      setCall(null)
      if (failure)
        toast.add({
          type: "error",
          title: "The call brief wasn't saved",
          description: failure,
        })
      // Show the "Voice chat · MM:SS" marker and the brief the call saved
      void threadMessages(threadId)
        .then((saved) => setMessages(saved as XirynMessage[]))
        .catch(() => {})
        .finally(() => router.refresh())
    },
    [threadId, setMessages, router]
  )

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
                : `Message ${props.owner.name}`
          }
          agentId={targetAgentId ?? null}
          threadId={threadId}
          onCreate={onCreate}
          busy={busy}
          onSend={send}
          onStop={halt}
          members={kind === "squad" && !activeWorker ? members : undefined}
          addressee={kind === "squad" && !activeWorker ? addressee : undefined}
          onAddresseeChange={setAddresseeId}
          modelSpec={modelSpec}
        />
        {call && (
          <VoiceCallBar
            key={call.agentId}
            agentId={call.agentId}
            threadId={threadId}
            agentName={call.name}
            onClose={closeCall}
          />
        )}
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
  const [rightTab, setRightTab] = React.useState<RightTab>("activity")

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

  const threadFiles = React.useMemo(
    () => threadFilesFrom(visibleMessages),
    [visibleMessages]
  )

  const openPanel = (tab: RightTab) => {
    setRightTab(tab)
    if (!workbenchOpen) toggleWorkbench()
  }

  // Composer → Create menu
  const handleCreate = (action: CreateActionId) => {
    if (action === "issue") {
      if (activeWorker) returnToMainSession()
      setMode("issues")
    } else if (action === "attach") {
      if (kind === "agent") openPanel("files")
    } else if (action === "worker" && kind === "agent") {
      openPanel("activity")
      // The panel may mount this frame; let it subscribe first
      requestAnimationFrame(() => window.dispatchEvent(new Event(SPAWN_WORKER_EVENT)))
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
        onCreate={handleCreate}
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
      onCreate={handleCreate}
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
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">{middlePane}</div>
        {kind === "agent" && workbenchOpen && (
          <RightSidebar
            agentId={members[0].id}
            threadId={threadId}
            activeWorkerId={activeWorker?.id ?? null}
            refreshKey={refreshKey}
            tab={rightTab}
            onTabChange={setRightTab}
            threadFiles={threadFiles}
            onSelectWorker={selectWorker}
            onClose={toggleWorkbench}
          />
        )}
      </div>
    </div>
  )
}

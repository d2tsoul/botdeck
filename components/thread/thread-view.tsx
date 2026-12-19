"use client"

import * as React from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport, type FileUIPart } from "ai"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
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
} from "lucide-react"

import { olderMessages, threadMessages } from "@/actions/threads"
import { CopyErrorButton } from "@/components/error-reporter"
import { Glyph, SquadGlyph } from "@/components/glyph"
import { IssueView } from "@/components/issues/issue-view"
import type { CreateActionId } from "@/components/ghost/create-menu"
import { HarnessInstallCard } from "@/components/ghost/harness-install-card"
import { HarnessSignInCard } from "@/components/ghost/harness-sign-in-card"
import { OPEN_ISSUES_EVENT } from "@/components/ghost/task-card"
import { VoiceCallBar, type VoiceCallResult } from "@/components/ghost/voice-call-bar"
import {
  Composer,
  VOICE_CALL_EVENT,
  type VoiceCallDetail,
} from "@/components/thread/composer"
import { TakeoverContext } from "@/components/thread/takeover"
import {
  hasVisibleContent,
  Transcript,
  type AgentLite,
} from "@/components/thread/transcript"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  fetchAgentActivity,
  fetchAgentWorkers,
  formatHarnessBadge,
  isWorkerOwnedByAgent,
  liveSessionsCacheKey,
  SPAWN_WORKER_EVENT,
  upsertWorkerView,
  workerDisplayState,
  workersCacheKey,
  workerSessionHref,
  type LiveSessionView as LiveSessionRecord,
  type WorkerView,
} from "@/components/workbench/activity-panel"
import { fileKindOf, type ThreadFileView } from "@/components/workbench/file-viewer"
import {
  LiveSessionView,
  type LiveSessionMeta,
} from "@/components/workbench/live-session-view"
import { OPEN_MEMORY_EVENT } from "@/components/workbench/memory"
import { type RightPanelTab, useWorkspace } from "@/components/workspace/context"
import { useNotifications } from "@/components/workspace/notifier"
import type { HarnessId } from "@/db/schema"
import type { XirynMessage } from "@/lib/agent/tools"
import {
  DEFAULT_EFFORT,
  HARNESS_INSTALL_INFO,
  isEffortLevel,
  isHarnessId,
  labelForModelSpec,
  type EffortLevel,
  type HarnessStatusEntry,
} from "@/lib/harnesses/models"
import {
  getCached,
  invalidateCache,
  setCached,
  useCachedFetch,
  useStableValue,
} from "@/lib/client-cache"
import { exportFilename, threadToMarkdown } from "@/lib/export"
import { runOptimistic } from "@/lib/optimistic"
import { normalizeQuote } from "@/lib/quote"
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
}

function errorText(error: Error) {
  try {
    const parsed = JSON.parse(error.message)
    if (typeof parsed?.error === "string") return parsed.error
  } catch {}
  return error.message || "Something went wrong."
}

// "harness:agy/gemini-4-neon-medium" → "agy"; BYOK specs → null
export function harnessOfModelSpec(spec: string | null | undefined): HarnessId | null {
  const match = /^harness:(claude|agy)(?:\/|$)/i.exec(spec?.trim() ?? "")
  return match ? (match[1].toLowerCase() as HarnessId) : null
}

// The CLI a failed turn was missing (the turn route answers HTTP 428 with it)
export function missingHarnessOfError(error: Error | undefined): HarnessId | null {
  if (!error) return null
  try {
    const parsed = JSON.parse(error.message)
    return isHarnessId(parsed?.missingHarness) ? parsed.missingHarness : null
  } catch {
    return null
  }
}

// The CLI a failed turn needs sign-in for (the turn route answers HTTP 428 with it)
export function signInHarnessOfError(error: Error | undefined): HarnessId | null {
  if (!error) return null
  try {
    const parsed = JSON.parse(error.message)
    return isHarnessId(parsed?.signInHarness) ? parsed.signInHarness : null
  } catch {
    return null
  }
}

// True for HTTP 428 refusals (missing or signed-out CLI) where the server
// saved nothing and the optimistic user message must stay for resend
export function isHarnessRefusalError(error: Error | undefined): boolean {
  return Boolean(signInHarnessOfError(error) || missingHarnessOfError(error))
}

export const DEFAULT_COMPOSER_MODEL = "harness:claude/claude-opus-5-5"

/* ─────────────────────────── middle pane ───────────────────────── */

// The Right Panel lives in the workspace layout (PersistentRightPanel); this
// view only renders the center pane
type MiddleMode = "chat" | "issues"

// Transcript cache: revisiting a thread or worker session renders instantly
// How many messages a long chat opens on (the server's MESSAGE_PAGE_SIZE)
export const MESSAGE_PAGE_SIZE = 100

// Decides whether a `?message=` deep-link still needs an older page loaded
export function shouldLoadOlderForJump({
  targetId,
  messageIds,
  hasOlder,
}: {
  targetId: string | null
  messageIds: readonly string[]
  hasOlder: boolean
}): boolean {
  if (!targetId || !hasOlder || messageIds.length === 0) return false
  return !messageIds.includes(targetId)
}

export function threadMessagesKey(threadId: string): string {
  return `thread-messages:${threadId}`
}

// Reconciles server-fetched messages with the current array while keeping
// object identity stable for unchanged messages so memoized rows skip re-render.
export function mergeStableMessages(
  current: readonly XirynMessage[],
  saved: readonly XirynMessage[]
): XirynMessage[] {
  if (current.length === 0) return [...saved]
  const byId = new Map<string, XirynMessage>()
  for (const msg of current) byId.set(msg.id, msg)
  let changed = current.length !== saved.length
  const next = saved.map((item, idx) => {
    const prev = byId.get(item.id)
    if (
      prev &&
      prev.role === item.role &&
      JSON.stringify(prev.parts) === JSON.stringify(item.parts) &&
      JSON.stringify(prev.metadata ?? null) === JSON.stringify(item.metadata ?? null)
    ) {
      if (current[idx] !== prev) changed = true
      return prev
    }
    changed = true
    return item
  })
  return changed ? next : (current as XirynMessage[])
}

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
    <div
      role="group"
      aria-label={label}
      className="inline-flex gap-0.5 rounded-full bg-muted p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-current={value === option.id ? "true" : undefined}
          data-testid={`${option.id}-tab`}
          onClick={() => onChange(option.id)}
          className="h-7 cursor-pointer rounded-full px-3.5 text-[13px] text-muted-foreground transition-colors duration-150 hover:text-foreground aria-[current]:bg-background aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:shadow-xs"
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

const MODE_TABS = [
  { id: "chat", label: "Chat" },
  { id: "issues", label: "Issues" },
] as const satisfies ReadonlyArray<{ id: MiddleMode; label: string }>

/* ──────────────────────────── header ───────────────────────────── */

function ThreadHeader({
  props,
  activeWorker,
  liveSession,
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
  liveSession: LiveSessionMeta | null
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
  const workerState = activeWorker ? workerDisplayState(activeWorker) : null
  const inSubView = Boolean(activeWorker || liveSession)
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
        {!inSubView && (
          <PillSwitch
            label="Workspace view"
            value={mode}
            options={MODE_TABS}
            onChange={onModeChange}
          />
        )}
      </div>
      {activeWorker ? (
        <div className="flex min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-card/90 px-2 py-1 shadow-sm backdrop-blur-md">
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
          <div
            data-testid="worker-status"
            data-status={activeWorker.status}
            data-state={workerState}
            className="flex min-w-0 items-center gap-1.5 px-1.5 text-[12.5px]"
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                workerState === "working"
                  ? "animate-pulse-dot bg-emerald-400 text-emerald-400"
                  : workerState === "failed"
                    ? "bg-destructive"
                    : "bg-muted-foreground"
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
          {workerState === "working" && activeWorker.source !== "orchestrator" && (
            <button
              type="button"
              data-testid="worker-finish"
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
      ) : liveSession ? (
        <div className="flex min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-card/90 px-2 py-1 shadow-sm backdrop-blur-md">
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
          <div
            data-testid="live-session-status"
            data-status={liveSession.status}
            className="flex min-w-0 items-center gap-1.5 px-1.5 text-[12.5px]"
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                liveSession.status === "working"
                  ? "animate-pulse-dot bg-emerald-400 text-emerald-400"
                  : liveSession.status === "failed"
                    ? "bg-destructive"
                    : "bg-muted-foreground"
              )}
            />
            <span className="max-w-52 truncate font-medium text-foreground">
              {liveSession.title || liveSession.role || "Live session"}
            </span>
            {liveSession.model && (
              <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">
                · {liveSession.model}
              </span>
            )}
            {liveSession.phase && (
              <span className="hidden max-w-44 shrink-0 truncate text-[11px] text-muted-foreground md:inline">
                · {liveSession.phase}
              </span>
            )}
          </div>
        </div>
      ) : (
        <span aria-hidden="true" />
      )}

      <div className="flex items-center justify-end gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="More"
            className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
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
        {/* The open panel has its own close button; only offer re-opening */}
        {onToggleWorkbench && !workbenchOpen && (
          <button
            type="button"
            aria-label="Open panel"
            title="Open panel"
            onClick={onToggleWorkbench}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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
    const workerState = workerDisplayState(activeWorker)
    return (
      <div className="flex flex-col items-center gap-4 pt-[10vh] text-center">
        <Glyph seed={props.owner.glyphs[0]} className="size-14 rounded-2xl" />
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold tracking-tight">{activeWorker.title}</h2>
          <p className="text-[13px] text-muted-foreground">
            {formatHarnessBadge(activeWorker.harness)}
            {activeWorker.issueIdentifier ? ` · ${activeWorker.issueIdentifier}` : ""}
            {activeWorker.cwd ? ` · ${activeWorker.cwd}` : ""}
          </p>
        </div>
        <p className="max-w-md text-[13px] text-muted-foreground">
          {activeWorker.source === "orchestrator"
            ? "Run by the orchestrator. Its output shows here as it arrives."
            : workerState === "working"
              ? "Send instructions to guide this worker live."
              : "This worker is done. Send a message to pick it up again."}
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
        {props.kind === "agent" ? (
          <Glyph seed={props.owner.glyphs[0]} className="relative size-16" />
        ) : (
          <SquadGlyph seeds={props.owner.glyphs} className="relative size-16" />
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[20px] font-medium text-foreground">{props.owner.name}</h2>
        <p className="text-[13px] text-muted-foreground">{props.owner.subtitle}</p>
      </div>
      <div className="grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {suggestions.slice(0, 4).map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            onClick={() => onPick(suggestion)}
            className="interactive-card rounded-lg border border-border bg-card px-3 py-2.5 text-left text-[12.5px] leading-snug text-muted-foreground hover:border-input hover:text-foreground"
          >
            {suggestion}
          </button>
        ))}
      </div>
    </div>
  )
}

/* ─────────────────────────── chat session ──────────────────────── */

// A message sent while the bot answered that the reply doesn't show yet.
// `after`: how many messages the thread had when it was sent.
type PendingSteer = {
  id: string
  text: string
  images: FileUIPart[]
  after: number
}

// A message waiting for the bot, drawn as the person's own bubble
function pendingMessage(queued: PendingSteer): XirynMessage {
  return {
    id: queued.id,
    role: "user",
    parts: [
      ...(queued.text ? [{ type: "text" as const, text: queued.text }] : []),
      ...queued.images,
    ],
  }
}

// Places a pre-text batched user message right before any trailing assistant
// placeholder so the live stream keeps updating the active assistant reply in
// place without closing or reattaching.
function insertBatchedUserMessage(
  prev: XirynMessage[],
  userMsg: XirynMessage
): XirynMessage[] {
  if (prev.some((m) => m.id === userMsg.id)) return prev
  let end = prev.length
  while (end > 0 && prev[end - 1].role === "assistant") {
    end--
  }
  const trailingAssistants = prev
    .slice(end)
    .filter((m, index, arr) => index === arr.length - 1 || hasVisibleContent(m))
  return [...prev.slice(0, end), userMsg, ...trailingAssistants]
}

function ChatSession({
  threadId,
  initialMessages,
  props,
  activeWorker,
  welcome = false,
  jumpMessageId = null,
  onMessagesChange,
  onTurnFinished,
  onCreate,
}: {
  threadId: string
  initialMessages: XirynMessage[]
  props: ThreadViewProps
  activeWorker: WorkerView | null
  welcome?: boolean
  jumpMessageId?: string | null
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
          body: {
            message: messages[messages.length - 1],
            agentId: body?.agentId,
            model: body?.model,
            effort: body?.effort,
          },
        }),
        prepareReconnectToStreamRequest: () => ({ api }),
      }),
    [api]
  )

  const lastErrorRef = React.useRef<Error | undefined>(undefined)
  const batchedRestartRef = React.useRef(false)
  const batchSeqRef = React.useRef(0)
  const [reattaching, setReattaching] = React.useState(false)

  const {
    messages,
    sendMessage,
    regenerate,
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
    onError: (err) => {
      if (batchedRestartRef.current) return
      lastErrorRef.current = err
    },
    onFinish: ({ isError }) => {
      if (batchedRestartRef.current) return
      const turnError = isError ? lastErrorRef.current : undefined
      lastErrorRef.current = undefined
      // Keep the optimistic user message in place when a turn is refused with
      // 428 (sign-in / install) so the card can resend it via regenerate()
      if (isHarnessRefusalError(turnError)) return
      // Steering the bot never read starts the next turn on the server
      const unreadSteering = pendingSteersRef.current.length > 0
      // The server settles the run (ledger, preview) just after the last chunk
      setTimeout(
        () => {
          onTurnFinished()
          // Only refresh the App Router RSC tree when the thread still lacks a
          // server-generated title; otherwise skip the full-page re-render.
          if (!props.title) {
            React.startTransition(() => router.refresh())
          }
          // Saved replies have ```ghost-task blocks swapped for real task cards
          if (busyRef.current) return
          void threadMessages(threadId)
            .then((saved) => {
              if (busyRef.current) return
              setMessages((current) =>
                mergeStableMessages(current, saved as XirynMessage[])
              )
              // Pick up the turn the leftover steering started
              if (unreadSteering) return resumeStream()
            })
            .catch(() => {})
        },
        unreadSteering ? 250 : 500
      )
    },
  })

  // Messages sent to the running turn, shown last until the reply shows
  // where the bot read them, or the next turn starts with them
  const [steers, setSteers] = React.useState<PendingSteer[]>([])
  const pendingSteers = React.useMemo(
    () =>
      steers.filter((queued) => {
        // Live, the reply carries it as a part; saved, it's its own message
        const read = messages.some(
          (message) =>
            message.id === queued.id ||
            message.parts.some(
              (part) =>
                part.type === "data-steer" &&
                (("id" in part && part.id === queued.id) ||
                  (part.data as { id?: unknown } | undefined)?.id === queued.id)
            )
        )
        if (read) return false
        // Leftover steering comes back as the next turn's message: its text
        // and its pictures (a blank text alone would match any message)
        return !messages.slice(queued.after).some((message) => {
          if (message.role !== "user") return false
          const urls = message.parts.flatMap((part) =>
            part.type === "file" ? [part.url] : []
          )
          return (
            (!queued.text ||
              message.parts.some(
                (part) => part.type === "text" && part.text.includes(queued.text)
              )) &&
            queued.images.every((image) => urls.includes(image.url))
          )
        })
      }),
    [messages, steers]
  )
  const pendingSteersRef = React.useRef(pendingSteers)
  React.useEffect(() => {
    pendingSteersRef.current = pendingSteers
  }, [pendingSteers])

  // Sends a message to the running turn. If the turn has just ended (409)
  // it goes as a normal message instead. Resolves false when it couldn't be
  // sent: the composer gets the text and pictures back.
  const steer = async ({
    text,
    images = [],
  }: {
    text: string
    images?: FileUIPart[]
  }) => {
    const id = crypto.randomUUID()
    setSteers((queued) => [...queued, { id, text, images, after: messages.length }])
    const response = await fetch(api, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, text, images }),
    }).catch(() => null)
    const status = response?.status ?? 0
    if (status >= 200 && status < 300) {
      const data = (await response?.json().catch(() => null)) as {
        batched?: boolean
      } | null
      if (data?.batched) {
        if (
          chatStatusRef.current === "submitted" ||
          chatStatusRef.current === "streaming"
        ) {
          clearError()
          const batchedUser = pendingMessage({ id, text, images, after: 0 })
          setMessages((prev) => insertBatchedUserMessage(prev, batchedUser))
          return true
        }
        const seq = ++batchSeqRef.current
        batchedRestartRef.current = true
        setReattaching(true)
        try {
          await stop()
          clearError()
          if (batchSeqRef.current !== seq) return true
          const saved = await threadMessages(threadId).catch(() => null)
          if (batchSeqRef.current !== seq) return true
          if (saved) setMessages(saved as XirynMessage[])
          batchedRestartRef.current = false
          await resumeStream()
        } catch {
          // Server already saved the batched user message; stay quiet
        } finally {
          if (batchSeqRef.current === seq) {
            batchedRestartRef.current = false
            setReattaching(false)
          }
        }
      }
      return true
    }
    setSteers((queued) => queued.filter((old) => old.id !== id))
    if (status === 409) return send(text, images)
    toast.add({
      type: "error",
      title:
        status >= 500
          ? "Couldn't save your message. Try again."
          : "Couldn't send the message. Try again.",
    })
    return false
  }

  React.useEffect(() => {
    setCached(threadMessagesKey(threadId), messages)
    onMessagesChange(messages)
  }, [threadId, messages, onMessagesChange])

  const busy = chatStatus === "submitted" || chatStatus === "streaming" || reattaching

  // Catch up with turns started elsewhere (Telegram, routine, another tab)
  const { listen } = useNotifications()
  const chatStatusRef = React.useRef(chatStatus)
  const busyRef = React.useRef(busy)
  React.useEffect(() => {
    chatStatusRef.current = chatStatus
    busyRef.current = busy
  }, [chatStatus, busy])
  React.useEffect(
    () =>
      listen((event) => {
        if (event.type === "memory-saved" && event.threadId === threadId) {
          if (busyRef.current || batchedRestartRef.current) return
          void threadMessages(threadId)
            .then((saved) => {
              if (busyRef.current) return
              setMessages(saved as XirynMessage[])
            })
            .catch(() => {})
          return
        }
        if (event.type !== "turn-started" || event.threadId !== threadId) return
        if (busyRef.current || batchedRestartRef.current) return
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

  // The composer's model and effort, remembered per bot
  const choiceKey = targetAgentId ?? threadId
  const [stored, setStored] = React.useState<{
    key: string
    model: string | null
    effort: EffortLevel
  } | null>(null)
  React.useEffect(() => {
    let model: string | null = null
    let savedEffort: string | null = null
    try {
      model = localStorage.getItem(`ghost:model:${choiceKey}`)
      savedEffort = localStorage.getItem(`ghost:effort:${choiceKey}`)
    } catch {}
    // Restoring from browser storage is exactly what effects are for
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStored({
      key: choiceKey,
      model,
      effort: isEffortLevel(savedEffort) ? savedEffort : DEFAULT_EFFORT,
    })
  }, [choiceKey])
  const current = stored?.key === choiceKey ? stored : null
  // A worker always runs on its own CLI
  const selectedModel =
    (activeWorker ? modelSpec : current?.model || modelSpec) || DEFAULT_COMPOSER_MODEL
  const effort = current?.effort ?? DEFAULT_EFFORT

  // Which CLIs are installed, kept live so an install shows without a restart
  const [harnesses, setHarnesses] = React.useState<Record<HarnessId, boolean>>(
    status.harnesses
  )
  React.useEffect(() => {
    let cancelled = false
    fetch("/api/harnesses")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { harnesses?: { id: HarnessId; installed: boolean }[] } | null) => {
        if (cancelled || !Array.isArray(data?.harnesses)) return
        const live = Object.fromEntries(
          data.harnesses.map((harness) => [harness.id, harness.installed])
        ) as Partial<Record<HarnessId, boolean>>
        setHarnesses((known) => ({ ...known, ...live }))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const [installProposal, setInstallProposal] = React.useState<{
    harness: HarnessId
    modelLabel: string
  } | null>(null)
  const [signInProposal, setSignInProposal] = React.useState<{
    harness: HarnessId
    resend: boolean
  } | null>(null)
  const resendingRef = React.useRef(false)
  const proposeInstallFor = (spec: string) => {
    const harness = harnessOfModelSpec(spec)
    if (!harness || harnesses[harness]) return false
    setInstallProposal({ harness, modelLabel: labelForModelSpec(spec) })
    return true
  }

  const handleModelChange = (spec: string) => {
    setStored({ key: choiceKey, model: spec, effort })
    try {
      localStorage.setItem(`ghost:model:${choiceKey}`, spec)
    } catch {}
    if (!proposeInstallFor(spec)) setInstallProposal(null)
    setSignInProposal(null)
  }

  const handleEffortChange = (next: EffortLevel) => {
    setStored({ key: choiceKey, model: current?.model ?? null, effort: next })
    try {
      localStorage.setItem(`ghost:effort:${choiceKey}`, next)
    } catch {}
  }

  const turnBody = {
    agentId: targetAgentId,
    model: activeWorker ? undefined : selectedModel,
    effort,
  }

  const resyncThreadMessages = () => {
    if (busyRef.current) return
    void threadMessages(threadId)
      .then((saved) => {
        if (busyRef.current) return
        setMessages((current) => mergeStableMessages(current, saved as XirynMessage[]))
      })
      .catch(() => {})
  }

  const resendWaitingMessage = () => {
    if (busyRef.current || resendingRef.current || messages.at(-1)?.role !== "user") {
      return
    }
    resendingRef.current = true
    void regenerate({ body: turnBody }).finally(() => {
      resendingRef.current = false
    })
  }

  const handleInstalled = (harness: HarnessId) => {
    const hadFailedTurn = missingHarnessOfError(error) === harness
    setHarnesses((known) => ({ ...known, [harness]: true }))
    setInstallProposal(null)
    clearError()
    const info = HARNESS_INSTALL_INFO[harness]
    toast.add({
      type: "success",
      title: `${info.name} installed`,
      description: info.signInHint,
    })
    router.refresh()
    void fetch("/api/harnesses/status", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { harnesses?: HarnessStatusEntry[] } | null) => {
        const entry = data?.harnesses?.find((item) => item.id === harness)
        if (entry?.installed && !entry.signedIn) {
          setSignInProposal({ harness, resend: hadFailedTurn })
          return
        }
        if (hadFailedTurn && entry?.installed && entry.signedIn) {
          resendWaitingMessage()
          return
        }
        if (hadFailedTurn) resyncThreadMessages()
      })
      .catch(() => {
        if (hadFailedTurn) resyncThreadMessages()
      })
  }

  // Returns false (keeping the draft) when the model's CLI must be installed first
  const send = (text: string, files: FileUIPart[] = [], quote?: string) => {
    if (proposeInstallFor(selectedModel)) return false
    setSignInProposal(null)
    clearError()
    const normalizedQuote = quote ? normalizeQuote(quote) : null
    const metadata =
      kind === "squad" || normalizedQuote
        ? {
            ...(kind === "squad" && { agentId: addressee.id }),
            ...(normalizedQuote && { quote: normalizedQuote }),
          }
        : undefined
    // A message can be pictures alone, with no text part
    sendMessage(text ? { text, files, metadata } : { files, metadata }, {
      body: turnBody,
    })
    return true
  }

  const halt = () => {
    ++batchSeqRef.current
    batchedRestartRef.current = false
    setReattaching(false)
    // Unread steering isn't lost: the server starts the next turn with it
    void runOptimistic({
      apply: stop,
      request: () => fetch(api, { method: "DELETE" }),
      // The stream is already stopped on screen; nothing to put back
      revert: () => {},
      onError: (error) =>
        toast.add({
          type: "error",
          title: "Couldn't stop the bot",
          description: error.message,
        }),
    })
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
      { body: turnBody }
    )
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

  // A turn refused for a missing CLI offers the install instead of failing
  const errorHarness = missingHarnessOfError(error)
  const installCard =
    installProposal ??
    (errorHarness
      ? { harness: errorHarness, modelLabel: labelForModelSpec(selectedModel) }
      : null)

  // A turn refused for a signed-out CLI offers sign-in instead of failing
  const signInErrorHarness = signInHarnessOfError(error)
  const signInCard = installCard
    ? null
    : signInErrorHarness
      ? { harness: signInErrorHarness, resend: true }
      : signInProposal

  const handleSignedIn = () => {
    const shouldResend = Boolean(signInCard?.resend)
    setSignInProposal(null)
    clearError()
    router.refresh()
    if (shouldResend) resendWaitingMessage()
  }

  // A long chat opens on its latest page; scrolling to the top prepends the
  // page before it until there is none left
  const [hasOlder, setHasOlder] = React.useState(
    initialMessages.length >= MESSAGE_PAGE_SIZE
  )
  const firstId = messages[0]?.id
  const loadingOlderRef = React.useRef(false)
  const loadOlder = React.useCallback(async () => {
    if (!firstId || loadingOlderRef.current) return
    loadingOlderRef.current = true
    try {
      const older = (await olderMessages(threadId, firstId)) as XirynMessage[]
      if (older.length < MESSAGE_PAGE_SIZE) setHasOlder(false)
      if (older.length === 0) return
      let added = true
      setMessages((current) => {
        const known = new Set(current.map((message) => message.id))
        const fresh = older.filter((message) => !known.has(message.id))
        if (fresh.length === 0) {
          added = false
          return current
        }
        return [...fresh, ...current]
      })
      if (!added) setHasOlder(false)
    } catch {
      setHasOlder(false)
    } finally {
      loadingOlderRef.current = false
    }
  }, [threadId, firstId, setMessages])

  // Opening a chat with `?message=<id>` loads older pages until the target
  // message is present or there are no older pages left
  React.useEffect(() => {
    if (
      !shouldLoadOlderForJump({
        targetId: jumpMessageId,
        messageIds: messages.map((message) => message.id),
        hasOlder,
      })
    ) {
      return
    }
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void loadOlder()
    })
    return () => {
      cancelled = true
    }
  }, [jumpMessageId, messages, hasOlder, loadOlder])

  return (
    <TakeoverContext value={takeoverControl}>
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <Transcript
          onLoadOlder={hasOlder ? loadOlder : undefined}
          messages={messages}
          members={members}
          status={reattaching && chatStatus === "ready" ? "submitted" : chatStatus}
          isSquad={kind === "squad"}
          pending={pendingSteers.map(pendingMessage)}
          pendingCount={pendingSteers.length}
          empty={<EmptyThread props={props} activeWorker={activeWorker} onPick={send} />}
          footer={
            pendingSteers.length > 0 ? null : installCard ? (
              <HarnessInstallCard
                key={installCard.harness}
                harness={installCard.harness}
                modelLabel={installCard.modelLabel}
                onInstalled={handleInstalled}
                onDismiss={() => {
                  const hadFailedTurn = Boolean(errorHarness)
                  setInstallProposal(null)
                  clearError()
                  if (hadFailedTurn) resyncThreadMessages()
                }}
              />
            ) : signInCard ? (
              <HarnessSignInCard
                key={signInCard.harness}
                harness={signInCard.harness}
                botName={addressee?.name ?? props.owner.name}
                onSignedIn={handleSignedIn}
                onDismiss={() => {
                  const hadFailedTurn = Boolean(signInCard.resend)
                  setSignInProposal(null)
                  clearError()
                  if (hadFailedTurn) resyncThreadMessages()
                }}
              />
            ) : error ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[13px]">
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="font-medium text-destructive">The turn failed</span>
                  <span className="break-words text-muted-foreground">
                    {errorText(error)}
                  </span>
                  {!status.ready && (
                    <Link
                      href="/settings#providers"
                      className="text-primary hover:underline"
                    >
                      Configure a model provider →
                    </Link>
                  )}
                </div>
                <CopyErrorButton getText={() => `The turn failed\n${errorText(error)}`} />
              </div>
            ) : null
          }
        />
        <Composer
          draftKey={threadId}
          autoFocus={welcome}
          disabled={activeWorker?.source === "orchestrator"}
          placeholder={
            activeWorker?.source === "orchestrator"
              ? "Run by the orchestrator"
              : activeWorker
                ? `Message worker "${activeWorker.title}"…`
                : kind === "squad"
                  ? `Message ${addressee?.name ?? "the squad"}…`
                  : welcome
                    ? `Say hi to ${props.owner.name}`
                    : `Message ${props.owner.name}`
          }
          agentId={targetAgentId ?? null}
          threadId={threadId}
          onCreate={onCreate}
          busy={busy}
          onSend={send}
          onStop={halt}
          onSteer={steer}
          members={kind === "squad" && !activeWorker ? members : undefined}
          addressee={kind === "squad" && !activeWorker ? addressee : undefined}
          onAddresseeChange={setAddresseeId}
          modelSpec={modelSpec}
          selectedModel={selectedModel}
          onModelChange={activeWorker ? undefined : handleModelChange}
          effort={effort}
          onEffortChange={handleEffortChange}
          harnesses={harnesses}
          providerOptions={status.providerOptions}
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
  const { threadId, kind, initialMessages } = props
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const {
    nav,
    openAgentDialog,
    openSquadDialog,
    rightPanelOpen,
    setRightPanelOpen,
    setRightPanelTab,
    setActiveThreadFiles,
    bumpWorkersRefresh,
  } = useWorkspace()
  const [mode, setMode] = React.useState<MiddleMode>("chat")
  // Opening another thread lands on its chat (render-time reset, no remount)
  const [modeThreadId, setModeThreadId] = React.useState(threadId)
  if (modeThreadId !== threadId) {
    setModeThreadId(threadId)
    setMode("chat")
  }

  // Deep-linking to a message (`?message=<id>`) switches back to the chat view
  const messageParam = searchParams.get("message")
  const [seenMessageParam, setSeenMessageParam] = React.useState<string | null>(
    messageParam
  )
  if (messageParam !== seenMessageParam) {
    setSeenMessageParam(messageParam)
    if (messageParam && mode !== "chat") setMode("chat")
  }

  // First-run handoff (?welcome=1): keep the "Say hi" hint for this visit and
  // strip the query param from the URL without reloading.
  const welcomeParam = kind === "agent" && searchParams.get("welcome") === "1"
  const [welcomeThreadId, setWelcomeThreadId] = React.useState<string | null>(
    welcomeParam ? threadId : null
  )
  if (welcomeParam && welcomeThreadId !== threadId) {
    setWelcomeThreadId(threadId)
  }
  React.useEffect(() => {
    if (!welcomeParam) return
    const next = new URLSearchParams(searchParams.toString())
    next.delete("welcome")
    const query = next.toString()
    React.startTransition(() =>
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    )
  }, [welcomeParam, searchParams, pathname, router])

  // Active spawned/attached worker opened in the middle screen (null = main
  // session). The URL (?worker=<id>) is the source of truth, so the persistent
  // Right Panel can highlight it and navigation stays shareable.
  const workerParam = kind === "agent" ? searchParams.get("worker") : null
  const sessionParam =
    kind === "agent" && !workerParam ? searchParams.get("session") : null
  const taskParam = sessionParam ? searchParams.get("task") : null
  const parentParam = sessionParam ? searchParams.get("parent") : null
  const [loadedWorker, setActiveWorker] = React.useState<WorkerView | null>(null)
  const [liveSessionMetaState, setLiveSessionMetaState] = React.useState<{
    key: string
    meta: LiveSessionMeta
  } | null>(null)
  // Read-only view of the Activity panel's worker list, so a worker that ends
  // in the background (turn end, reconcile, orchestrator) updates this page too
  const workersKey = kind === "agent" ? workersCacheKey(props.owner.id) : null
  const liveSessionsKey = kind === "agent" ? liveSessionsCacheKey(props.owner.id) : null
  const { data: cachedWorkers } = useCachedFetch<WorkerView[]>(
    workersKey,
    () => fetchAgentWorkers(props.owner.id),
    { enabled: false }
  )
  const { data: cachedLiveSessions } = useCachedFetch<LiveSessionRecord[]>(
    liveSessionsKey,
    async () => (await fetchAgentActivity(props.owner.id)).liveSessions,
    { enabled: false }
  )
  const activeLiveKey = sessionParam ? `${sessionParam}:${taskParam ?? ""}` : null
  const initialLiveSession = React.useMemo(
    () =>
      sessionParam
        ? (cachedLiveSessions?.find(
            (s) =>
              s.conversationId === sessionParam && (!taskParam || s.taskId === taskParam)
          ) ?? null)
        : null,
    [cachedLiveSessions, sessionParam, taskParam]
  )
  const activeLiveMeta: LiveSessionMeta | null = sessionParam
    ? liveSessionMetaState?.key === activeLiveKey
      ? liveSessionMetaState.meta
      : {
          status: initialLiveSession?.status ?? "working",
          phase: initialLiveSession?.phase ?? null,
          title:
            initialLiveSession?.title ??
            (taskParam ? `Workflow ${taskParam}` : `Session ${sessionParam.slice(0, 8)}`),
          model: initialLiveSession?.model ?? null,
          role: initialLiveSession?.role ?? (taskParam ? "Workflow" : "Subagent"),
        }
    : null
  const handleLiveStatusChange = React.useCallback(
    (meta: LiveSessionMeta) => {
      if (!activeLiveKey) return
      setLiveSessionMetaState({ key: activeLiveKey, meta })
    },
    [activeLiveKey]
  )
  const cachedWorker = loadedWorker
    ? cachedWorkers?.find((w) => w.id === loadedWorker.id)
    : undefined
  // Newest wins: the panel list or the worker this page loaded or wrote
  const currentWorker =
    cachedWorker && loadedWorker && cachedWorker.updatedAt >= loadedWorker.updatedAt
      ? cachedWorker
      : loadedWorker
  const activeWorker =
    currentWorker && currentWorker.id === workerParam ? currentWorker : null
  const workerPending = Boolean(workerParam) && !activeWorker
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

  const toggleWorkbench = () => setRightPanelOpen(!rightPanelOpen)

  // Loads a worker's transcript into the middle pane (cached ones show at once)
  const openWorkerInPlace = React.useCallback((worker: WorkerView) => {
    const seq = ++loadSeqRef.current
    const cached = getCached<XirynMessage[]>(threadMessagesKey(worker.threadId))
    setActiveWorker(worker)
    setMode("chat")
    setWorkerMessages(cached ?? null)
    setLoadingWorker(!cached)

    // Always revalidate so a cached transcript picks up background messages
    void threadMessages(worker.threadId)
      .then((saved) => {
        const fresh = saved as XirynMessage[]
        setCached(threadMessagesKey(worker.threadId), fresh)
        if (loadSeqRef.current !== seq) return
        setWorkerMessages(fresh)
        setLoadingWorker(false)
      })
      .catch(() => {
        if (loadSeqRef.current !== seq) return
        // Keep the cached transcript when a background refresh fails
        if (!cached) setWorkerMessages([])
        setLoadingWorker(false)
      })
  }, [])

  // Every worker selection (Right Panel, Issues, spawn) goes through the URL
  const selectWorker = React.useCallback(
    (worker: WorkerView) => {
      React.startTransition(() => router.push(workerSessionHref(worker)))
    },
    [router]
  )

  const returnToMainSession = React.useCallback(() => {
    loadSeqRef.current++
    setMode("chat")
    if (workerParam || sessionParam || taskParam || parentParam) {
      React.startTransition(() => router.replace(pathname))
    }
  }, [pathname, router, workerParam, sessionParam, taskParam, parentParam])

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

  // /a/<agentId>?worker=<workerId> opens that worker in the middle pane
  const activeWorkerId = activeWorker?.id ?? null
  React.useEffect(() => {
    if (!workerParam || workerParam === activeWorkerId) return

    const controller = new AbortController()
    void fetch(`/api/workers/${encodeURIComponent(workerParam)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { worker?: WorkerView } | null) => {
        if (data?.worker && isWorkerOwnedByAgent(data.worker, props.owner.id)) {
          openWorkerInPlace(data.worker)
        } else {
          // Unknown or foreign worker: fall back to the main session
          React.startTransition(() => router.replace(pathname))
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [workerParam, activeWorkerId, props.owner.id, openWorkerInPlace, pathname, router])

  // Writes a worker to this page and the Activity panel in one render.
  // Invalidating first drops any in-flight poll that started before the
  // change, so its stale row can't land after this write.
  const writeWorker = (worker: WorkerView) => {
    setActiveWorker(worker)
    if (!workersKey) return
    const list = getCached<WorkerView[]>(workersKey)
    invalidateCache(workersKey)
    if (list) setCached(workersKey, upsertWorkerView(list, worker))
  }

  const markWorkerFinished = async () => {
    if (!activeWorker || finishingWorker) return
    const previous = activeWorker
    setFinishingWorker(true)
    const res = await runOptimistic({
      apply: () => writeWorker({ ...previous, status: "finished" }),
      request: () =>
        fetch(`/api/workers/${encodeURIComponent(previous.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "finished" }),
        }),
      revert: () => writeWorker(previous),
      onError: (error) =>
        toast.add({
          type: "error",
          title: "Couldn't mark worker finished",
          description: error.message,
        }),
    })
    setFinishingWorker(false)
    if (!res) return
    const data = (await res.json().catch(() => ({}))) as { worker?: WorkerView }
    if (data.worker) writeWorker(data.worker)
    bumpWorkersRefresh()
  }

  // Stable reference while streaming text-only chunks, so the shared context
  // (and every consumer) only updates when the file list actually changes
  const threadFiles = useStableValue(
    React.useMemo(() => threadFilesFrom(visibleMessages), [visibleMessages])
  )

  // Feed the persistent Files tab's "From this thread" list
  React.useEffect(() => {
    setActiveThreadFiles(threadFiles)
  }, [threadFiles, setActiveThreadFiles])
  React.useEffect(() => () => setActiveThreadFiles([]), [setActiveThreadFiles])

  const openPanel = React.useCallback(
    (tab: RightPanelTab) => {
      setRightPanelTab(tab)
      if (!rightPanelOpen) setRightPanelOpen(true)
    },
    [rightPanelOpen, setRightPanelOpen, setRightPanelTab]
  )

  // Clicking a "Remembered: …" line opens the right panel on the Memory tab
  React.useEffect(() => {
    const openMemory = () => {
      if (kind === "agent") openPanel("memory")
    }
    window.addEventListener(OPEN_MEMORY_EVENT, openMemory)
    return () => window.removeEventListener(OPEN_MEMORY_EVENT, openMemory)
  }, [kind, openPanel])

  // "Open in Issues →" on a task card jumps to the Issues tab
  React.useEffect(() => {
    const openIssues = () => {
      if (workerParam || sessionParam) returnToMainSession()
      setMode("issues")
    }
    window.addEventListener(OPEN_ISSUES_EVENT, openIssues)
    return () => window.removeEventListener(OPEN_ISSUES_EVENT, openIssues)
  }, [workerParam, sessionParam, returnToMainSession])

  // Composer → Create menu
  const handleCreate = (action: CreateActionId) => {
    if (action === "issue") {
      if (workerParam || sessionParam) returnToMainSession()
      setMode("issues")
    } else if (action === "attach") {
      if (kind === "agent") openPanel("files")
    } else if (action === "worker" && kind === "agent") {
      openPanel("activity")
      // The panel may mount this frame; let it subscribe first
      requestAnimationFrame(() => window.dispatchEvent(new Event(SPAWN_WORKER_EVENT)))
    }
  }

  const handleTurnFinished = bumpWorkersRefresh

  const chatPane =
    activeWorker || workerPending ? (
      !activeWorker || loadingWorker || workerMessages === null ? (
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
        welcome={kind === "agent" && welcomeThreadId === threadId}
        jumpMessageId={messageParam}
        onMessagesChange={setVisibleMessages}
        onTurnFinished={handleTurnFinished}
        onCreate={handleCreate}
      />
    )

  const middlePane = (
    <div
      key={
        workerParam
          ? `worker:${workerParam}`
          : sessionParam
            ? `session:${sessionParam}:${taskParam ?? ""}`
            : mode
      }
      className="h-full min-h-0 animate-panel-enter overflow-hidden"
    >
      {sessionParam ? (
        <LiveSessionView
          conversationId={sessionParam}
          taskId={taskParam}
          parentSessionId={parentParam}
          initialSession={initialLiveSession}
          onStatusChange={handleLiveStatusChange}
          onReturnToMain={returnToMainSession}
        />
      ) : mode === "chat" || workerParam ? (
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
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ThreadHeader
        props={props}
        activeWorker={activeWorker}
        liveSession={activeLiveMeta}
        finishingWorker={finishingWorker}
        messages={sessionParam ? [] : visibleMessages}
        mode={mode}
        onModeChange={(next) => {
          if (workerParam || sessionParam) returnToMainSession()
          setMode(next)
        }}
        onReturnToMain={returnToMainSession}
        onMarkFinished={() => void markWorkerFinished()}
        onConfigure={configure}
        workbenchOpen={rightPanelOpen}
        onToggleWorkbench={kind === "agent" ? toggleWorkbench : undefined}
      />
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{middlePane}</div>
    </div>
  )
}

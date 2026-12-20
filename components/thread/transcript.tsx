"use client"

import * as React from "react"
import { useSearchParams } from "next/navigation"
import type { ChatStatus } from "ai"
import {
  AlarmClockIcon,
  BrainIcon,
  ShieldCheckIcon,
  Undo2Icon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  CornerDownRightIcon,
  FileTextIcon,
  SendIcon,
  SmilePlusIcon,
} from "lucide-react"
import { parseMarkdownIntoBlocks } from "streamdown"
import { useStickToBottomContext } from "use-stick-to-bottom"

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation"
import { Message, MessageContent } from "@/components/ai-elements/message"
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "@/components/ai-elements/reasoning"

import { BotThinkingSticker } from "@/components/ghost/bot-thinking-sticker"
import { ImageCard } from "@/components/ghost/image-card"
import { useImageViewer, type ViewerImage } from "@/components/ghost/image-viewer"
import { writeClipboard } from "@/components/ghost/markdown-cards"
import {
  MetricCard,
  parseMetricCard,
  type MetricItem,
} from "@/components/ghost/metric-card"
import { PriceCard } from "@/components/ghost/price-card"
import {
  parseTaskCardBlock,
  TaskCard,
  type TaskCardItem,
} from "@/components/ghost/task-card"
import { TodoList, type TodoStep } from "@/components/ghost/todo-list"
import { Glyph } from "@/components/glyph"
import { AddToChat } from "@/components/thread/add-to-chat"
import { Markdown } from "@/components/thread/markdown"
import { ToolCall, toolName, type ToolPart } from "@/components/thread/tool-call"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { REACTION_EMOJI, type ReactionEmoji } from "@/db/schema"
import { openMemoryInPanel } from "@/components/workbench/memory"
import { stepStatusLabel, type WorkingStep } from "@/lib/agent/batch"
import type { MemorySavedData, SideReplyData, XirynMessage } from "@/lib/agent/tools"
import {
  normalizeMarketSymbol,
  normalizeMarketWindow,
  type MarketSnapshot,
  type MarketWindow,
} from "@/lib/market"
import { quoteOf } from "@/lib/quote"
import { cn } from "@/lib/utils"

export type AgentLite = {
  id: string
  name: string
  role: string
  glyph: string
  model: string | null
  effort?: string | null
  avatarUrl?: string | null
}

type Part = XirynMessage["parts"][number]

/* ─────────────────────── Ghost chat helpers ─────────────────────── */

// Tools that ask the person something keep their own card in the chat
const INTERACTIVE_TOOLS = new Set([
  "request_takeover",
  "request_payment_approval",
  "request_secret",
])

export function humanizeToolName(name: string): string {
  const words = name.replace(/[_-]+/g, " ").trim()
  return words ? words[0].toUpperCase() + words.slice(1) : "Step"
}

// A run of tool calls read as the bot's plan: finished calls are done, the
// first unfinished one is "doing" while the turn streams, the rest are to do
export function todoStepsFromTools(
  parts: readonly Pick<ToolPart, "type" | "toolCallId" | "state">[],
  live: boolean
): TodoStep[] {
  let doingTaken = !live
  return parts.map((part) => {
    const finished = part.state === "output-available" || part.state === "output-error"
    let state: TodoStep["state"] = "done"
    if (!finished) {
      state = doingTaken ? "todo" : "doing"
      doingTaken = true
    }
    return {
      id: part.toolCallId,
      label: humanizeToolName(part.type.slice("tool-".length)),
      state,
    }
  })
}

export function formatVoiceDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const mm = String(Math.floor(total / 60)).padStart(2, "0")
  const ss = String(total % 60).padStart(2, "0")
  return `${mm}:${ss}`
}

// Set by the voice call bar on the message that closes a call
export function voiceCallDuration(
  message: Pick<XirynMessage, "metadata">
): number | null {
  const voice = (message.metadata as { voiceCall?: { durationMs?: unknown } } | undefined)
    ?.voiceCall
  return typeof voice?.durationMs === "number" ? voice.durationMs : null
}

export function VoiceChatMarker({ durationMs }: { durationMs: number }) {
  return (
    <div className="flex items-center justify-center gap-1.5 py-1 text-[12px] text-[#9A9AA0] tabular-nums">
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="none">
        {[2, 5, 8, 11, 14].map((x, i) => (
          <path
            key={x}
            d={`M${x} ${[6, 3.5, 1.5, 3.5, 6][i]}V${[10, 12.5, 14.5, 12.5, 10][i]}`}
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        ))}
      </svg>
      Voice chat · {formatVoiceDuration(durationMs)}
    </div>
  )
}

/* ─────────────────────── Bubbles, dividers, files ─────────────────────── */

// One bubble shape for both sides of the chat; only the shade differs
export const MESSAGE_BUBBLE_CLASS =
  "rounded-[22px] px-4 py-2.5 text-[length:var(--message-text)]"
export const USER_BUBBLE_CLASS = `max-w-[70%] ${MESSAGE_BUBBLE_CLASS} bg-[#303034] leading-[var(--message-leading)] whitespace-pre-wrap text-[#F2F2F3]`
// The one background every bot bubble uses
export const BUBBLE_BG_CLASS = "bg-[var(--fill-strong)]"
// Each piece of a reply is its own left bubble: text runs at most 70% wide
export const BOT_MESSAGE_BUBBLE_CLASS = `w-fit max-w-[70%] min-w-0 self-start ${MESSAGE_BUBBLE_CLASS} ${BUBBLE_BG_CLASS}`
// Cards (tables, code, to-dos, pictures, steps) may use the full width
export const BOT_CARD_BUBBLE_CLASS = `w-fit max-w-full min-w-0 self-start ${MESSAGE_BUBBLE_CLASS} ${BUBBLE_BG_CLASS}`
// The bubbles of one reply stack in order
export const BOT_STACK_CLASS = "flex w-full min-w-0 flex-col items-start gap-1"
// Prose inside the bot bubble
export const BOT_BUBBLE_CLASS =
  "w-full min-w-0 leading-[var(--message-leading)] text-[#F2F2F3]"

const TIME_DIVIDER_GAP_MS = 10 * 60 * 1000
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

// "Today 4:39 PM", "Yesterday 2:15 PM" or "Dec 11, 4:39 PM", in local time
export function formatChatTimestamp(date: Date, now: Date = new Date()): string {
  const hours = date.getHours()
  const minutes = String(date.getMinutes()).padStart(2, "0")
  const time = `${hours % 12 || 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`
  if (sameDay(date, now)) return `Today ${time}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(date, yesterday)) return `Yesterday ${time}`
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${time}`
}

// The first timestamped message opens with a divider, and so does any
// message sent 10 minutes or more after the one before it
export function shouldShowTimeDivider(
  prev?: Date | null,
  current?: Date | null
): boolean {
  if (!current) return false
  if (!prev) return true
  return current.getTime() - prev.getTime() >= TIME_DIVIDER_GAP_MS
}

// Set by loadMessages from the row's createdAt
export function messageCreatedAt(message: Pick<XirynMessage, "metadata">): Date | null {
  const raw =
    (message as { createdAt?: unknown }).createdAt ??
    (message.metadata as { createdAt?: unknown } | undefined)?.createdAt
  if (typeof raw !== "string" && !(raw instanceof Date)) return null
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}

// The time to show above each message, or null when it needs no divider
export function timeDividers(
  messages: readonly Pick<XirynMessage, "metadata">[]
): (Date | null)[] {
  let prev: Date | null = null
  return messages.map((message) => {
    const at = messageCreatedAt(message)
    const show = shouldShowTimeDivider(prev, at)
    if (at) prev = at
    return show ? at : null
  })
}

export function TimeDivider({ date, now }: { date: Date; now?: Date }) {
  return (
    <div className="py-2 text-center text-[12px] text-[#9A9AA0] select-none">
      {formatChatTimestamp(date, now)}
    </div>
  )
}

// Where an old thread started, once threads were merged into one chat
export function threadDividerOf(
  message: Pick<XirynMessage, "role" | "parts">
): { title: string | null; startedAt: Date | null } | null {
  if (message.role !== "system") return null
  const part = (message.parts as { type?: string; data?: unknown }[]).find(
    (p) => p.type === "data-thread-divider"
  )
  if (!part) return null
  const data = (part.data ?? {}) as { title?: unknown; startedAt?: unknown }
  const startedAt = typeof data.startedAt === "string" ? new Date(data.startedAt) : null
  return {
    title: typeof data.title === "string" && data.title.trim() ? data.title : null,
    startedAt: startedAt && !Number.isNaN(startedAt.getTime()) ? startedAt : null,
  }
}

export function ThreadDivider({
  title,
  startedAt,
  now,
}: {
  title: string | null
  startedAt: Date | null
  now?: Date
}) {
  return (
    <div
      data-slot="thread-divider"
      className="flex items-center gap-3 py-2 text-[12px] text-[#9A9AA0] select-none"
    >
      <span aria-hidden className="h-px flex-1 bg-[var(--line,#2A2A2E)]" />
      <span className="truncate">
        {[startedAt && formatChatTimestamp(startedAt, now), title]
          .filter(Boolean)
          .join(" · ") || "Earlier chat"}
      </span>
      <span aria-hidden className="h-px flex-1 bg-[var(--line,#2A2A2E)]" />
    </div>
  )
}

// Loads the page of messages before the first one once the top of the chat
// scrolls into view
function LoadOlder({ onLoad }: { onLoad: () => Promise<unknown> }) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [loading, setLoading] = React.useState(false)
  React.useEffect(() => {
    const node = ref.current
    if (!node || loading) return
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      setLoading(true)
      void onLoad().finally(() => setLoading(false))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [onLoad, loading])
  return (
    <div ref={ref} className="py-2 text-center text-[12px] text-[#9A9AA0]">
      {loading ? "Loading earlier messages…" : "\u00a0"}
    </div>
  )
}

// 29kB, 1.2MB; the file type when the size isn't known
export function fileCardDetail(file: {
  filename?: string
  mediaType?: string
  size?: number
}): string {
  const { size } = file
  if (typeof size === "number" && Number.isFinite(size) && size >= 0) {
    if (size < 1000) return `${size}B`
    if (size < 1_000_000) return `${Math.round(size / 1000)}kB`
    return `${(size / 1_000_000).toFixed(1).replace(/\.0$/, "")}MB`
  }
  const ext = file.filename?.match(/\.([a-z0-9]+)$/i)?.[1]
  if (ext) return ext.toUpperCase()
  const sub = file.mediaType?.split("/")[1]?.split(/[+;]/)[0]
  return sub ? sub.toUpperCase() : "File"
}

export function ChatFileCard({
  url,
  filename,
  mediaType,
  size,
}: {
  url: string
  filename?: string
  mediaType?: string
  size?: number
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex max-w-[340px] min-w-[260px] items-center gap-3.5 rounded-[20px] bg-[#1A1A1D] px-4 py-3.5 text-left transition-colors hover:bg-[#222226]"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-[#272729] text-[#9A9AA0]">
        <FileTextIcon aria-hidden="true" className="size-5" strokeWidth={1.75} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[14px] font-medium text-[#F2F2F3]">
          {filename || "Attachment"}
        </span>
        <span className="text-[12px] text-[#9A9AA0]">
          {fileCardDetail({ filename, mediaType, size })}
        </span>
      </span>
    </a>
  )
}

// A local file the browser can't load: `file://…` or an absolute disk path
// (`/Users/…`, `C:\…`); app-served `/api/…` URLs stay
const LOCAL_TARGET = String.raw`(?:file:\/\/[^)\s>]+|\/(?!api\/|\/)[^)\s>]+|[A-Za-z]:\\[^)\s>]+)`
const LOCAL_MD_IMAGE = new RegExp(
  String.raw`!\[[^\]]*\]\(\s*<?${LOCAL_TARGET}>?\s*\)`,
  "g"
)
const LOCAL_MD_LINK = new RegExp(
  String.raw`\[([^\]]*)\]\(\s*<?file:\/\/[^)\s>]+>?\s*\)`,
  "g"
)
const IMAGE_EXT = String.raw`\.(?:png|jpe?g|webp|gif)`
const LOCAL_IMAGE_LINK = new RegExp(
  String.raw`\[[^\]]*\]\(\s*<?file:\/\/[^)\s>]+${IMAGE_EXT}>?\s*\)`,
  "gi"
)
const BARE_FILE_URL = new RegExp(String.raw`file:\/\/[^\s"'()<>\]]+${IMAGE_EXT}`, "gi")
const QUOTED_IMAGE_NAME = String.raw`[\`"']?[\w.-]+${IMAGE_EXT}[\`"']?`
// "Saved at x.jpg." / "Image saved to x.jpg" / "Saved at ." (link removed)
const SAVED_AT = new RegExp(
  String.raw`(?:\b(?:image|file)\s+)?\bsaved\s+(?:at|to)\s*(?:${QUOTED_IMAGE_NAME}\s*[.!]?|[.!]|$)`,
  "gim"
)
const IMAGE_NAME_LINE = new RegExp(
  String.raw`^[ \t]*${QUOTED_IMAGE_NAME}[.!,;:]?[ \t]*$`,
  "gim"
)

// Older turns may hold agy's raw `![a](/Users/…/x.jpg)` / `[x](file:///…)`
// links, which the markdown renderer shows as "Image not available" /
// "[blocked]", plus "Saved at x.jpg." boilerplate: drop the images, local
// image links and filename lines, and keep only other links' names
export function stripLocalImageMarkdown(text: string): string {
  const out = text
    .replace(LOCAL_MD_IMAGE, "")
    .replace(LOCAL_IMAGE_LINK, "")
    .replace(LOCAL_MD_LINK, "$1")
    .replace(BARE_FILE_URL, "")
    .replace(SAVED_AT, "")
    .replace(IMAGE_NAME_LINE, "")
  if (out === text) return text
  return out
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

type SentImage = { url: string; mediaType?: string }

function steerOf(part: Part): { id?: string; text: string; images: SentImage[] } | null {
  if (part.type !== "data-steer") return null
  const data = (part as { data?: { text?: unknown; images?: unknown } }).data
  if (typeof data?.text !== "string") return null
  const images = Array.isArray(data.images)
    ? data.images.filter(
        (image): image is SentImage =>
          typeof (image as { url?: unknown } | null)?.url === "string"
      )
    : []
  return { id: (part as { id?: string }).id, text: data.text, images }
}

function sideReplyOf(part: Part): SideReplyData | null {
  if (part.type !== "data-side-reply") return null
  const data = (part as { data?: Partial<SideReplyData> }).data
  const id = typeof data?.id === "string" ? data.id : (part as { id?: string }).id
  if (!id || typeof data?.text !== "string") return null
  const status =
    data.status === "streaming" || data.status === "done" || data.status === "error"
      ? data.status
      : "done"
  return {
    id,
    status,
    text: data.text,
    ...(typeof data.error === "string" ? { error: data.error } : {}),
  }
}

function memorySavedOf(part: Part): MemorySavedData | null {
  if (part.type !== "data-memory-saved") return null
  const data = (part as { data?: { memoryId?: unknown; content?: unknown } }).data
  if (typeof data?.memoryId !== "string" || typeof data?.content !== "string") return null
  return { memoryId: data.memoryId, content: data.content }
}

// What the person sent while the bot answered shows as their own message
// where the bot read it: the reply splits there into text before, the
// person's message, any forked side-reply bubble, then the rest of the answer.
// Older saved replies carry the same `data-steer` parts and read the same way.
export function splitAtSteers(messages: readonly XirynMessage[]): XirynMessage[] {
  return messages.flatMap((message) => {
    if (
      message.role !== "assistant" ||
      !message.parts.some((part) => steerOf(part) !== null || sideReplyOf(part) !== null)
    ) {
      return [message]
    }
    const out: XirynMessage[] = []
    let parts: Part[] = []
    const flush = () => {
      // Same ids as the saved stretches, so React keeps them on reload
      if (parts.length > 0)
        out.push({
          ...message,
          id: out.length === 0 ? message.id : `${message.id}:${out.length}`,
          parts,
        })
      parts = []
    }
    for (const part of message.parts) {
      const sent = steerOf(part)
      if (sent !== null) {
        flush()
        out.push({
          id: sent.id ?? `${message.id}:${out.length}`,
          role: "user",
          parts: [
            ...(sent.text ? [{ type: "text" as const, text: sent.text }] : []),
            ...sent.images.map((image) => ({
              type: "file" as const,
              url: image.url,
              mediaType: image.mediaType ?? "image/png",
            })),
          ],
          metadata: { createdAt: messageCreatedAt(message)?.toISOString() },
        } as XirynMessage)
        continue
      }
      const side = sideReplyOf(part)
      if (side !== null) {
        if (side.status === "done" && !side.text.trim() && !side.error) {
          continue
        }
        flush()
        const sideParts: Part[] = []
        if (side.text.trim()) {
          sideParts.push({ type: "text" as const, text: side.text })
        }
        if (side.error) {
          sideParts.push(part)
        }
        out.push({
          ...message,
          id: `${side.id}:side-reply`,
          role: "assistant",
          parts: sideParts,
          metadata: { ...message.metadata, sideReply: true },
        } as XirynMessage)
        continue
      }
      parts.push(part)
    }
    flush()
    return out
  })
}

type ImageForming = { id?: string; prompt?: string; status?: string; url?: string }

function imageFormingOf(part: Part): ImageForming | null {
  if (part.type !== "data-image-forming") return null
  const data = (part as { data?: unknown }).data
  return data && typeof data === "object" ? (data as ImageForming) : null
}

type FileUIPartOf = Extract<Part, { type: "file" }>

const isImageFile = (part: Part): part is FileUIPartOf =>
  part.type === "file" && part.mediaType.startsWith("image/")

// One message's pictures for the viewer, in the order they show
function messageImages(parts: readonly Part[], formedUrls: ReadonlySet<string>) {
  return parts.flatMap((part): ViewerImage[] => {
    if (isImageFile(part))
      return formedUrls.has(part.url)
        ? []
        : [{ src: part.url, name: part.filename, alt: part.filename }]
    const forming = imageFormingOf(part)
    return forming?.status === "done" && forming.url
      ? [{ src: forming.url, alt: forming.prompt?.slice(0, 120) }]
      : []
  })
}

type OpenImage = (src: string, trigger: HTMLElement) => void

// Opens the message's viewer at the picture with this src
function useMessageViewer(images: ViewerImage[]) {
  const { open, viewer } = useImageViewer(images)
  const openSrc: OpenImage = (src, trigger) =>
    open(
      Math.max(
        0,
        images.findIndex((image) => image.src === src)
      ),
      trigger
    )
  return { openSrc, viewer }
}

// Pictures get the image card; everything else a file card
function FilePart({ part, onOpen }: { part: FileUIPartOf; onOpen?: OpenImage }) {
  if (part.mediaType.startsWith("image/")) {
    return (
      <ImageCard
        src={part.url}
        alt={part.filename ?? "Generated picture"}
        onOpen={onOpen && ((trigger) => onOpen(part.url, trigger))}
      />
    )
  }
  const size = (part.providerMetadata as { file?: { size?: unknown } } | undefined)?.file
    ?.size
  return (
    <ChatFileCard
      url={part.url}
      filename={part.filename}
      mediaType={part.mediaType}
      size={typeof size === "number" ? size : undefined}
    />
  )
}

// One reply can pass through several agents in a squad. It is cut at every
// delegation so each stretch is credited to whoever wrote it.
function segments(message: XirynMessage, members: AgentLite[]) {
  const find = (id?: string) => members.find((member) => member.id === id)
  let current = {
    author: find(message.metadata?.agentId) ?? members[0],
    parts: [] as Part[],
    via: null as AgentLite | null,
  }
  const result = [current]
  for (const part of message.parts) {
    if (part.type === "tool-delegate" && part.state === "output-available") {
      const next = find(part.output.agentId)
      current = { author: next ?? current.author, parts: [], via: current.author }
      result.push(current)
      continue
    }
    current.parts.push(part)
  }
  // An agent that delegated without writing anything is represented by the
  // hand-off line alone; the last segment always stays so streaming shows
  const visible = (segment: (typeof result)[number]) =>
    segment.parts.some((part) => part.type !== "step-start")
  return result.filter((segment, i) => i === result.length - 1 || visible(segment))
}

export type TranscriptTextSegment =
  | { kind: "markdown"; text: string }
  | {
      kind: "price-card"
      symbol: string
      window?: MarketWindow
      initialData?: MarketSnapshot | null
    }
  | { kind: "metric-card"; title?: string; items: MetricItem[] }
  | { kind: "task-card"; items: TaskCardItem[] }

const PRICE_CARD_MARKER_RE =
  /```price-?card\s*\n([\s\S]*?)```|\[price-?card:([a-zA-Z0-9$/-]+)(?::(1H|4H|1D))?\]|```metric-?card\s*\n([\s\S]*?)```|```ghost-(?:task-created|task|issue)[ \t]*\r?\n([\s\S]*?)```/gi

const LIVE_PRICE_REPLY_RE =
  /\b(Bitcoin|BTC|Ethereum|ETH|Solana|SOL|Dogecoin|DOGE|XRP|Toncoin|TON)\b[^.\n]{0,48}\$[0-9][0-9,]*(?:\.[0-9]+)?/i

const LIVE_PRICE_CUE_RE =
  /\b(is at|trading at|currently|right now|today|24h|past hour|past 4 hours|live price|up [0-9]|down [0-9])\b/i

function parsePriceCardBlock(raw: string): {
  symbol: string
  window?: MarketWindow
  initialData?: MarketSnapshot | null
} | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      const asset = normalizeMarketSymbol(
        typeof parsed.symbol === "string" ? parsed.symbol : null
      )
      if (!asset) return null
      const win =
        normalizeMarketWindow(typeof parsed.window === "string" ? parsed.window : null) ??
        "1D"

      const hasFullSnapshot =
        typeof parsed.price === "number" &&
        Number.isFinite(parsed.price) &&
        Array.isArray(parsed.points) &&
        parsed.points.length >= 2 &&
        parsed.points.every((p) => typeof p === "number" && Number.isFinite(p))

      if (hasFullSnapshot) {
        const points = parsed.points as number[]
        const price = parsed.price as number
        const change =
          typeof parsed.change === "number" && Number.isFinite(parsed.change)
            ? parsed.change
            : price - points[0]
        const changePercent =
          typeof parsed.changePercent === "number" &&
          Number.isFinite(parsed.changePercent)
            ? parsed.changePercent
            : points[0] > 0
              ? (change / points[0]) * 100
              : 0
        return {
          symbol: asset.symbol,
          window: win,
          initialData: {
            symbol: asset.symbol,
            name: typeof parsed.name === "string" ? parsed.name : asset.name,
            price,
            change,
            changePercent,
            isUp: typeof parsed.isUp === "boolean" ? parsed.isUp : change >= 0,
            window: win,
            points,
            updatedAt:
              typeof parsed.updatedAt === "string"
                ? parsed.updatedAt
                : new Date().toISOString(),
          },
        }
      }

      return { symbol: asset.symbol, window: win }
    } catch {
      return null
    }
  }

  const asset = normalizeMarketSymbol(trimmed)
  return asset ? { symbol: asset.symbol } : null
}

// Splits assistant markdown into prose, inline <PriceCard />, <MetricCard />
// and <TaskCard /> markers. Supports fenced ```price-card / ```metric-card /
// ```ghost-task-created (and ```ghost-task / ```ghost-issue) JSON blocks,
// [price-card:BTC] tags, and assistant replies quoting a live crypto price.
// A block that doesn't parse stays in the prose as plain Markdown.
export function splitRichAssistantText(text: string): TranscriptTextSegment[] {
  const out: TranscriptTextSegment[] = []
  let lastIndex = 0
  let explicitCount = 0

  PRICE_CARD_MARKER_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = PRICE_CARD_MARKER_RE.exec(text)) !== null) {
    const before = text.slice(lastIndex, match.index).trim()
    if (before) out.push({ kind: "markdown", text: before })

    if (match[1] !== undefined) {
      const parsed = parsePriceCardBlock(match[1])
      if (parsed) {
        out.push({ kind: "price-card", ...parsed })
        explicitCount += 1
      } else {
        out.push({ kind: "markdown", text: match[0] })
      }
    } else if (match[2] !== undefined) {
      const asset = normalizeMarketSymbol(match[2])
      const win = normalizeMarketWindow(match[3]) ?? undefined
      if (asset) {
        out.push({ kind: "price-card", symbol: asset.symbol, window: win })
        explicitCount += 1
      } else {
        out.push({ kind: "markdown", text: match[0] })
      }
    } else if (match[4] !== undefined) {
      const metric = parseMetricCard(match[4])
      out.push(
        metric ? { kind: "metric-card", ...metric } : { kind: "markdown", text: match[0] }
      )
    } else if (match[5] !== undefined) {
      const items = parseTaskCardBlock(match[5])
      out.push(
        items ? { kind: "task-card", items } : { kind: "markdown", text: match[0] }
      )
    }

    lastIndex = match.index + match[0].length
  }

  const tail = text.slice(lastIndex).trim()
  if (tail) out.push({ kind: "markdown", text: tail })

  if (explicitCount === 0 && LIVE_PRICE_CUE_RE.test(text)) {
    const priceMatch = LIVE_PRICE_REPLY_RE.exec(text)
    if (priceMatch) {
      const asset = normalizeMarketSymbol(priceMatch[1])
      if (asset) {
        out.push({ kind: "price-card", symbol: asset.symbol })
      }
    }
  }

  return out
}

/** @deprecated kept for existing callers: same as `splitRichAssistantText` */
export const splitTextWithPriceCards = splitRichAssistantText

export type BubbleKind =
  | "text"
  | "table"
  | "code"
  | "todo"
  | "details"
  | "task"
  | "metric"
  | "price"
  | "picture"
  | "reasoning"

export type MarkdownBlock = { kind: "text" | "table" | "code"; text: string }

const FENCE_RE = /^(```|~~~)/
const TABLE_DELIMITER_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

function markdownBlockKind(block: string): MarkdownBlock["kind"] {
  const trimmed = block.trim()
  if (FENCE_RE.test(trimmed)) return "code"
  const [head, delimiter] = trimmed.split("\n")
  if (head?.includes("|") && delimiter && TABLE_DELIMITER_RE.test(delimiter)) {
    return "table"
  }
  return "text"
}

// Cuts markdown into prose, tables and code blocks in source order; neighbouring
// prose blocks stay together so each table or code block gets its own bubble
export function splitMarkdownBlocks(text: string): MarkdownBlock[] {
  const out: MarkdownBlock[] = []
  for (const block of parseMarkdownIntoBlocks(text)) {
    const kind = markdownBlockKind(block)
    const last = out[out.length - 1]
    if (kind === "text" && last?.kind === "text") last.text += block
    else out.push({ kind, text: block })
  }
  return out
    .map((item) => ({ ...item, text: item.text.trim() }))
    .filter((item) => item.text !== "")
}

export type MessageGroupPosition = "single" | "first" | "middle" | "last"

function isGroupableMessage(message: XirynMessage, streaming: boolean): boolean {
  if (threadDividerOf(message) !== null) return false
  if (message.role === "user") {
    return !message.metadata?.handback && !message.metadata?.vault
  }
  if (message.role === "assistant") {
    return hasVisibleContent(message, streaming)
  }
  return false
}

// Classifies consecutive same-sender messages into visual groups, breaking on
// role changes, dividers, voice markers, handback/vault events, or empty replies
export function messageGroupPositions(
  shown: readonly XirynMessage[],
  dividers: readonly (Date | null)[] = [],
  streamingLast = false
): MessageGroupPosition[] {
  const lastIdx = shown.length - 1
  const groupable = shown.map((message, i) =>
    isGroupableMessage(message, streamingLast && i === lastIdx)
  )
  const joinsPrev = (i: number) =>
    i > 0 &&
    groupable[i] &&
    groupable[i - 1] &&
    shown[i].role === shown[i - 1].role &&
    (dividers[i] ?? null) === null &&
    voiceCallDuration(shown[i - 1]) === null

  return shown.map((_, i) => {
    const prev = joinsPrev(i)
    const next = i < lastIdx && joinsPrev(i + 1)
    if (prev && next) return "middle"
    if (next) return "first"
    if (prev) return "last"
    return "single"
  })
}

function bubbleCornerClass(
  side: "left" | "right",
  joinTop: boolean,
  joinBottom: boolean
): string {
  if (!joinTop && !joinBottom) return ""
  if (side === "right") {
    return cn(
      joinTop && "group-[.is-user]:rounded-tr-[6px]",
      joinBottom && "group-[.is-user]:rounded-br-[6px]"
    )
  }
  return cn(joinTop && "rounded-tl-[6px]", joinBottom && "rounded-bl-[6px]")
}

function Bubble({
  kind,
  joinTop = false,
  joinBottom = false,
  children,
}: {
  kind: BubbleKind
  joinTop?: boolean
  joinBottom?: boolean
  children: React.ReactNode
}) {
  return (
    <MessageContent
      data-testid="bot-bubble"
      data-bubble={kind}
      className={cn(
        "block gap-0 overflow-visible",
        kind === "text" ? BOT_MESSAGE_BUBBLE_CLASS : BOT_CARD_BUBBLE_CLASS,
        bubbleCornerClass("left", joinTop, joinBottom)
      )}
    >
      {children}
    </MessageContent>
  )
}

// One reply segment as items of the reply's bubble stack, in part order
function Parts({
  parts,
  streaming,
  awaiting = false,
  joinTop = false,
  joinBottom = false,
}: {
  parts: Part[]
  streaming: boolean
  awaiting?: boolean
  joinTop?: boolean
  joinBottom?: boolean
}) {
  // Consecutive tool calls are grouped into one block
  const blocks: (
    { kind: "tools"; parts: ToolPart[] } | { kind: "part"; part: Part; index: number }
  )[] = []
  parts.forEach((part, index) => {
    if (part.type.startsWith("tool-")) {
      const last = blocks[blocks.length - 1]
      if (last?.kind === "tools") last.parts.push(part as ToolPart)
      else blocks.push({ kind: "tools", parts: [part as ToolPart] })
    } else {
      blocks.push({ kind: "part", part, index })
    }
  })
  const formedUrls = new Set(
    parts.flatMap((part) => {
      const forming = imageFormingOf(part)
      return forming?.status === "done" && forming.url ? [forming.url] : []
    })
  )
  const { openSrc, viewer } = useMessageViewer(messageImages(parts, formedUrls))

  type StackItem =
    | { type: "bubble"; key: string; kind: BubbleKind; content: React.ReactNode }
    | { type: "other"; key: string; node: React.ReactNode }

  const items: StackItem[] = []
  blocks.forEach((block, i) => {
    const isLast = i === blocks.length - 1
    if (block.kind === "tools") {
      const interactive = block.parts.filter((part) =>
        INTERACTIVE_TOOLS.has(toolName(part))
      )
      const plain = block.parts.filter((part) => !INTERACTIVE_TOOLS.has(toolName(part)))
      if (plain.length > 0) {
        items.push({
          type: "bubble",
          key: `tools-${i}-todo`,
          kind: "todo",
          content: <TodoList steps={todoStepsFromTools(plain, streaming && isLast)} />,
        })
        items.push({
          type: "bubble",
          key: `tools-${i}-details`,
          kind: "details",
          content: (
            <Collapsible className="group/steps">
              <CollapsibleTrigger className="flex items-center gap-1 text-[12px] text-[var(--ink-faint)] hover:text-[var(--ink)]">
                Details
                <ChevronRightIcon className="size-3 transition-transform group-data-open/steps:rotate-90" />
              </CollapsibleTrigger>
              <CollapsibleContent className="-mx-2 mt-1 flex flex-col gap-0.5">
                {plain.map((part) => (
                  <ToolCall
                    key={part.toolCallId}
                    part={part}
                    live={streaming}
                    awaiting={awaiting}
                  />
                ))}
              </CollapsibleContent>
            </Collapsible>
          ),
        })
      }
      interactive.forEach((part) => {
        items.push({
          type: "other",
          key: part.toolCallId,
          node: (
            <div key={part.toolCallId} className="w-full min-w-0">
              <ToolCall part={part} live={streaming} awaiting={awaiting} />
            </div>
          ),
        })
      })
      return
    }
    const { part, index } = block
    if (part.type === "text") {
      const text = stripLocalImageMarkdown(part.text)
      if (!text) return
      const textSegments = splitRichAssistantText(text)
      if (textSegments.length === 0) return
      const partStreaming = streaming && isLast
      textSegments.forEach((seg, segIdx) => {
        if (seg.kind === "markdown") {
          const mdItems = splitMarkdownBlocks(seg.text)
          const lastSeg = segIdx === textSegments.length - 1
          mdItems.forEach((item, itemIdx) => {
            items.push({
              type: "bubble",
              key: `${index}-md-${segIdx}-${itemIdx}`,
              kind: item.kind,
              content: (
                <div className={BOT_BUBBLE_CLASS}>
                  <Markdown
                    streaming={partStreaming && lastSeg && itemIdx === mdItems.length - 1}
                  >
                    {item.text}
                  </Markdown>
                </div>
              ),
            })
          })
          return
        }
        if (seg.kind === "task-card") {
          items.push({
            type: "bubble",
            key: `${index}-task-${segIdx}`,
            kind: "task",
            content: <TaskCard items={seg.items} />,
          })
          return
        }
        if (seg.kind === "metric-card") {
          items.push({
            type: "bubble",
            key: `${index}-metric-${segIdx}`,
            kind: "metric",
            content: <MetricCard title={seg.title} items={seg.items} />,
          })
          return
        }
        items.push({
          type: "bubble",
          key: `${index}-price-${segIdx}-${seg.symbol}`,
          kind: "price",
          content: (
            <PriceCard
              symbol={seg.symbol}
              initialWindow={seg.window}
              initialData={seg.initialData}
            />
          ),
        })
      })
      return
    }
    if (part.type === "file") {
      // Already shown in place of its forming card
      if (formedUrls.has(part.url)) return
      const file = <FilePart part={part} onOpen={openSrc} />
      // Pictures sit in a bubble; other files are plain cards in the stack
      if (part.mediaType.startsWith("image/")) {
        items.push({
          type: "bubble",
          key: String(index),
          kind: "picture",
          content: file,
        })
      } else {
        items.push({
          type: "other",
          key: String(index),
          node: <React.Fragment key={index}>{file}</React.Fragment>,
        })
      }
      return
    }
    const imageForming = imageFormingOf(part)
    if (imageForming) {
      // Forming while the turn runs; the same card then lands the picture
      const live = imageForming.status === "forming" && streaming
      const url = imageForming.status === "done" ? imageForming.url : undefined
      if (!live && !url) return
      items.push({
        type: "bubble",
        key: String(index),
        kind: "picture",
        content: (
          <ImageCard
            forming={live}
            src={url}
            onOpen={url ? (trigger) => openSrc(url, trigger) : undefined}
            alt={
              imageForming.prompt
                ? imageForming.prompt.slice(0, 120)
                : "Generated picture"
            }
          />
        ),
      })
      return
    }
    const sideReply = sideReplyOf(part)
    if (sideReply?.error) {
      items.push({
        type: "bubble",
        key: String(index),
        kind: "text",
        content: (
          <p
            data-side-reply="error"
            className="text-[13px] leading-[var(--message-leading)] text-muted-foreground"
          >
            {sideReply.error}
          </p>
        ),
      })
      return
    }
    const memorySaved = memorySavedOf(part)
    if (memorySaved) {
      items.push({
        type: "other",
        key: String(index),
        node: (
          <button
            key={index}
            type="button"
            data-testid="memory-saved-line"
            data-memory-id={memorySaved.memoryId}
            onClick={() => openMemoryInPanel(memorySaved.memoryId)}
            className="max-w-full cursor-pointer truncate text-left text-[12px] text-[var(--ink-faint)] transition-colors hover:text-[var(--ink)]"
          >
            Remembered: {memorySaved.content}
          </button>
        ),
      })
      return
    }
    if (part.type === "reasoning") {
      const isPartStreaming = streaming && isLast && part.state === "streaming"
      if (!part.text.trim() && !isPartStreaming) return
      items.push({
        type: "bubble",
        key: String(index),
        kind: "reasoning",
        content: (
          <Reasoning
            className="group/reasoning mb-0"
            defaultOpen={false}
            isStreaming={isPartStreaming}
          >
            <ReasoningTrigger className="w-auto gap-1.5 font-mono text-[11.5px] text-muted-foreground hover:text-foreground">
              <BrainIcon className="size-3.5" />
              <span className={cn(isPartStreaming && "shimmer-text")}>
                {isPartStreaming ? "thinking" : "thought"}
              </span>
              <ChevronRightIcon className="size-3 transition-transform group-data-open/reasoning:rotate-90" />
            </ReasoningTrigger>
            <ReasoningContent className="mt-1.5 border-l-2 pl-3 text-[12.5px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
              {part.text}
            </ReasoningContent>
          </Reasoning>
        ),
      })
    }
  })

  return (
    <>
      {items.map((item, idx) => {
        if (item.type === "other") return item.node
        const bubbleJoinTop =
          (idx > 0 && items[idx - 1].type === "bubble") || (idx === 0 && joinTop)
        const bubbleJoinBottom =
          (idx < items.length - 1 && items[idx + 1].type === "bubble") ||
          (idx === items.length - 1 && joinBottom)
        return (
          <Bubble
            key={item.key}
            kind={item.kind}
            joinTop={bubbleJoinTop}
            joinBottom={bubbleJoinBottom}
          >
            {item.content}
          </Bubble>
        )
      })}
      {viewer}
    </>
  )
}

export const UserMessage = React.memo(function UserMessage({
  message,
  addressee,
  groupPosition = "single",
}: {
  message: XirynMessage
  addressee?: AgentLite
  groupPosition?: MessageGroupPosition
}) {
  const text = message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
  const files = message.parts.flatMap((part) => (part.type === "file" ? [part] : []))
  const quote = quoteOf(message)
  const { openSrc, viewer } = useMessageViewer(messageImages(files, new Set()))

  // Handing the desktop back reads as an event, not a chat bubble
  const handback = message.metadata?.handback
  if (handback) {
    return (
      <div className="flex flex-col items-center gap-1.5">
        <div className="flex w-full items-center gap-3">
          <span className="h-px flex-1 bg-betelgeuse/25" />
          <span className="flex items-center gap-1.5 font-mono text-[11px] text-betelgeuse">
            <Undo2Icon className="size-3.5" />
            you handed the desktop back
          </span>
          <span className="h-px flex-1 bg-betelgeuse/25" />
        </div>
        {handback.note && (
          <p className="max-w-[85%] text-center text-[13px] text-muted-foreground">
            “{handback.note}”
          </p>
        )}
      </div>
    )
  }

  // Answers to a payment approval or a request for a detail
  const vault = message.metadata?.vault
  if (vault) {
    const said = {
      approved: "you approved",
      declined: "you declined",
      "taken-over": "you're paying yourself",
      provided: "you added to the vault",
    }[vault.action]
    return (
      <div className="flex w-full items-center gap-3">
        <span className="h-px flex-1 bg-ok/25" />
        <span
          className={cn(
            "flex items-center gap-1.5 font-mono text-[11px]",
            vault.action === "declined" ? "text-muted-foreground" : "text-ok"
          )}
        >
          <ShieldCheckIcon className="size-3.5" />
          {said} · {vault.summary}
        </span>
        <span className="h-px flex-1 bg-ok/25" />
      </div>
    )
  }

  const grouped = groupPosition !== "single"
  const bubbleCorner = bubbleCornerClass(
    "right",
    groupPosition === "middle" || groupPosition === "last",
    groupPosition === "first" || groupPosition === "middle"
  )
  const bubble =
    text || quote ? (
      <MessageContent
        data-testid="user-bubble"
        className={cn(
          "block gap-0 overflow-visible group-[.is-user]:rounded-[22px] group-[.is-user]:bg-[#303034] group-[.is-user]:px-4 group-[.is-user]:py-2.5 group-[.is-user]:text-[#F2F2F3]",
          grouped && text && "group-[.is-user]:ml-0",
          USER_BUBBLE_CLASS,
          bubbleCorner
        )}
      >
        {quote && (
          <div
            data-testid="user-message-quote"
            title={quote}
            className="mb-1.5 max-w-full truncate border-l-2 border-[var(--ink-faint)] pl-2 text-[12.5px] leading-snug text-[#B4B4BA]"
          >
            {quote}
          </div>
        )}
        {text}
      </MessageContent>
    ) : null

  return (
    <Message
      from="user"
      data-testid="user-message"
      className="group/message max-w-full items-end gap-1"
    >
      {(addressee ||
        message.metadata?.via === "telegram" ||
        message.metadata?.routine) && (
        <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-muted-foreground">
          {message.metadata?.routine && (
            <span className="flex items-center gap-1 text-rigel">
              <AlarmClockIcon className="size-3" /> routine ·{" "}
              {message.metadata.routine.name}
            </span>
          )}
          {message.metadata?.via === "telegram" && (
            <span className="flex items-center gap-1 text-rigel">
              <SendIcon className="size-3" /> via telegram
            </span>
          )}
          {addressee && (
            <>
              to <Glyph seed={addressee.glyph} className="size-3.5 rounded-[3px]" />{" "}
              {addressee.name}
            </>
          )}
        </span>
      )}
      {files.map((part, i) => (
        <FilePart key={i} part={part} onOpen={openSrc} />
      ))}
      {grouped && text ? (
        <MessageReactions message={message} align="right" compact>
          {bubble}
        </MessageReactions>
      ) : (
        <>
          {bubble}
          {text && <MessageReactions message={message} align="right" />}
        </>
      )}
      {viewer}
    </Message>
  )
})

// Whether a reply shows anything; a reply stopped before any output shows nothing
export function hasVisibleContent(message: XirynMessage, streaming = false): boolean {
  return message.parts.some((part) => {
    if (part.type === "text") return stripLocalImageMarkdown(part.text).trim() !== ""
    if (part.type === "reasoning")
      return part.text.trim() !== "" || (streaming && part.state === "streaming")
    if (part.type === "file" || part.type.startsWith("tool-")) return true
    const sideReply = sideReplyOf(part)
    if (sideReply) return Boolean(sideReply.error)
    if (memorySavedOf(part) !== null) return true
    const forming = imageFormingOf(part)
    return (
      (forming?.status === "done" && !!forming.url) ||
      (streaming && forming?.status === "forming")
    )
  })
}

export function workingIndicatorProps(
  messages: readonly XirynMessage[],
  members: readonly AgentLite[],
  shown: readonly XirynMessage[] = splitAtSteers(messages)
): { author: AgentLite | undefined; mode: "thinking" | "typing" } {
  const lastRaw = messages.at(-1)
  const activeAssistant = lastRaw?.role === "assistant" ? lastRaw : undefined
  const author =
    (activeAssistant
      ? segments(activeAssistant, [...members]).at(-1)?.author
      : undefined) ?? members[0]
  const latest = shown.at(-1)
  const hasOutput = latest?.role === "assistant" && hasVisibleContent(latest, true)
  return { author, mode: hasOutput ? "typing" : "thinking" }
}

// How many consecutive user messages are waiting for a reply before any text
// has streamed; returns 1 once the assistant starts streaming visible output.
export function workingBatchSize(
  shown: readonly XirynMessage[],
  pendingCount = 0
): number {
  const latest = shown.at(-1)
  if (latest?.role === "assistant" && hasVisibleContent(latest, true)) return 1
  let i = shown.length - 1
  while (i >= 0 && shown[i].role === "assistant" && !hasVisibleContent(shown[i], true)) {
    i--
  }
  let trailingUsers = 0
  while (i >= 0 && shown[i].role === "user") {
    trailingUsers++
    i--
  }
  return Math.max(1, trailingUsers + pendingCount)
}

// What the bot is doing right now, derived from the active assistant message
// and any pending owner steers; null lets the indicator fall back to batch labels.
export function workingStep(
  messages: readonly XirynMessage[],
  shown: readonly XirynMessage[] = splitAtSteers(messages),
  pendingCount = 0
): WorkingStep | null {
  const lastRaw = messages.at(-1)
  const activeAssistant = lastRaw?.role === "assistant" ? lastRaw : undefined
  if (!activeAssistant) return null

  const lastPart = activeAssistant.parts.at(-1)
  if (lastPart?.type === "data-steer") return { kind: "new-message" }

  const latestShown = shown.at(-1)
  const hasOutput =
    (latestShown?.role === "assistant" && hasVisibleContent(latestShown, true)) ||
    hasVisibleContent(activeAssistant, true)
  if (pendingCount > 0 && hasOutput) return { kind: "new-message" }

  if (!lastPart) return null
  if (lastPart.type.startsWith("tool-")) {
    const state = (lastPart as { state?: string }).state
    if (state !== "output-available" && state !== "output-error") {
      return { kind: "tool", name: lastPart.type.slice("tool-".length) }
    }
    return null
  }
  if (lastPart.type === "reasoning" && lastPart.state === "streaming") {
    return { kind: "reasoning" }
  }
  if (lastPart.type === "text" && lastPart.state === "streaming") {
    return { kind: "text" }
  }
  return null
}

export const AgentMessage = React.memo(function AgentMessage({
  message,
  members,
  streaming,
  awaiting = false,
  showAuthor = false,
  groupPosition = "single",
}: {
  message: XirynMessage
  members: AgentLite[]
  streaming: boolean
  // Squads name who wrote each stretch; a single bot replies as plain text
  showAuthor?: boolean
  // The latest message, finished: its requests can still be answered
  awaiting?: boolean
  groupPosition?: MessageGroupPosition
}) {
  if (!hasVisibleContent(message, streaming)) return null
  const parts = segments(message, members)
  const grouped = groupPosition !== "single"
  const joinGroupTop = groupPosition === "middle" || groupPosition === "last"
  const joinGroupBottom = groupPosition === "first" || groupPosition === "middle"
  const stack = (
    <div className={BOT_STACK_CLASS}>
      {parts.map((segment, i) => (
        <React.Fragment key={i}>
          {segment.via && (
            <div className="flex w-full items-center gap-2 font-mono text-[11px] text-betelgeuse">
              <CornerDownRightIcon className="size-3.5" />
              {segment.via.name} delegated to {segment.author.name}
              <span className="h-px flex-1 bg-betelgeuse/25" />
            </div>
          )}
          {showAuthor && (
            <div className="flex items-center gap-2">
              <Glyph seed={segment.author.glyph} className="size-[22px]" />
              <span className="text-[13px] font-semibold">{segment.author.name}</span>
              <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                {segment.author.role}
              </span>
            </div>
          )}
          <Parts
            parts={segment.parts}
            streaming={streaming && i === parts.length - 1}
            awaiting={awaiting && i === parts.length - 1}
            joinTop={i === 0 && !segment.via && !showAuthor && joinGroupTop}
            joinBottom={i === parts.length - 1 && joinGroupBottom}
          />
        </React.Fragment>
      ))}
    </div>
  )

  return (
    <Message
      from="assistant"
      data-side-reply={message.metadata?.sideReply ? "true" : undefined}
      className={cn("group/message max-w-full items-start", grouped ? "gap-1" : "gap-3")}
    >
      {grouped && !streaming ? (
        <MessageReactions
          message={message}
          align="left"
          compact
          leading={<CopyReplyButton message={message} />}
        >
          {stack}
        </MessageReactions>
      ) : (
        <>
          {stack}
          {!streaming && (
            <MessageReactions
              message={message}
              align="left"
              leading={<CopyReplyButton message={message} />}
            />
          )}
        </>
      )}
    </Message>
  )
})

// The reply's plain text, without tool calls or cards around it
export function replyText(message: XirynMessage): string {
  return message.parts
    .flatMap((part) =>
      part.type === "text" && part.text.trim() ? [part.text.trim()] : []
    )
    .join("\n\n")
}

function CopyReplyButton({ message }: { message: XirynMessage }) {
  const [copied, setCopied] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const text = replyText(message)
  if (!text) return null
  const copy = async () => {
    if (!(await writeClipboard(text))) return
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1500)
  }
  return (
    <button
      type="button"
      data-testid="message-copy"
      aria-label={copied ? "Copied" : "Copy reply"}
      title="Copy reply"
      onClick={() => void copy()}
      className="grid size-7 place-items-center rounded-md text-[var(--ink-faint)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--ink)]"
    >
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </button>
  )
}

function sortReactions(list: readonly string[]): string[] {
  return [...list].sort(
    (a, b) =>
      REACTION_EMOJI.indexOf(a as ReactionEmoji) -
      REACTION_EMOJI.indexOf(b as ReactionEmoji)
  )
}

function MessageReactions({
  message,
  align,
  leading,
  compact = false,
  children,
}: {
  message: XirynMessage
  align: "left" | "right"
  leading?: React.ReactNode
  compact?: boolean
  children?: React.ReactNode
}) {
  const metadataReactions = message.metadata?.reactions
  const metadataKey = metadataReactions?.join(",") ?? ""
  const [override, setOverride] = React.useState<{
    key: string
    value: string[]
  } | null>(null)
  const reactions =
    override && override.key === metadataKey ? override.value : (metadataReactions ?? [])
  const [open, setOpen] = React.useState(false)
  const pickerRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  const toggle = async (emoji: ReactionEmoji) => {
    setOpen(false)
    const previous = reactions
    const next = previous.includes(emoji)
      ? previous.filter((item) => item !== emoji)
      : sortReactions([...previous, emoji])
    setOverride({ key: metadataKey, value: next })
    try {
      const res = await fetch(
        `/api/messages/${encodeURIComponent(message.id)}/reactions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ emoji }),
        }
      )
      if (!res.ok) {
        setOverride({ key: metadataKey, value: previous })
        return
      }
      const data = (await res.json().catch(() => null)) as {
        reactions?: unknown
      } | null
      if (
        Array.isArray(data?.reactions) &&
        data.reactions.every((item) => typeof item === "string")
      ) {
        setOverride({ key: metadataKey, value: data.reactions })
      }
    } catch {
      setOverride({ key: metadataKey, value: previous })
    }
  }

  const chips = reactions.length > 0 && (
    <div
      className={cn(
        "flex flex-wrap items-center gap-1",
        align === "right" && "justify-end"
      )}
    >
      {reactions.map((emoji) => (
        <button
          key={emoji}
          type="button"
          data-testid="message-reaction"
          aria-label={`Remove ${emoji} reaction`}
          onClick={() => void toggle(emoji as ReactionEmoji)}
          className="inline-flex h-6 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--fill)] px-2 text-[13px] leading-none transition-colors hover:bg-[var(--fill-strong)]"
        >
          {emoji}
        </button>
      ))}
    </div>
  )

  const picker = (
    <div ref={pickerRef} className="relative">
      <button
        type="button"
        data-testid="message-react"
        aria-label="React"
        aria-expanded={open}
        title="React"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "grid size-7 place-items-center rounded-md text-[var(--ink-faint)] transition-all hover:bg-[var(--fill)] hover:text-[var(--ink)]",
          open
            ? "opacity-100"
            : "opacity-0 group-hover/message:opacity-100 focus-visible:opacity-100"
        )}
      >
        <SmilePlusIcon className="size-3.5" />
      </button>
      {open && (
        <div
          role="toolbar"
          aria-label="Choose a reaction"
          className={cn(
            "absolute bottom-full z-20 mb-1 flex items-center gap-0.5 rounded-full border border-[var(--line)] bg-[#232327] px-1.5 py-1 shadow-lg",
            align === "right" || compact ? "right-0" : "left-0"
          )}
        >
          {REACTION_EMOJI.map((emoji) => (
            <button
              key={emoji}
              type="button"
              data-testid="reaction-option"
              aria-label={emoji}
              aria-pressed={reactions.includes(emoji)}
              onClick={() => void toggle(emoji)}
              className={cn(
                "grid size-7 place-items-center rounded-full text-base leading-none transition-transform hover:scale-110 hover:bg-white/10",
                reactions.includes(emoji) && "bg-white/15"
              )}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  )

  if (compact) {
    if (align === "left") {
      return (
        <>
          <div className="flex w-full items-end gap-1">
            {children}
            <div
              className={cn(
                "flex shrink-0 items-center gap-0.5 transition-opacity",
                open
                  ? "pointer-events-auto opacity-100"
                  : "pointer-events-none opacity-0 group-hover/message:pointer-events-auto group-hover/message:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100"
              )}
            >
              {leading}
              {picker}
            </div>
          </div>
          {chips}
        </>
      )
    }
    return (
      <>
        <div className="flex w-full items-center justify-end gap-1">
          {picker}
          {children}
        </div>
        {chips}
      </>
    )
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-1.5",
        align === "left" ? "-mt-2 items-start" : "items-end"
      )}
    >
      {chips}
      <div className="flex items-center gap-0.5">
        {leading}
        {picker}
      </div>
    </div>
  )
}

function WorkingIndicator({
  author,
  mode,
  batchSize,
  step,
  scrollKey,
}: {
  author?: AgentLite
  mode: "thinking" | "typing"
  batchSize: number
  step?: WorkingStep | null
  scrollKey: string
}) {
  const { state, scrollRef, scrollToBottom } = useStickToBottomContext()
  const mounted = React.useRef(false)

  React.useEffect(() => {
    if (!mounted.current || state.isAtBottom) {
      mounted.current = true
      const scroller = scrollRef.current
      const target = state.calculatedTargetScrollTop
      if (scroller && scroller.scrollTop < target) {
        scroller.scrollTop = target
      }
      void scrollToBottom("instant")
    }
  }, [scrollKey, scrollRef, scrollToBottom, state])

  return (
    <div data-testid="bot-thinking" className="flex">
      <BotThinkingSticker
        botName={author?.name}
        glyph={author?.glyph}
        avatarUrl={author?.avatarUrl}
        mode={mode}
        batchSize={batchSize}
        step={step}
      />
    </div>
  )
}

function MessageJump({
  messageCount,
  onHighlight,
}: {
  messageCount: number
  onHighlight: (id: string | null) => void
}) {
  const searchParams = useSearchParams()
  const targetId = searchParams?.get("message") ?? null
  const scrolledForRef = React.useRef<string | null>(null)
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  React.useEffect(() => {
    if (!targetId) {
      scrolledForRef.current = null
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      onHighlight(null)
      return
    }
    if (scrolledForRef.current === targetId) return
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(targetId)
        : targetId.replace(/["\\]/g, "\\$&")
    const el = document.querySelector<HTMLElement>(`[data-message-id="${escaped}"]`)
    if (!el) return
    scrolledForRef.current = targetId
    el.scrollIntoView({ behavior: "smooth", block: "center" })
    onHighlight(targetId)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      onHighlight(null)
    }, 2200)
  }, [targetId, messageCount, onHighlight])

  return null
}

export const LATEST_ROWS_FIRST = 16
export const EARLIER_ROWS_PER_FRAME = 12

const HISTORICAL_ROW_STYLE: React.CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto 96px",
}

const TranscriptRow = React.memo(function TranscriptRow({
  message,
  isPending,
  isSquad,
  members,
  streaming,
  awaiting,
  groupPosition,
  divider,
  anchor,
  highlighted,
  offscreenVirtualizable,
}: {
  message: XirynMessage
  isPending: boolean
  isSquad: boolean
  members: AgentLite[]
  streaming: boolean
  awaiting: boolean
  groupPosition: MessageGroupPosition
  divider: Date | null
  anchor: "latest-question" | "latest-reply" | undefined
  highlighted: boolean
  offscreenVirtualizable: boolean
}) {
  const threadDivider = isPending ? null : threadDividerOf(message)
  if (threadDivider) return <ThreadDivider {...threadDivider} />
  const voiceMs = isPending ? null : voiceCallDuration(message)
  const body =
    message.role === "user" ? (
      <UserMessage
        message={message}
        groupPosition={groupPosition}
        addressee={
          !isPending && isSquad
            ? members.find((member) => member.id === message.metadata?.agentId)
            : undefined
        }
      />
    ) : !isPending &&
      message.role === "assistant" &&
      hasVisibleContent(message, streaming) ? (
      <AgentMessage
        message={message}
        members={members}
        streaming={streaming}
        awaiting={awaiting}
        showAuthor={isSquad}
        groupPosition={groupPosition}
      />
    ) : null
  const wrapped = body ? (
    <div
      data-message-id={message.id}
      data-group={groupPosition}
      data-anchor={anchor}
      data-highlighted={highlighted ? "true" : undefined}
      style={
        offscreenVirtualizable && !streaming && !highlighted
          ? HISTORICAL_ROW_STYLE
          : undefined
      }
      className={cn(
        "scroll-mt-6 rounded-2xl transition-colors duration-700",
        (groupPosition === "middle" || groupPosition === "last") && "-mt-4",
        highlighted && "bg-rigel/15 ring-1 ring-rigel/40"
      )}
    >
      {body}
    </div>
  ) : null
  if (voiceMs === null && !divider) return wrapped
  return (
    <>
      {divider && <TimeDivider date={divider} />}
      {wrapped}
      {voiceMs !== null && <VoiceChatMarker durationMs={voiceMs} />}
    </>
  )
})

export function Transcript({
  messages,
  members,
  status,
  isSquad,
  empty,
  footer,
  pending = [],
  pendingCount = pending.length,
  onLoadOlder,
}: {
  messages: XirynMessage[]
  members: AgentLite[]
  status: ChatStatus
  isSquad: boolean
  empty: React.ReactNode
  footer?: React.ReactNode
  pending?: XirynMessage[]
  pendingCount?: number
  // Set while older messages are left to load
  onLoadOlder?: () => Promise<unknown>
}) {
  const [highlightedId, setHighlightedId] = React.useState<string | null>(null)
  const busy = status === "submitted" || status === "streaming"
  const shown = React.useMemo(() => splitAtSteers(messages), [messages])
  const last = shown[shown.length - 1]
  const all = React.useMemo(() => {
    if (pending.length === 0) return shown
    let end = shown.length
    while (
      end > 0 &&
      shown[end - 1].role === "assistant" &&
      !hasVisibleContent(shown[end - 1], busy && end - 1 === shown.length - 1)
    ) {
      end--
    }
    return [...shown.slice(0, end), ...pending]
  }, [shown, pending, busy])
  const visibleShownCount = all.length - pending.length
  const dividers = React.useMemo(() => timeDividers(all), [all])
  const groupPositions = React.useMemo(
    () => messageGroupPositions(all, dividers, busy),
    [all, dividers, busy]
  )
  const indicator = busy ? workingIndicatorProps(messages, members, shown) : null
  const batchSize = indicator ? workingBatchSize(shown, pendingCount) : 1
  const step = indicator ? workingStep(messages, shown, pendingCount) : null

  // Progressive latest-first mount for long chats: paint the newest rows on
  // frame 1, then fill earlier rows at EARLIER_ROWS_PER_FRAME per animation
  // frame. SSR renders all rows immediately.
  const [renderedTail, setRenderedTail] = React.useState(() =>
    typeof window === "undefined" ? Number.MAX_SAFE_INTEGER : LATEST_ROWS_FIRST
  )
  const needsProgressiveFill = renderedTail < all.length
  React.useEffect(() => {
    if (!needsProgressiveFill) return
    const rafId = requestAnimationFrame(() => {
      setRenderedTail((count) => Math.min(all.length, count + EARLIER_ROWS_PER_FRAME))
    })
    return () => cancelAnimationFrame(rafId)
  }, [needsProgressiveFill, renderedTail, all.length])
  const startIndex = Math.max(0, all.length - renderedTail)

  let latestQuestionIndex = -1
  for (let i = shown.length - 1; i >= 0; i--) {
    if (shown[i].role === "user") {
      latestQuestionIndex = i
      break
    }
  }
  let latestReplyIndex = -1
  if (latestQuestionIndex >= 0) {
    for (let i = latestQuestionIndex + 1; i < shown.length; i++) {
      if (shown[i].role === "assistant") {
        latestReplyIndex = i
        if (hasVisibleContent(shown[i], busy && shown[i] === last)) break
      }
    }
  }
  const latestQuestionId = latestQuestionIndex >= 0 ? shown[latestQuestionIndex].id : null

  const [anchorState, setAnchorState] = React.useState(() => ({
    questionId: latestQuestionId,
    wasBusy: busy,
    turn: 0,
    anchorKey: null as string | null,
  }))
  if (anchorState.wasBusy !== busy || anchorState.questionId !== latestQuestionId) {
    const becameBusy = busy && !anchorState.wasBusy
    const questionChanged =
      latestQuestionId !== null && latestQuestionId !== anchorState.questionId
    const nextTurn = becameBusy ? anchorState.turn + 1 : anchorState.turn
    setAnchorState({
      questionId: latestQuestionId,
      wasBusy: busy,
      turn: nextTurn,
      anchorKey:
        latestQuestionId !== null && (becameBusy || questionChanged)
          ? `${latestQuestionId}:${nextTurn}`
          : anchorState.anchorKey,
    })
  }

  return (
    <Conversation
      className="relative min-h-0 flex-1"
      resize="smooth"
      initial="instant"
      anchorSelector='[data-anchor="latest-question"]'
      replySelector='[data-anchor="latest-reply"]'
      anchorKey={anchorState.anchorKey}
    >
      <React.Suspense fallback={null}>
        <MessageJump messageCount={shown.length} onHighlight={setHighlightedId} />
      </React.Suspense>
      <AddToChat />
      <ConversationContent className="mx-auto flex w-full max-w-[920px] flex-col gap-5 px-6 py-8">
        {messages.length === 0 && empty}
        {onLoadOlder && startIndex === 0 && messages.length > 0 && (
          <LoadOlder onLoad={onLoadOlder} />
        )}
        {all.slice(startIndex).map((message, offset) => {
          const index = startIndex + offset
          const isPending = index >= visibleShownCount
          const anchor = isPending
            ? undefined
            : index === latestQuestionIndex
              ? "latest-question"
              : index === latestReplyIndex
                ? "latest-reply"
                : undefined
          return (
            <TranscriptRow
              key={message.id}
              message={message}
              isPending={isPending}
              isSquad={isSquad}
              members={members}
              streaming={!isPending && busy && message === last}
              awaiting={!isPending && !busy && message === last}
              groupPosition={groupPositions[index]}
              divider={dividers[index]}
              anchor={anchor}
              highlighted={highlightedId === message.id}
              offscreenVirtualizable={!isPending && index < all.length - 4}
            />
          )
        })}
        {footer}
        {indicator && (
          <WorkingIndicator
            author={indicator.author}
            mode={indicator.mode}
            batchSize={batchSize}
            step={step}
            scrollKey={`${all.length}:${footer ? 1 : 0}:${batchSize}:${stepStatusLabel(step) ?? ""}`}
          />
        )}
      </ConversationContent>
      <ConversationScrollButton
        aria-label="Scroll to latest"
        className="grid size-8 place-items-center border bg-popover text-muted-foreground shadow-md hover:text-foreground dark:bg-popover dark:hover:text-foreground"
      />
    </Conversation>
  )
}

export { toolName }

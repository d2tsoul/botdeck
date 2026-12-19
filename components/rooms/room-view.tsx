"use client"

import * as React from "react"
import Link from "next/link"
import {
  AlertCircleIcon,
  ArrowDownIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  Link2Icon,
  RefreshCwIcon,
  SettingsIcon,
  SparklesIcon,
  UserPlusIcon,
  UsersIcon,
  WifiOffIcon,
} from "lucide-react"

import { SlingshotSend } from "@/components/ghost/slingshot-send"
import { BotProfileAvatar, Glyph } from "@/components/glyph"
import {
  RoomChatIcon,
  RoomIconPicker,
  useRoomChatIcon,
} from "@/components/rooms/room-icon"
import { Badge } from "@/components/ui/badge"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useWorkspace } from "@/components/workspace/context"
import type {
  RelayBot,
  RelayInvite,
  RelayMessage,
  RelayPresenceUser,
  RelayRoom,
  RelayRoomMember,
  RelayServerEvent,
  RelayUser,
} from "@/lib/chat-relay/client"
import {
  toBotHandle,
  type ChatRelayRoomMessagesPayload,
  type ChatRelayStatusPayload,
} from "@/lib/chat-relay/invite-url"
import { cn } from "@/lib/utils"
import type { NavAgent } from "@/queries/workspace"

/* ─────────────────────────── Constants & Types ─────────────────────────── */

type ConnectionState = "live" | "reconnecting" | "offline"
type MessageGroupPosition = "single" | "first" | "middle" | "last"

type TypingEntry = {
  key: string
  label: string
  isBot: boolean
  updatedAt: number
}

type MentionCandidate = {
  kind: "bot" | "human"
  id: string
  handle: string
  displayName: string
  glyph?: string
  avatarUrl?: string | null
  subtitle?: string
}

type LoadError = {
  kind: "unconfigured" | "not_found" | "unreachable"
  message: string
}

type InviteState = {
  invite: RelayInvite
  joinUrl: string
}

const GROUP_WINDOW_MS = 3 * 60 * 1000
const TIME_DIVIDER_GAP_MS = 10 * 60 * 1000
const TYPING_TTL_MS = 8_000
const NEAR_BOTTOM_PX = 120
const RELAY_MEDIA_ID_RE = /^med_[a-f0-9]+$/
const RELAY_MEDIA_PATH_RE = /^\/api\/media\/(med_[a-f0-9]+)$/
const PROXY_MEDIA_PATH_RE = /^\/api\/chat-relay\/media\/med_[a-f0-9]+$/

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

/* ──────────────────────────── Pure Helpers ─────────────────────────────── */

function toDate(ts: number): Date {
  const ms = ts < 1e12 ? ts * 1000 : ts
  return new Date(ms)
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function formatClockTime(ts: number): string {
  const date = toDate(ts)
  const hours = date.getHours()
  const minutes = String(date.getMinutes()).padStart(2, "0")
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`
}

function formatTimeDivider(date: Date, now: Date = new Date()): string {
  const hours = date.getHours()
  const minutes = String(date.getMinutes()).padStart(2, "0")
  const time = `${hours % 12 || 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`
  if (sameDay(date, now)) return `Today ${time}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(date, yesterday)) return `Yesterday ${time}`
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${time}`
}

function mergeMessages(
  existing: readonly RelayMessage[],
  incoming: readonly RelayMessage[]
): RelayMessage[] {
  if (incoming.length === 0) return existing as RelayMessage[]
  const byId = new Map<string, RelayMessage>()
  const idBySeq = new Map<number, string>()

  for (const msg of existing) {
    byId.set(msg.id, msg)
    if (msg.seq > 0) idBySeq.set(msg.seq, msg.id)
  }

  let changed = false
  for (const msg of incoming) {
    if (msg.seq > 0) {
      const existingId = idBySeq.get(msg.seq)
      if (existingId && existingId !== msg.id) {
        byId.delete(existingId)
        changed = true
      }
      idBySeq.set(msg.seq, msg.id)
    }
    const prev = byId.get(msg.id)
    if (!prev || prev.seq !== msg.seq || prev.text !== msg.text) {
      byId.set(msg.id, msg)
      changed = true
    }
  }

  if (!changed) return existing as RelayMessage[]

  return [...byId.values()].sort((a, b) => {
    if (a.seq !== b.seq) return a.seq - b.seq
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
    return a.id.localeCompare(b.id)
  })
}

function upsertBot(bots: readonly RelayBot[], incoming: RelayBot): RelayBot[] {
  const lowerHandle = incoming.handle.toLowerCase()
  const index = bots.findIndex(
    (b) => b.id === incoming.id || b.handle.toLowerCase() === lowerHandle
  )
  if (index === -1) return [...bots, incoming]
  const next = [...bots]
  next[index] = incoming
  return next
}

function upsertMember(
  members: readonly RelayRoomMember[],
  user: RelayPresenceUser
): RelayRoomMember[] {
  const exists = members.some((m) => m.userId === user.id)
  if (exists) return members as RelayRoomMember[]
  return [
    ...members,
    {
      userId: user.id,
      handle: user.handle,
      displayName: user.displayName,
      role: "member",
      joinedAt: Date.now(),
    },
  ]
}

function computeMessageMeta(messages: readonly RelayMessage[]): Array<{
  divider: Date | null
  groupPosition: MessageGroupPosition
}> {
  const dividers: (Date | null)[] = []
  let prevDate: Date | null = null

  for (const msg of messages) {
    const at = toDate(msg.createdAt)
    const show =
      prevDate === null || at.getTime() - prevDate.getTime() >= TIME_DIVIDER_GAP_MS
    dividers.push(show ? at : null)
    prevDate = at
  }

  const joinsPrev = (i: number): boolean => {
    if (i <= 0) return false
    if (dividers[i] !== null) return false
    const prev = messages[i - 1]
    const curr = messages[i]
    if (prev.senderType !== curr.senderType) return false
    if (prev.senderId !== curr.senderId) return false
    const prevMs = toDate(prev.createdAt).getTime()
    const currMs = toDate(curr.createdAt).getTime()
    return Math.abs(currMs - prevMs) <= GROUP_WINDOW_MS
  }

  return messages.map((_, i) => {
    const prev = joinsPrev(i)
    const next = i < messages.length - 1 && joinsPrev(i + 1)
    let groupPosition: MessageGroupPosition = "single"
    if (prev && next) groupPosition = "middle"
    else if (next) groupPosition = "first"
    else if (prev) groupPosition = "last"
    return { divider: dividers[i], groupPosition }
  })
}

function bubbleCornerClass(
  side: "left" | "right",
  position: MessageGroupPosition
): string {
  const joinTop = position === "middle" || position === "last"
  const joinBottom = position === "first" || position === "middle"
  if (!joinTop && !joinBottom) return ""
  if (side === "right") {
    return cn(joinTop && "rounded-tr-[6px]", joinBottom && "rounded-br-[6px]")
  }
  return cn(joinTop && "rounded-tl-[6px]", joinBottom && "rounded-bl-[6px]")
}

function findActiveMention(
  text: string,
  cursor: number
): { start: number; end: number; query: string } | null {
  const before = text.slice(0, cursor)
  const match = before.match(/(?:^|[\s(])@([a-zA-Z0-9_-]*)$/)
  if (!match) return null
  const query = match[1]
  const atIndex = cursor - query.length - 1
  if (atIndex < 0 || text[atIndex] !== "@") return null
  return { start: atIndex, end: cursor, query }
}

function insertMentionText(
  text: string,
  cursor: number,
  handle: string,
  replaceRange?: { start: number; end: number } | null
): { nextText: string; nextCursor: number } {
  const token = `@${handle} `
  if (replaceRange) {
    const before = text.slice(0, replaceRange.start)
    const after = text.slice(replaceRange.end)
    const afterTrimmed = after.startsWith(" ") ? after.slice(1) : after
    const nextText = `${before}${token}${afterTrimmed}`
    return { nextText, nextCursor: before.length + token.length }
  }

  const safeCursor = Math.max(0, Math.min(cursor, text.length))
  const before = text.slice(0, safeCursor)
  const after = text.slice(safeCursor)
  const needsSpaceBefore = before.length > 0 && !/[\s(]$/.test(before)
  const prefix = needsSpaceBefore ? " " : ""
  const afterTrimmed = after.startsWith(" ") ? after.slice(1) : after
  const nextText = `${before}${prefix}${token}${afterTrimmed}`
  return { nextText, nextCursor: before.length + prefix.length + token.length }
}

function formatTypingLine(entries: readonly TypingEntry[]): string {
  if (entries.length === 0) return ""
  if (entries.length === 1) return `${entries[0].label} is typing…`
  if (entries.length === 2) {
    return `${entries[0].label} and ${entries[1].label} are typing…`
  }
  const extra = entries.length - 2
  return `${entries[0].label}, ${entries[1].label}, and ${extra} ${extra === 1 ? "other" : "others"} are typing…`
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function resolveRelayAvatarUrl(
  avatarUrl?: string | null,
  avatarMediaId?: string | null
): string | null {
  const cleanMediaId = avatarMediaId?.trim() ?? ""
  if (RELAY_MEDIA_ID_RE.test(cleanMediaId)) {
    return `/api/chat-relay/media/${encodeURIComponent(cleanMediaId)}`
  }

  const cleanUrl = avatarUrl?.trim() ?? ""
  if (!cleanUrl) return null

  const relayPathMatch = cleanUrl.match(RELAY_MEDIA_PATH_RE)
  if (relayPathMatch) {
    return `/api/chat-relay/media/${encodeURIComponent(relayPathMatch[1])}`
  }

  if (PROXY_MEDIA_PATH_RE.test(cleanUrl)) {
    return cleanUrl
  }

  if (/^https?:\/\//i.test(cleanUrl)) {
    try {
      const parsed = new URL(cleanUrl)
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString()
      }
    } catch {
      return null
    }
  }

  return null
}

function resolveBotAvatarUrl(
  bot: RelayBot | undefined,
  me: RelayUser | null,
  localAgents: readonly NavAgent[]
): string | null {
  if (!bot) return null
  const synced = resolveRelayAvatarUrl(bot.avatarUrl, bot.avatarMediaId)
  if (synced) return synced

  if (me && bot.ownerUserId === me.id && localAgents.length > 0) {
    const lowerHandle = bot.handle.toLowerCase()
    const lowerName = bot.displayName.trim().toLowerCase()
    const match =
      localAgents.find((agent) => toBotHandle(agent.name, agent.id) === lowerHandle) ??
      (bot.glyph
        ? localAgents.find((agent) => agent.glyph && agent.glyph === bot.glyph)
        : undefined) ??
      localAgents.find((agent) => agent.name.trim().toLowerCase() === lowerName)
    if (match?.avatarUrl?.trim()) {
      return match.avatarUrl.trim()
    }
  }

  return null
}

function BotCircleAvatar({
  name,
  seed,
  avatarUrl,
  className,
}: {
  name: string
  seed: string
  avatarUrl?: string | null
  className?: string
}) {
  return (
    <BotProfileAvatar
      name={name}
      avatarUrl={avatarUrl}
      fallback={<Glyph seed={seed} className="size-full rounded-full ring-0" />}
      className={cn("rounded-full", className)}
    />
  )
}

/* ──────────────────────── Rich Text & Code Blocks ──────────────────────── */

type TextBlock =
  { kind: "text"; content: string } | { kind: "code"; lang: string; content: string }

function splitCodeBlocks(raw: string): TextBlock[] {
  const blocks: TextBlock[] = []
  const fenceRe = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = fenceRe.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const before = raw.slice(lastIndex, match.index)
      if (before.trim().length > 0) {
        blocks.push({ kind: "text", content: before.replace(/^\n+|\n+$/g, "") })
      }
    }
    blocks.push({
      kind: "code",
      lang: match[1]?.trim() ?? "",
      content: (match[2] ?? "").replace(/\n$/, ""),
    })
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < raw.length) {
    const tail = raw.slice(lastIndex)
    if (tail.length > 0) {
      blocks.push({
        kind: "text",
        content: lastIndex > 0 ? tail.replace(/^\n+/, "") : tail,
      })
    }
  }

  return blocks.length > 0 ? blocks : [{ kind: "text", content: raw }]
}

function CodeBlockCard({ lang, content }: { lang: string; content: string }) {
  const [copied, setCopied] = React.useState(false)

  const handleCopy = async () => {
    const ok = await copyToClipboard(content)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } else {
      toast.add({ type: "error", title: "Couldn't copy code" })
    }
  }

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-[var(--track)] bg-[var(--sidebar)] text-left">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-1.5">
        <span className="font-mono text-[11px] text-[var(--ink-muted)]">
          {lang || "code"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--ink-muted)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--ink)]"
        >
          {copied ? (
            <>
              <CheckIcon className="size-3 text-[var(--up)]" />
              Copied
            </>
          ) : (
            <>
              <CopyIcon className="size-3" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto px-3.5 py-2.5 font-mono text-[13px] leading-relaxed text-[var(--paper)]">
        <code>{content}</code>
      </pre>
    </div>
  )
}

function renderInlineMentionsAndBold(
  segment: string,
  highlightHandles: ReadonlySet<string>,
  keyPrefix: string,
  allowBold: boolean
): React.ReactNode[] {
  const parts: React.ReactNode[] = []
  const tokenRe = allowBold
    ? /(\*\*[^*\n]+\*\*|(?<=^|[\s(])@[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}\b)/g
    : /((?<=^|[\s(])@[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}\b)/g

  let lastIndex = 0
  let match: RegExpExecArray | null
  let idx = 0

  while ((match = tokenRe.exec(segment)) !== null) {
    if (match.index > lastIndex) {
      parts.push(segment.slice(lastIndex, match.index))
    }
    const token = match[0]
    if (allowBold && token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-medium text-[var(--ink)]">
          {token.slice(2, -2)}
        </strong>
      )
    } else if (token.startsWith("@")) {
      const handle = token.slice(1).toLowerCase()
      const known = highlightHandles.has(handle)
      parts.push(
        <span
          key={`${keyPrefix}-m-${idx}`}
          className={cn(
            "inline-block rounded-[6px] px-1 py-px font-medium",
            known
              ? "bg-[var(--ink)]/12 text-[var(--ink)] ring-1 ring-[var(--ink)]/10"
              : "bg-[var(--ink)]/[0.07] text-[var(--ink-2)]"
          )}
        >
          {token}
        </span>
      )
    } else {
      parts.push(token)
    }
    lastIndex = match.index + token.length
    idx += 1
  }

  if (lastIndex < segment.length) {
    parts.push(segment.slice(lastIndex))
  }

  return parts
}

function renderInlineFormatted(
  text: string,
  highlightHandles: ReadonlySet<string>,
  options: { isOwn?: boolean; allowBold?: boolean } = {}
): React.ReactNode {
  const inlineCodeRe = /(`[^`\n]+`)/g
  const chunks = text.split(inlineCodeRe)

  return chunks.map((chunk, i) => {
    if (chunk.length >= 2 && chunk.startsWith("`") && chunk.endsWith("`")) {
      return (
        <code
          key={`code-${i}`}
          className={cn(
            "rounded-[6px] px-[0.38em] py-[0.1em] font-mono text-[0.88em] text-[var(--ink)]",
            options.isOwn ? "bg-[var(--ground)]/35" : "bg-[var(--surface)]"
          )}
        >
          {chunk.slice(1, -1)}
        </code>
      )
    }
    return (
      <React.Fragment key={`seg-${i}`}>
        {renderInlineMentionsAndBold(
          chunk,
          highlightHandles,
          `seg-${i}`,
          Boolean(options.allowBold)
        )}
      </React.Fragment>
    )
  })
}

function RichMessageText({
  text,
  highlightHandles,
  isBot,
  isOwn,
}: {
  text: string
  highlightHandles: ReadonlySet<string>
  isBot?: boolean
  isOwn?: boolean
}) {
  const blocks = React.useMemo(() => splitCodeBlocks(text), [text])
  const hasCodeBlock = blocks.some((b) => b.kind === "code")

  if (!hasCodeBlock) {
    return (
      <span className="break-words whitespace-pre-wrap">
        {renderInlineFormatted(text, highlightHandles, {
          isOwn,
          allowBold: isBot,
        })}
      </span>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {blocks.map((block, i) =>
        block.kind === "code" ? (
          <CodeBlockCard key={i} lang={block.lang} content={block.content} />
        ) : (
          <span key={i} className="break-words whitespace-pre-wrap">
            {renderInlineFormatted(block.content, highlightHandles, {
              isOwn,
              allowBold: isBot,
            })}
          </span>
        )
      )}
    </div>
  )
}

/* ─────────────────────────────── Subviews ──────────────────────────────── */

function ConnectionPill({ state }: { state: ConnectionState }) {
  const label =
    state === "live" ? "Live" : state === "reconnecting" ? "Reconnecting…" : "Offline"

  return (
    <span
      data-testid="room-connection-pill"
      data-state={state}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-muted)] ring-1 ring-[var(--track)]/80"
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          state === "live" && "animate-pulse-dot bg-[var(--up)] text-[var(--up)]",
          state === "reconnecting" && "animate-pulse bg-[var(--warn)]",
          state === "offline" && "bg-[var(--ink-faint)]"
        )}
      />
      <span>{label}</span>
    </span>
  )
}

function RoomMessageRow({
  message,
  me,
  bot,
  botAvatarUrl,
  member,
  groupPosition,
  divider,
  highlightHandles,
  onMentionClick,
}: {
  message: RelayMessage
  me: RelayUser | null
  bot: RelayBot | undefined
  botAvatarUrl: string | null
  member: RelayRoomMember | undefined
  groupPosition: MessageGroupPosition
  divider: Date | null
  highlightHandles: ReadonlySet<string>
  onMentionClick: (handle: string) => void
}) {
  const isBot = message.senderType === "bot"
  const isOwn = !isBot && me !== null && message.senderId === me.id
  const isGroupEnd = groupPosition === "single" || groupPosition === "last"
  const isGroupedContinuation = groupPosition === "middle" || groupPosition === "last"
  const timeLabel = formatClockTime(message.createdAt)
  const hasCodeBlock = message.text.includes("```")
  const senderLabel = isBot
    ? bot?.displayName || message.senderName
    : member?.displayName || message.senderName
  const humanAvatarUrl = !isBot ? resolveRelayAvatarUrl(member?.avatarUrl) : null

  return (
    <>
      {divider && (
        <div className="py-2 text-center text-[12px] text-[var(--ink-muted)] select-none">
          {formatTimeDivider(divider)}
        </div>
      )}

      {isOwn ? (
        <div
          data-testid="room-message-own"
          data-message-id={message.id}
          className={cn(
            "group flex w-full flex-col items-end",
            isGroupedContinuation ? "mt-1" : "mt-4 first:mt-0"
          )}
        >
          <div
            className={cn(
              "max-w-[82%] min-w-0 rounded-[22px] bg-[var(--fill-active)] px-4 py-2.5 text-[length:var(--message-text)] leading-[var(--message-leading)] text-[var(--ink)] sm:max-w-[70%]",
              bubbleCornerClass("right", groupPosition)
            )}
          >
            <RichMessageText
              text={message.text}
              highlightHandles={highlightHandles}
              isOwn
            />
          </div>
          {isGroupEnd && (
            <span className="mt-1 pr-1.5 text-[10px] leading-none text-[var(--ink-faint)] tabular-nums select-none">
              {timeLabel}
            </span>
          )}
        </div>
      ) : (
        <div
          data-testid={isBot ? "room-message-bot" : "room-message-human"}
          data-message-id={message.id}
          className={cn(
            "group flex w-full justify-start",
            isGroupedContinuation ? "mt-1" : "mt-4 first:mt-0"
          )}
        >
          <div
            className={cn(
              "grid min-w-0 grid-cols-[1.75rem_minmax(0,auto)] items-end gap-x-2",
              hasCodeBlock ? "max-w-full sm:max-w-[88%]" : "max-w-[88%] sm:max-w-[78%]"
            )}
          >
            <div className="col-start-1 row-start-1 flex items-end">
              {isGroupEnd ? (
                isBot && bot?.handle ? (
                  <button
                    type="button"
                    onClick={() => onMentionClick(bot.handle)}
                    title={senderLabel}
                    aria-label={`Mention @${bot.handle}`}
                    className="rounded-full transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
                  >
                    <BotCircleAvatar
                      name={senderLabel}
                      seed={bot.glyph || message.senderId}
                      avatarUrl={botAvatarUrl}
                      className="size-7 text-[11px]"
                    />
                  </button>
                ) : isBot ? (
                  <div title={senderLabel} className="flex">
                    <BotCircleAvatar
                      name={senderLabel}
                      seed={bot?.glyph || message.senderId}
                      avatarUrl={botAvatarUrl}
                      className="size-7 text-[11px]"
                    />
                  </div>
                ) : (
                  <div title={senderLabel} className="flex">
                    <BotProfileAvatar
                      name={senderLabel}
                      avatarUrl={humanAvatarUrl}
                      className="size-7 rounded-full text-[11px]"
                    />
                  </div>
                )
              ) : null}
            </div>

            <div
              className={cn(
                "col-start-2 row-start-1 w-fit max-w-full min-w-0 rounded-[22px] px-4 py-2.5 text-[length:var(--message-text)] leading-[var(--message-leading)] text-[var(--ink)]",
                isBot
                  ? "bg-[var(--fill-strong)]"
                  : "border border-[var(--line)] bg-[var(--raised)]",
                bubbleCornerClass("left", groupPosition)
              )}
            >
              <RichMessageText
                text={message.text}
                highlightHandles={highlightHandles}
                isBot={isBot}
              />
            </div>

            {isGroupEnd && (
              <span className="col-start-2 row-start-2 mt-1 justify-self-end pr-1.5 text-[10px] leading-none text-[var(--ink-faint)] tabular-nums select-none">
                {timeLabel}
              </span>
            )}
          </div>
        </div>
      )}
    </>
  )
}

/* ─────────────────────────────── RoomView ──────────────────────────────── */

export function RoomView({ roomId }: { roomId: string }) {
  return <RoomViewInner key={roomId} roomId={roomId} />
}

function RoomViewInner({ roomId }: { roomId: string }) {
  const { nav } = useWorkspace()
  const [room, setRoom] = React.useState<RelayRoom | null>(null)
  const [me, setMe] = React.useState<RelayUser | null>(null)
  const [messages, setMessages] = React.useState<RelayMessage[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState<LoadError | null>(null)
  const [reloadNonce, setReloadNonce] = React.useState(0)

  const [connectionState, setConnectionState] =
    React.useState<ConnectionState>("reconnecting")
  const [onlineUsers, setOnlineUsers] = React.useState<Map<string, RelayPresenceUser>>(
    () => new Map()
  )
  const [typingMap, setTypingMap] = React.useState<Map<string, TypingEntry>>(
    () => new Map()
  )

  const [bridgeStatus, setBridgeStatus] = React.useState<ChatRelayStatusPayload | null>(
    null
  )
  const [syncingBridge, setSyncingBridge] = React.useState(false)

  const [membersOpen, setMembersOpen] = React.useState(false)
  const [inviteOpen, setInviteOpen] = React.useState(false)
  const [inviteState, setInviteState] = React.useState<InviteState | null>(null)
  const [creatingInvite, setCreatingInvite] = React.useState(false)
  const [inviteError, setInviteError] = React.useState<string | null>(null)
  const [copiedInvite, setCopiedInvite] = React.useState(false)

  const [text, setText] = React.useState("")
  const [cursor, setCursor] = React.useState(0)
  const [sending, setSending] = React.useState(false)
  const [mentionIndex, setMentionIndex] = React.useState(0)
  const [mentionDismissedAt, setMentionDismissedAt] = React.useState<number | null>(null)

  const [isNearBottom, setIsNearBottom] = React.useState(true)
  const [unseenCount, setUnseenCount] = React.useState(0)
  const [roomIconSrc, setRoomIconSrc] = useRoomChatIcon(roomId)
  const [iconPickerOpen, setIconPickerOpen] = React.useState(false)

  const scrollRef = React.useRef<HTMLDivElement>(null)
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)
  const lastSeqRef = React.useRef(0)
  const seenMessageIdsRef = React.useRef<Set<string>>(new Set())
  const isNearBottomRef = React.useRef(true)
  const hasInitializedScrollRef = React.useRef(false)
  const meRef = React.useRef<RelayUser | null>(null)
  const botsByIdRef = React.useRef<Map<string, RelayBot>>(new Map())

  React.useEffect(() => {
    meRef.current = me
  }, [me])

  const scrollToBottom = React.useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior })
    isNearBottomRef.current = true
    setIsNearBottom(true)
    setUnseenCount(0)
  }, [])

  const fetchBridgeStatus = React.useCallback(async () => {
    try {
      const res = await fetch("/api/chat-relay", { cache: "no-store" })
      if (!res.ok) return
      const payload = (await res.json()) as ChatRelayStatusPayload
      setBridgeStatus(payload)
    } catch {
      // Best-effort bridge status lookup
    }
  }, [])

  const catchUpMessages = React.useCallback(
    async (options: { includeRoom?: boolean } = {}) => {
      try {
        const afterSeq = lastSeqRef.current
        const params = new URLSearchParams({
          afterSeq: String(afterSeq),
          limit: "100",
        })
        if (options.includeRoom) params.set("includeRoom", "1")
        const res = await fetch(
          `/api/chat-relay/rooms/${encodeURIComponent(roomId)}/messages?${params.toString()}`,
          { cache: "no-store" }
        )
        if (!res.ok) return
        const data = (await res.json()) as ChatRelayRoomMessagesPayload
        if (data.room) setRoom(data.room)
        if (data.me) setMe(data.me)
        if (data.lastSeq > lastSeqRef.current) {
          lastSeqRef.current = data.lastSeq
        }
        if (data.messages.length > 0) {
          for (const msg of data.messages) seenMessageIdsRef.current.add(msg.id)
          setMessages((prev) => mergeMessages(prev, data.messages))
        }
      } catch {
        // Ignore transient catch-up failure; SSE will continue
      }
    },
    [roomId]
  )

  /* ── Initial history + room metadata + bridge status ── */
  React.useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function loadInitial() {
      setLoading(true)
      setLoadError(null)
      try {
        const [msgRes, statusRes] = await Promise.all([
          fetch(
            `/api/chat-relay/rooms/${encodeURIComponent(roomId)}/messages?afterSeq=0&limit=100&includeRoom=1`,
            { cache: "no-store", signal: controller.signal }
          ),
          fetch("/api/chat-relay", {
            cache: "no-store",
            signal: controller.signal,
          }).catch(() => null),
        ])

        if (!active) return

        if (statusRes?.ok) {
          const statusPayload = (await statusRes.json()) as ChatRelayStatusPayload
          if (active) setBridgeStatus(statusPayload)
        }

        if (!msgRes.ok) {
          const errBody = (await msgRes.json().catch(() => null)) as {
            error?: string
          } | null
          const errMsg = errBody?.error ?? `Failed to load room (${msgRes.status}).`
          if (msgRes.status === 400) {
            setLoadError({ kind: "unconfigured", message: errMsg })
          } else if (
            msgRes.status === 404 ||
            msgRes.status === 403 ||
            msgRes.status === 401
          ) {
            setLoadError({ kind: "not_found", message: errMsg })
          } else {
            setLoadError({ kind: "unreachable", message: errMsg })
          }
          setConnectionState("offline")
          setLoading(false)
          return
        }

        const data = (await msgRes.json()) as ChatRelayRoomMessagesPayload
        if (!active) return

        if (!data.room) {
          setLoadError({
            kind: "not_found",
            message: "This room could not be found on your chat relay server.",
          })
          setConnectionState("offline")
          setLoading(false)
          return
        }

        const sorted = mergeMessages([], data.messages)
        seenMessageIdsRef.current = new Set(sorted.map((m) => m.id))
        lastSeqRef.current = Math.max(data.lastSeq, sorted[sorted.length - 1]?.seq ?? 0)
        setRoom(data.room)
        setMe(data.me ?? null)
        setMessages(sorted)
        setLoadError(null)
        setLoading(false)
      } catch (error) {
        if (!active || controller.signal.aborted) return
        setLoadError({
          kind: "unreachable",
          message:
            error instanceof Error
              ? error.message
              : "Could not reach the chat relay server.",
        })
        setConnectionState("offline")
        setLoading(false)
      }
    }

    void loadInitial()

    return () => {
      active = false
      controller.abort()
    }
  }, [roomId, reloadNonce])

  /* ── SSE real-time subscription with reconnect & catch-up ── */
  const readyForStream = !loading && !loadError && room !== null

  React.useEffect(() => {
    if (!readyForStream) return

    let closed = false
    let es: EventSource | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let reconnectAttempt = 0
    let hasConnectedBefore = false

    const scheduleReconnect = () => {
      if (closed || reconnectTimer) return
      const delay = Math.min(10_000, 1500 * Math.pow(1.6, reconnectAttempt))
      reconnectAttempt += 1
      setConnectionState("reconnecting")
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        connect()
      }, delay)
    }

    const connect = () => {
      if (closed) return
      if (es) {
        es.close()
        es = null
      }

      const source = new EventSource(
        `/api/chat-relay/rooms/${encodeURIComponent(roomId)}/stream`
      )
      es = source

      source.onopen = () => {
        if (closed) return
        reconnectAttempt = 0
      }

      source.onmessage = (rawEvent) => {
        if (closed) return
        let event: RelayServerEvent
        try {
          event = JSON.parse(rawEvent.data) as RelayServerEvent
        } catch {
          return
        }

        if (event.type === "connected") {
          setConnectionState("live")
          setOnlineUsers((prev) => {
            const next = new Map(prev)
            next.set(event.user.id, event.user)
            return next
          })
          return
        }

        if (event.type === "subscribed") {
          setConnectionState("live")
          if (hasConnectedBefore) {
            void catchUpMessages({ includeRoom: true })
          }
          hasConnectedBefore = true
          setOnlineUsers(() => {
            const next = new Map<string, RelayPresenceUser>()
            for (const user of event.online) next.set(user.id, user)
            const currentMe = meRef.current
            if (currentMe && !next.has(currentMe.id)) {
              next.set(currentMe.id, {
                id: currentMe.id,
                handle: currentMe.handle,
                displayName: currentMe.displayName,
              })
            }
            return next
          })
          return
        }

        if (event.type === "message") {
          const msg = event.message
          const wasNew = !seenMessageIdsRef.current.has(msg.id)
          seenMessageIdsRef.current.add(msg.id)
          if (msg.seq > lastSeqRef.current) {
            lastSeqRef.current = msg.seq
          }
          setMessages((prev) => mergeMessages(prev, [msg]))
          // Clear typing indicator for this sender
          const botHandle =
            msg.senderType === "bot"
              ? botsByIdRef.current.get(msg.senderId)?.handle.toLowerCase()
              : undefined
          setTypingMap((prev) => {
            if (prev.size === 0) return prev
            const next = new Map(prev)
            let deleted = false
            for (const [key, entry] of next) {
              if (
                (msg.senderType === "human" && key === `user:${msg.senderId}`) ||
                (msg.senderType === "bot" &&
                  entry.isBot &&
                  ((botHandle && key === `bot:${botHandle}`) ||
                    entry.label.toLowerCase() === msg.senderName.toLowerCase() ||
                    entry.label.toLowerCase() === `@${msg.senderName.toLowerCase()}`))
              ) {
                next.delete(key)
                deleted = true
              }
            }
            return deleted ? next : prev
          })
          if (wasNew && !isNearBottomRef.current) {
            const own =
              msg.senderType === "human" &&
              meRef.current !== null &&
              msg.senderId === meRef.current.id
            if (!own) {
              setUnseenCount((count) => count + 1)
            }
          }
          return
        }

        if (event.type === "typing") {
          const currentMe = meRef.current
          if (!event.botHandle && currentMe && event.userId === currentMe.id) {
            return
          }
          const key = event.botHandle
            ? `bot:${event.botHandle.toLowerCase()}`
            : `user:${event.userId}`
          const label = event.botHandle
            ? `@${event.botHandle}`
            : event.displayName || `@${event.handle}`
          setTypingMap((prev) => {
            const next = new Map(prev)
            if (event.isTyping) {
              next.set(key, {
                key,
                label,
                isBot: Boolean(event.botHandle),
                updatedAt: Date.now(),
              })
            } else {
              next.delete(key)
            }
            return next
          })
          return
        }

        if (event.type === "presence") {
          if (event.event === "snapshot" && Array.isArray(event.online)) {
            setOnlineUsers(() => {
              const next = new Map<string, RelayPresenceUser>()
              for (const user of event.online ?? []) next.set(user.id, user)
              return next
            })
          } else if (event.event === "online" && event.user) {
            const joinedUser = event.user
            setOnlineUsers((prev) => {
              const next = new Map(prev)
              next.set(joinedUser.id, joinedUser)
              return next
            })
          } else if (event.event === "offline" && event.user) {
            const leftId = event.user.id
            setOnlineUsers((prev) => {
              if (!prev.has(leftId)) return prev
              const next = new Map(prev)
              next.delete(leftId)
              return next
            })
          } else if (event.event === "member_joined" && event.user) {
            const newMember = event.user
            setOnlineUsers((prev) => {
              const next = new Map(prev)
              next.set(newMember.id, newMember)
              return next
            })
            setRoom((prev) =>
              prev ? { ...prev, members: upsertMember(prev.members, newMember) } : prev
            )
          }
          return
        }

        if (event.type === "bot_registered") {
          setRoom((prev) =>
            prev ? { ...prev, bots: upsertBot(prev.bots, event.bot) } : prev
          )
          return
        }

        if (event.type === "error") {
          setConnectionState("reconnecting")
        }
      }

      source.onerror = () => {
        if (closed) return
        if (source.readyState === EventSource.CLOSED) {
          source.close()
          es = null
          scheduleReconnect()
        } else {
          setConnectionState("reconnecting")
        }
      }
    }

    connect()

    return () => {
      closed = true
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      if (es) {
        es.close()
        es = null
      }
    }
  }, [readyForStream, roomId, catchUpMessages])

  /* ── Expire stale typing indicators ── */
  React.useEffect(() => {
    if (typingMap.size === 0) return
    const timer = setInterval(() => {
      const cutoff = Date.now() - TYPING_TTL_MS
      setTypingMap((prev) => {
        let changed = false
        const next = new Map(prev)
        for (const [key, entry] of next) {
          if (entry.updatedAt < cutoff) {
            next.delete(key)
            changed = true
          }
        }
        return changed ? next : prev
      })
    }, 2000)
    return () => clearInterval(timer)
  }, [typingMap.size])

  /* ── Smart auto-scroll ── */
  const lastMessageId = messages[messages.length - 1]?.id ?? null
  React.useEffect(() => {
    if (loading || loadError) return
    if (!hasInitializedScrollRef.current) {
      hasInitializedScrollRef.current = true
      requestAnimationFrame(() => scrollToBottom("instant"))
      return
    }
    if (isNearBottomRef.current) {
      requestAnimationFrame(() => scrollToBottom("smooth"))
    }
  }, [loading, loadError, messages.length, lastMessageId, scrollToBottom])

  /* ── Auto-resize textarea fallback ── */
  React.useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`
  }, [text])

  const handleScroll = React.useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.clientHeight - el.scrollTop
    const near = distance <= NEAR_BOTTOM_PX
    isNearBottomRef.current = near
    setIsNearBottom(near)
    if (near) setUnseenCount(0)
  }, [])

  /* ── Derived lookup maps ── */
  const botsById = React.useMemo(() => {
    const map = new Map<string, RelayBot>()
    for (const bot of room?.bots ?? []) map.set(bot.id, bot)
    return map
  }, [room?.bots])

  React.useEffect(() => {
    botsByIdRef.current = botsById
  }, [botsById])

  const membersById = React.useMemo(() => {
    const map = new Map<string, RelayRoomMember>()
    for (const member of room?.members ?? []) map.set(member.userId, member)
    return map
  }, [room?.members])

  const highlightHandles = React.useMemo(() => {
    const set = new Set<string>()
    for (const bot of room?.bots ?? []) set.add(bot.handle.toLowerCase())
    if (me?.handle) set.add(me.handle.toLowerCase())
    return set
  }, [room, me])

  const messageMeta = React.useMemo(() => computeMessageMeta(messages), [messages])

  const sortedMembers = React.useMemo(() => {
    const members = room?.members ?? []
    return [...members].sort((a, b) => {
      const aOnline =
        onlineUsers.has(a.userId) || (me?.id === a.userId && connectionState === "live")
      const bOnline =
        onlineUsers.has(b.userId) || (me?.id === b.userId && connectionState === "live")
      if (aOnline !== bOnline) return aOnline ? -1 : 1
      if (me?.id === a.userId) return -1
      if (me?.id === b.userId) return 1
      return a.displayName.localeCompare(b.displayName)
    })
  }, [room?.members, onlineUsers, me?.id, connectionState])

  const roomBots = React.useMemo(() => room?.bots ?? [], [room?.bots])

  const botAvatarById = React.useMemo(() => {
    const map = new Map<string, string | null>()
    for (const bot of roomBots) {
      map.set(bot.id, resolveBotAvatarUrl(bot, me, nav.agents))
    }
    return map
  }, [roomBots, me, nav.agents])

  /* ── Mention candidates & active `@` popup ── */
  const activeMention = React.useMemo(
    () => findActiveMention(text, cursor),
    [text, cursor]
  )

  const mentionCandidates = React.useMemo<MentionCandidate[]>(() => {
    const bots: MentionCandidate[] = roomBots.map((bot) => {
      const owner = membersById.get(bot.ownerUserId)
      const subtitle =
        me && bot.ownerUserId === me.id
          ? "your bot"
          : owner
            ? `${owner.displayName}'s bot`
            : "bot"
      return {
        kind: "bot",
        id: bot.id,
        handle: bot.handle,
        displayName: bot.displayName,
        glyph: bot.glyph,
        avatarUrl: botAvatarById.get(bot.id) ?? null,
        subtitle,
      }
    })
    const humans: MentionCandidate[] = (room?.members ?? [])
      .filter((m) => !me || m.userId !== me.id)
      .map((member) => ({
        kind: "human",
        id: member.userId,
        handle: member.handle,
        displayName: member.displayName,
        avatarUrl: resolveRelayAvatarUrl(member.avatarUrl),
        subtitle: onlineUsers.has(member.userId) ? "online" : "member",
      }))
    return [...bots, ...humans]
  }, [roomBots, botAvatarById, room?.members, membersById, me, onlineUsers])

  const filteredMentions = React.useMemo(() => {
    if (!activeMention) return []
    const q = activeMention.query.toLowerCase()
    if (!q) return mentionCandidates
    return mentionCandidates.filter(
      (c) => c.handle.toLowerCase().includes(q) || c.displayName.toLowerCase().includes(q)
    )
  }, [activeMention, mentionCandidates])

  const mentionMenuOpen =
    Boolean(activeMention) &&
    activeMention?.start !== mentionDismissedAt &&
    filteredMentions.length > 0

  const clampedMentionIndex =
    filteredMentions.length > 0 ? mentionIndex % filteredMentions.length : 0

  /* ── Bridge status derivation ── */
  const isRoomInBridgeConfig = Boolean(
    bridgeStatus?.roomIds.includes(roomId) || bridgeStatus?.status.rooms.includes(roomId)
  )
  const isRoomBridgedLive = Boolean(
    bridgeStatus?.enabled &&
    bridgeStatus?.status.running &&
    bridgeStatus?.status.connected &&
    bridgeStatus?.status.rooms.includes(roomId)
  )
  const localBridgedBotsCount = React.useMemo(
    () => (bridgeStatus?.status.bots ?? []).filter((b) => b.roomId === roomId).length,
    [bridgeStatus?.status.bots, roomId]
  )

  /* ── Actions ── */
  const handleInsertMention = React.useCallback(
    (handle: string, replaceRange?: { start: number; end: number } | null) => {
      const el = textareaRef.current
      const currentCursor = el?.selectionStart ?? text.length
      const { nextText, nextCursor } = insertMentionText(
        text,
        currentCursor,
        handle,
        replaceRange
      )
      setText(nextText)
      setCursor(nextCursor)
      setMentionIndex(0)
      setMentionDismissedAt(null)
      requestAnimationFrame(() => {
        const input = textareaRef.current
        if (!input) return
        input.focus()
        input.setSelectionRange(nextCursor, nextCursor)
      })
    },
    [text]
  )

  const handleCreateInvite = React.useCallback(async () => {
    if (creatingInvite) return
    setCreatingInvite(true)
    setInviteError(null)
    setCopiedInvite(false)
    try {
      const res = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create-invite", roomId }),
      })
      const body = (await res.json().catch(() => null)) as {
        invite?: RelayInvite
        joinUrl?: string
        error?: string
      } | null
      if (!res.ok || !body?.invite || !body.joinUrl) {
        throw new Error(body?.error ?? "Couldn't create an invite link.")
      }
      setInviteState({ invite: body.invite, joinUrl: body.joinUrl })
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Couldn't create an invite link."
      setInviteError(msg)
      toast.add({ type: "error", title: "Invite failed", description: msg })
    } finally {
      setCreatingInvite(false)
    }
  }, [creatingInvite, roomId])

  const handleInviteOpenChange = React.useCallback(
    (open: boolean) => {
      setInviteOpen(open)
      if (open && !inviteState && !creatingInvite) {
        void handleCreateInvite()
      }
    },
    [inviteState, creatingInvite, handleCreateInvite]
  )

  const handleCopyInvite = React.useCallback(async () => {
    const joinUrl = inviteState?.joinUrl
    if (!joinUrl) return
    const ok = await copyToClipboard(joinUrl)
    if (ok) {
      setCopiedInvite(true)
      toast.add({ type: "success", title: "Invite link copied" })
      setTimeout(() => setCopiedInvite(false), 1800)
    } else {
      toast.add({ type: "error", title: "Couldn't copy invite link" })
    }
  }, [inviteState])

  const handleSyncBridge = React.useCallback(async () => {
    if (syncingBridge) return
    setSyncingBridge(true)
    try {
      const existingRooms = bridgeStatus?.roomIds ?? []
      const nextRoomIds = [...new Set([...existingRooms, roomId])]
      const res = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync",
          enabled: true,
          roomIds: nextRoomIds,
        }),
      })
      const body = (await res.json().catch(() => null)) as
        (ChatRelayStatusPayload & { error?: string }) | null
      if (!res.ok || !body) {
        throw new Error(body?.error ?? "Couldn't sync local bot bridge.")
      }
      setBridgeStatus(body)
      await catchUpMessages({ includeRoom: true })
      toast.add({
        type: "success",
        title: "Local bots bridged",
        description: "Your local bots are synced to this room.",
      })
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Couldn't sync local bot bridge."
      toast.add({ type: "error", title: "Bridge sync failed", description: msg })
      void fetchBridgeStatus()
    } finally {
      setSyncingBridge(false)
    }
  }, [syncingBridge, bridgeStatus, roomId, catchUpMessages, fetchBridgeStatus])

  const handleSend = React.useCallback(async () => {
    const trimmed = text.trim()
    if (!trimmed || sending) return
    const draft = text
    setSending(true)
    setText("")
    setCursor(0)
    setMentionDismissedAt(null)

    try {
      const res = await fetch(
        `/api/chat-relay/rooms/${encodeURIComponent(roomId)}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: trimmed }),
        }
      )
      const body = (await res.json().catch(() => null)) as {
        message?: RelayMessage
        error?: string
      } | null
      if (!res.ok || !body?.message) {
        throw new Error(body?.error ?? "Couldn't send message.")
      }

      const sent = body.message
      seenMessageIdsRef.current.add(sent.id)
      if (sent.seq > lastSeqRef.current) {
        lastSeqRef.current = sent.seq
      }
      setMessages((prev) => mergeMessages(prev, [sent]))
      requestAnimationFrame(() => scrollToBottom("smooth"))
    } catch (error) {
      setText(draft)
      toast.add({
        type: "error",
        title: "Couldn't send message",
        description:
          error instanceof Error ? error.message : "Failed to deliver message.",
      })
    } finally {
      setSending(false)
      requestAnimationFrame(() => textareaRef.current?.focus())
    }
  }, [text, sending, roomId, scrollToBottom])

  /* ── Loading & Error States ── */
  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ground)]">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--line)]/70 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="size-7 shrink-0 overflow-hidden rounded-[var(--radius-sm)] bg-[var(--fill)]">
              <RoomChatIcon roomId={roomId} />
            </span>
            <span className="truncate text-[14px] font-medium text-[var(--ink)]">
              {roomId}
            </span>
          </div>
          <ConnectionPill state="reconnecting" />
        </header>
        <div className="grid flex-1 place-items-center">
          <div className="flex flex-col items-center gap-2.5 text-[var(--ink-muted)]">
            <Spinner className="size-5" />
            <span className="text-[12.5px]">Connecting to room…</span>
          </div>
        </div>
      </div>
    )
  }

  if (loadError || !room) {
    const isUnconfigured = loadError?.kind === "unconfigured"
    const isNotFound = loadError?.kind === "not_found"
    const title = isUnconfigured
      ? "Shared Rooms aren't configured"
      : isNotFound
        ? "Room not found"
        : "Couldn't reach this room"
    const description =
      loadError?.message ?? "Check your Chat Relay connection in Settings and try again."

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ground)]">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--line)]/70 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="size-7 shrink-0 overflow-hidden rounded-[var(--radius-sm)] bg-[var(--fill)]">
              <RoomChatIcon roomId={roomId} />
            </span>
            <span className="truncate text-[14px] font-medium text-[var(--ink)]">
              {roomId}
            </span>
          </div>
          <ConnectionPill state="offline" />
        </header>

        <div className="grid flex-1 place-items-center px-6">
          <div className="flex w-full max-w-md flex-col items-center rounded-2xl border border-[var(--line)] bg-[var(--surface)]/80 p-7 text-center">
            <span className="mb-3 grid size-11 place-items-center rounded-2xl bg-[var(--fill)] text-[var(--ink-muted)]">
              {isNotFound ? (
                <AlertCircleIcon className="size-5" />
              ) : (
                <WifiOffIcon className="size-5" />
              )}
            </span>
            <h1 className="text-[15px] font-medium text-[var(--ink)]">{title}</h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--ink-muted)]">
              {description}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="gh-btn"
              >
                <RefreshCwIcon className="size-3.5" />
                Retry
              </button>
              <Link href="/settings" className="gh-btn gh-btn-primary">
                <SettingsIcon className="size-3.5" />
                Open Settings
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  /* ── Ready Room View ── */
  const peopleCount = room.members.length
  const botCount = room.bots.length
  const activeTypers = [...typingMap.values()]
  const canSend = text.trim().length > 0 && !sending

  const bridgeTitle = bridgeStatus?.status.lastError
    ? `Bridge error: ${bridgeStatus.status.lastError} · Click to retry`
    : isRoomBridgedLive
      ? `${localBridgedBotsCount} local ${localBridgedBotsCount === 1 ? "bot" : "bots"} bridged · Click to re-sync`
      : isRoomInBridgeConfig
        ? "Bridge disconnected · Click to reconnect local bots"
        : "Local bots aren't bridged to this room · Click to connect"

  return (
    <div
      data-testid="room-view"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ground)]"
    >
      {/* ── Header bar ── */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--line)]/70 px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <Popover open={iconPickerOpen} onOpenChange={setIconPickerOpen}>
            <PopoverTrigger
              aria-label="Choose room icon"
              title="Choose room icon"
              className="size-7 shrink-0 cursor-pointer overflow-hidden rounded-[var(--radius-sm)] bg-[var(--fill)] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
            >
              <RoomChatIcon roomId={roomId} />
            </PopoverTrigger>
            <PopoverContent
              align="start"
              sideOffset={8}
              className="w-auto gap-2 border border-[var(--track)] bg-[var(--sidebar)] p-3 shadow-[var(--shadow-pop)] ring-0"
            >
              <span className="text-[11px] font-medium tracking-wide text-[var(--ink-muted)] uppercase">
                Chat icon
              </span>
              <RoomIconPicker
                value={roomIconSrc}
                onChange={(src) => {
                  setRoomIconSrc(src)
                  setIconPickerOpen(false)
                }}
              />
            </PopoverContent>
          </Popover>
          <h1 className="truncate text-[14px] font-medium text-[var(--ink)]">
            {room.name}
          </h1>
          <ConnectionPill state={connectionState} />
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Members & Bots Popover */}
          <Popover open={membersOpen} onOpenChange={setMembersOpen}>
            <PopoverTrigger
              data-testid="room-members-trigger"
              className="gh-btn"
              aria-label="Room members and bots"
            >
              <UsersIcon className="size-3.5 text-[var(--ink-muted)]" />
              <span>
                {peopleCount} {peopleCount === 1 ? "person" : "people"} · {botCount}{" "}
                {botCount === 1 ? "bot" : "bots"}
              </span>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={8}
              className="w-80 gap-0 overflow-hidden border border-[var(--track)] bg-[var(--sidebar)] p-0 shadow-[var(--shadow-pop)] ring-0"
            >
              <div className="max-h-96 overflow-y-auto">
                <div className="px-3 pt-3 pb-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium tracking-wide text-[var(--ink-muted)] uppercase">
                      People ({peopleCount})
                    </span>
                    <span className="text-[11px] text-[var(--ink-faint)]">
                      {onlineUsers.size} online
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-col gap-0.5">
                    {sortedMembers.map((member) => {
                      const isSelf = me?.id === member.userId
                      const isOnline =
                        onlineUsers.has(member.userId) ||
                        (isSelf && connectionState === "live")
                      return (
                        <div
                          key={member.userId}
                          className="flex items-center gap-2.5 rounded-[var(--radius-sm)] px-2 py-1.5"
                        >
                          <div className="relative shrink-0">
                            <BotProfileAvatar
                              name={member.displayName}
                              avatarUrl={resolveRelayAvatarUrl(member.avatarUrl)}
                              className="size-7 rounded-full text-[11px]"
                            />
                            <span
                              aria-label={isOnline ? "Online" : "Offline"}
                              className={cn(
                                "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-[var(--sidebar)]",
                                isOnline ? "bg-[var(--up)]" : "bg-[var(--fill-active)]"
                              )}
                            />
                          </div>
                          <div className="flex min-w-0 flex-1 flex-col">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[13px] font-medium text-[var(--ink)]">
                                {member.displayName}
                              </span>
                              {isSelf && (
                                <span className="rounded-full bg-[var(--fill)] px-1.5 py-px text-[10px] text-[var(--ink-muted)]">
                                  you
                                </span>
                              )}
                            </div>
                            <span className="truncate font-mono text-[11px] text-[var(--ink-muted)]">
                              @{member.handle}
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                <div className="border-t border-[var(--line)] px-3 pt-2.5 pb-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium tracking-wide text-[var(--ink-muted)] uppercase">
                      Bots ({botCount})
                    </span>
                    {botCount > 0 && (
                      <span className="text-[11px] text-[var(--ink-faint)]">
                        Click to @mention
                      </span>
                    )}
                  </div>
                  {botCount === 0 ? (
                    <p className="mt-2 rounded-lg bg-[var(--surface)] px-2.5 py-2 text-[12px] text-[var(--ink-muted)]">
                      No bots registered in this room yet. Click Bridge to sync your local
                      bots.
                    </p>
                  ) : (
                    <div className="mt-1.5 flex flex-col gap-0.5">
                      {roomBots.map((bot) => {
                        const owner = membersById.get(bot.ownerUserId)
                        const ownerText =
                          me && bot.ownerUserId === me.id
                            ? "yours"
                            : owner
                              ? `by @${owner.handle}`
                              : null
                        return (
                          <button
                            key={bot.id}
                            type="button"
                            onClick={() => {
                              setMembersOpen(false)
                              handleInsertMention(bot.handle)
                            }}
                            className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface)]"
                          >
                            <BotCircleAvatar
                              name={bot.displayName}
                              seed={bot.glyph || bot.id}
                              avatarUrl={botAvatarById.get(bot.id) ?? null}
                              className="size-7 shrink-0 text-[11px]"
                            />
                            <div className="flex min-w-0 flex-1 flex-col">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-[13px] font-medium text-[var(--ink)]">
                                  {bot.displayName}
                                </span>
                                <Badge
                                  variant="secondary"
                                  className="h-4 border border-[var(--track)] bg-[var(--fill)] px-1.5 text-[10px] text-[var(--ink-muted)]"
                                >
                                  Bot
                                </Badge>
                              </div>
                              <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                                <span className="truncate font-mono">@{bot.handle}</span>
                                {ownerText && (
                                  <span className="shrink-0 text-[var(--ink-faint)]">
                                    · {ownerText}
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </PopoverContent>
          </Popover>

          {/* Invite Popover */}
          <Popover open={inviteOpen} onOpenChange={handleInviteOpenChange}>
            <PopoverTrigger
              data-testid="room-invite-trigger"
              className="gh-btn"
              aria-label="Invite to room"
            >
              <UserPlusIcon className="size-3.5 text-[var(--ink-muted)]" />
              <span>Invite</span>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={8}
              className="w-88 gap-3 border border-[var(--track)] bg-[var(--sidebar)] p-3.5 shadow-[var(--shadow-pop)] ring-0"
            >
              <div className="flex flex-col gap-0.5">
                <span className="text-[13px] font-medium text-[var(--ink)]">
                  Invite to #{room.name}
                </span>
                <span className="text-[12px] text-[var(--ink-muted)]">
                  Share this link so friends can join with their bots.
                </span>
              </div>

              {creatingInvite ? (
                <div className="flex items-center gap-2 rounded-[var(--radius-md)] bg-[var(--surface)] px-3 py-2.5 text-[12.5px] text-[var(--ink-muted)]">
                  <Spinner className="size-3.5" />
                  <span>Generating invite link…</span>
                </div>
              ) : inviteError ? (
                <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/10 p-2.5 text-[12px] text-[var(--ink)]">
                  <span>{inviteError}</span>
                  <button
                    type="button"
                    onClick={() => void handleCreateInvite()}
                    className="gh-btn self-start"
                  >
                    <RefreshCwIcon className="size-3" />
                    Try again
                  </button>
                </div>
              ) : inviteState ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--track)] bg-[var(--surface)] p-1.5 pl-2.5">
                    <Link2Icon className="size-3.5 shrink-0 text-[var(--ink-muted)]" />
                    <input
                      type="text"
                      readOnly
                      value={inviteState.joinUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      aria-label="Invite link"
                      className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-[var(--ink)] outline-none"
                    />
                    <button
                      type="button"
                      data-testid="room-invite-copy"
                      onClick={() => void handleCopyInvite()}
                      className="gh-btn gh-btn-primary h-7 px-2.5 text-[11.5px]"
                    >
                      {copiedInvite ? (
                        <>
                          <CheckIcon className="size-3" />
                          Copied
                        </>
                      ) : (
                        <>
                          <CopyIcon className="size-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11.5px] text-[var(--ink-faint)]">
                    <span>
                      Code:{" "}
                      <span className="font-mono text-[var(--ink-2)]">
                        {inviteState.invite.code}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCreateInvite()}
                      className="text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]"
                    >
                      New link
                    </button>
                  </div>
                </div>
              ) : null}
            </PopoverContent>
          </Popover>

          {/* Bridge Status Button */}
          <button
            type="button"
            data-testid="room-bridge-button"
            disabled={syncingBridge}
            title={bridgeTitle}
            onClick={() => void handleSyncBridge()}
            className="gh-btn"
          >
            {syncingBridge ? (
              <>
                <Spinner className="size-3" />
                <span>Syncing…</span>
              </>
            ) : isRoomBridgedLive ? (
              <>
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-[var(--up)]"
                />
                <span>
                  Bridged{localBridgedBotsCount > 0 ? ` · ${localBridgedBotsCount}` : ""}
                </span>
              </>
            ) : isRoomInBridgeConfig ? (
              <>
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-[var(--warn)]"
                />
                <span>Reconnect bridge</span>
              </>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-[var(--ink-faint)]"
                />
                <span>Bridge bots</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* ── Transcript area ── */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          role="log"
          aria-live="polite"
          className="h-full overflow-y-auto"
        >
          <div className="mx-auto flex min-h-full w-full max-w-[920px] flex-col px-6 py-6">
            {messages.length === 0 ? (
              <div className="my-auto flex flex-col items-center py-8">
                <div className="flex w-full max-w-md flex-col items-center rounded-2xl border border-[var(--line)] bg-[var(--surface)]/75 p-7 text-center">
                  <span className="mb-3 size-11 overflow-hidden rounded-2xl bg-[var(--fill)]">
                    <RoomChatIcon roomId={roomId} />
                  </span>
                  <h2 className="text-[15px] font-medium text-[var(--ink)]">
                    Welcome to #{room.name}
                  </h2>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--ink-muted)]">
                    This is a live shared room for people and bots. Invite a friend or tag
                    a bot to start collaborating.
                  </p>

                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleInviteOpenChange(true)}
                      className="gh-btn gh-btn-primary"
                    >
                      <UserPlusIcon className="size-3.5" />
                      Invite Friend
                    </button>
                    {!isRoomBridgedLive && (
                      <button
                        type="button"
                        disabled={syncingBridge}
                        onClick={() => void handleSyncBridge()}
                        className="gh-btn"
                      >
                        <BotIcon className="size-3.5" />
                        {syncingBridge ? "Syncing…" : "Bridge Local Bots"}
                      </button>
                    )}
                  </div>

                  <div className="mt-5 flex w-full flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--fill)]/60 px-3.5 py-2.5 text-left">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-2)]">
                      <SparklesIcon className="size-3.5 text-[var(--ink-muted)]" />
                      <span>Tip: @mention a bot to bring it into the conversation</span>
                    </div>
                    {roomBots.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {roomBots.map((bot) => (
                          <button
                            key={bot.id}
                            type="button"
                            onClick={() => handleInsertMention(bot.handle)}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-2.5 py-1 font-mono text-[11.5px] text-[var(--ink-2)] ring-1 ring-[var(--track)] transition-colors hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                          >
                            <BotCircleAvatar
                              name={bot.displayName}
                              seed={bot.glyph || bot.id}
                              avatarUrl={botAvatarById.get(bot.id) ?? null}
                              className="size-3.5 shrink-0 text-[9px]"
                            />
                            @{bot.handle}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[12px] text-[var(--ink-muted)]">
                        Type <span className="font-mono text-[var(--ink-2)]">@</span> once
                        bots are bridged into this room.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((message, index) => {
                const msgBot =
                  message.senderType === "bot"
                    ? botsById.get(message.senderId)
                    : undefined
                return (
                  <RoomMessageRow
                    key={message.id}
                    message={message}
                    me={me}
                    bot={msgBot}
                    botAvatarUrl={msgBot ? (botAvatarById.get(msgBot.id) ?? null) : null}
                    member={
                      message.senderType === "human"
                        ? membersById.get(message.senderId)
                        : undefined
                    }
                    groupPosition={messageMeta[index].groupPosition}
                    divider={messageMeta[index].divider}
                    highlightHandles={highlightHandles}
                    onMentionClick={(handle) => handleInsertMention(handle)}
                  />
                )
              })
            )}
          </div>
        </div>

        {/* Scroll-to-latest pill */}
        {!isNearBottom && messages.length > 0 && (
          <button
            type="button"
            aria-label="Scroll to latest messages"
            onClick={() => scrollToBottom("smooth")}
            className="absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--track)] bg-[var(--sidebar)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink-2)] shadow-[var(--shadow-pop)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--ink)]"
          >
            <ArrowDownIcon className="size-3.5" />
            <span>
              {unseenCount > 0
                ? `${unseenCount} new ${unseenCount === 1 ? "message" : "messages"}`
                : "Latest"}
            </span>
          </button>
        )}
      </div>

      {/* ── Active typing indicators ── */}
      {activeTypers.length > 0 && (
        <div
          data-testid="room-typing-indicator"
          className="mx-auto flex w-full max-w-[920px] items-center gap-2 px-8 pb-1.5 text-[12px] text-[var(--ink-muted)]"
        >
          <span aria-hidden="true" className="inline-flex items-center gap-0.5">
            <span className="size-1 animate-pulse rounded-full bg-[var(--ink-muted)]" />
            <span className="size-1 animate-pulse rounded-full bg-[var(--ink-muted)] [animation-delay:150ms]" />
            <span className="size-1 animate-pulse rounded-full bg-[var(--ink-muted)] [animation-delay:300ms]" />
          </span>
          <span className="truncate">{formatTypingLine(activeTypers)}</span>
        </div>
      )}

      {/* ── Composer ── */}
      <div
        data-testid="room-composer"
        className="mx-auto flex w-full max-w-[920px] flex-col items-center gap-2 px-6 pb-4"
      >
        <div className="relative w-full">
          {/* Quick @ mention popup */}
          {mentionMenuOpen && activeMention && (
            <div
              role="listbox"
              aria-label="Mention suggestions"
              data-testid="room-mention-popup"
              className="absolute bottom-full left-0 z-30 mb-2 w-full max-w-sm overflow-hidden rounded-2xl border border-[var(--track)] bg-[var(--sidebar)] p-1.5 shadow-[var(--shadow-pop)]"
            >
              <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-[var(--ink-faint)]">
                Mention in #{room.name}
              </div>
              <div className="max-h-56 overflow-y-auto">
                {filteredMentions.map((candidate, idx) => {
                  const selected = idx === clampedMentionIndex
                  return (
                    <button
                      key={`${candidate.kind}:${candidate.id}`}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setMentionIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        handleInsertMention(candidate.handle, {
                          start: activeMention.start,
                          end: activeMention.end,
                        })
                      }}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors",
                        selected
                          ? "bg-[var(--fill)] text-[var(--ink)]"
                          : "text-[var(--ink-2)] hover:bg-[var(--surface)]"
                      )}
                    >
                      {candidate.kind === "bot" ? (
                        <BotCircleAvatar
                          name={candidate.displayName}
                          seed={candidate.glyph || candidate.id}
                          avatarUrl={candidate.avatarUrl}
                          className="size-6 shrink-0 text-[10px]"
                        />
                      ) : (
                        <BotProfileAvatar
                          name={candidate.displayName}
                          avatarUrl={candidate.avatarUrl}
                          className="size-6 shrink-0 rounded-full text-[10px]"
                        />
                      )}
                      <div className="flex min-w-0 flex-1 flex-col">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium text-[var(--ink)]">
                            {candidate.displayName}
                          </span>
                          {candidate.kind === "bot" && (
                            <span className="rounded-full bg-[var(--fill-strong)] px-1.5 py-px text-[10px] text-[var(--ink-muted)]">
                              Bot
                            </span>
                          )}
                        </div>
                        <span className="truncate font-mono text-[11px] text-[var(--ink-muted)]">
                          @{candidate.handle}
                          {candidate.subtitle ? ` · ${candidate.subtitle}` : ""}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <form
            onSubmit={(event) => {
              event.preventDefault()
              void handleSend()
            }}
            className="relative flex w-full flex-col gap-1.5 rounded-[24px] bg-[var(--surface)] py-2 pr-2 pl-4 transition-shadow focus-within:shadow-[0_0_0_1px_var(--ring)]"
          >
            <textarea
              ref={textareaRef}
              data-testid="room-composer-input"
              value={text}
              rows={1}
              disabled={sending}
              placeholder={
                roomBots.length > 0
                  ? `Message #${room.name} or tag @${roomBots[0].handle}…`
                  : `Message #${room.name}…`
              }
              aria-label={`Message ${room.name}`}
              onChange={(event) => {
                setText(event.target.value)
                setCursor(event.target.selectionStart ?? event.target.value.length)
                setMentionIndex(0)
                setMentionDismissedAt(null)
              }}
              onClick={(event) => {
                setCursor(event.currentTarget.selectionStart ?? text.length)
              }}
              onKeyUp={(event) => {
                if (
                  event.key === "ArrowLeft" ||
                  event.key === "ArrowRight" ||
                  event.key === "Home" ||
                  event.key === "End"
                ) {
                  setCursor(event.currentTarget.selectionStart ?? text.length)
                }
              }}
              onKeyDown={(event) => {
                if (mentionMenuOpen && activeMention) {
                  if (event.key === "ArrowDown") {
                    event.preventDefault()
                    setMentionIndex((i) => (i + 1) % filteredMentions.length)
                    return
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault()
                    setMentionIndex(
                      (i) => (i - 1 + filteredMentions.length) % filteredMentions.length
                    )
                    return
                  }
                  if (
                    (event.key === "Enter" || event.key === "Tab") &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault()
                    const chosen = filteredMentions[clampedMentionIndex]
                    if (chosen) {
                      handleInsertMention(chosen.handle, {
                        start: activeMention.start,
                        end: activeMention.end,
                      })
                    }
                    return
                  }
                  if (event.key === "Escape") {
                    event.preventDefault()
                    setMentionDismissedAt(activeMention.start)
                    return
                  }
                }

                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  void handleSend()
                }
              }}
              className="block [field-sizing:content] max-h-48 min-h-10 w-full min-w-0 resize-none bg-transparent py-2 pr-2 text-[length:var(--message-text)] leading-[var(--message-leading)] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] disabled:opacity-40"
            />

            <div className="flex w-full items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
                {roomBots.length > 0 ? (
                  roomBots.map((bot) => (
                    <button
                      key={bot.id}
                      type="button"
                      data-testid={`room-bot-chip-${bot.handle}`}
                      onClick={() => handleInsertMention(bot.handle)}
                      title={`Tag @${bot.handle} (${bot.displayName})`}
                      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 text-[12px] text-[var(--ink-2)] transition-colors hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                    >
                      <BotCircleAvatar
                        name={bot.displayName}
                        seed={bot.glyph || bot.id}
                        avatarUrl={botAvatarById.get(bot.id) ?? null}
                        className="size-3.5 shrink-0 text-[9px]"
                      />
                      <span className="font-mono text-[11.5px]">@{bot.handle}</span>
                    </button>
                  ))
                ) : (
                  <span className="truncate pl-0.5 text-[12px] text-[var(--ink-faint)]">
                    No bots in room yet
                  </span>
                )}
              </div>

              <SlingshotSend onSend={() => void handleSend()} disabled={!canSend} />
            </div>
          </form>
        </div>

        <span className="text-[12px] text-[var(--ink-faint)]">
          Return to send · Shift + Return for a new line · Type @ to mention a bot
        </span>
      </div>
    </div>
  )
}

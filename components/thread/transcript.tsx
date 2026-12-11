"use client"

import * as React from "react"
import type { ChatStatus } from "ai"
import {
  AlarmClockIcon,
  ArrowDownIcon,
  BrainIcon,
  ShieldCheckIcon,
  Undo2Icon,
  ChevronRightIcon,
  CornerDownRightIcon,
  SendIcon,
} from "lucide-react"
import { StickToBottom, useStickToBottomContext } from "use-stick-to-bottom"

import { BotThinkingSticker } from "@/components/ghost/bot-thinking-sticker"
import { ImageCard } from "@/components/ghost/image-card"
import { PriceCard } from "@/components/ghost/price-card"
import { TodoList, type TodoStep } from "@/components/ghost/todo-list"
import { Glyph } from "@/components/glyph"
import { Markdown } from "@/components/thread/markdown"
import { ToolCall, toolName, type ToolPart } from "@/components/thread/tool-call"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import type { XirynMessage } from "@/lib/agent/tools"
import {
  normalizeMarketSymbol,
  normalizeMarketWindow,
  type MarketSnapshot,
  type MarketWindow,
} from "@/lib/market"
import { estimateCost, formatUsd, isFree } from "@/lib/providers/pricing"
import { cn } from "@/lib/utils"

export type AgentLite = {
  id: string
  name: string
  role: string
  glyph: string
  model: string | null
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
    <div className="flex items-center justify-end gap-1.5 text-[12px] text-[#9A9AA0] tabular-nums">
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

// What a reply cost: priced when it ran, or estimated from today's prices
// for replies saved before costs were recorded
function ReplyCost({ meta }: { meta: NonNullable<XirynMessage["metadata"]> }) {
  if (!meta.model) return null
  if (isFree(meta.model)) {
    return <span className="text-ok">free · local</span>
  }
  if (typeof meta.cost === "number") {
    return (
      <span title="What this reply cost, at the provider's price">
        {formatUsd(meta.cost)}
      </span>
    )
  }
  if (meta.cost === null || !meta.usage) return null
  const estimate = estimateCost(meta.model, meta.usage)
  if (estimate === null) return null
  return <span title="Estimated at today's prices">≈ {formatUsd(estimate)}</span>
}

function formatTokens(n: number) {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n)
}

function Reasoning({ text, streaming }: { text: string; streaming: boolean }) {
  if (!text.trim() && !streaming) return null
  return (
    <Collapsible className="group/reasoning">
      <CollapsibleTrigger className="flex items-center gap-1.5 font-mono text-[11.5px] text-muted-foreground hover:text-foreground">
        <BrainIcon className="size-3.5" />
        <span className={cn(streaming && "shimmer-text")}>
          {streaming ? "thinking" : "thought"}
        </span>
        <ChevronRightIcon className="size-3 transition-transform group-data-open/reasoning:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-1.5 border-l-2 pl-3 text-[12.5px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
        {text}
      </CollapsibleContent>
    </Collapsible>
  )
}

export type TranscriptTextSegment =
  | { kind: "markdown"; text: string }
  | {
      kind: "price-card"
      symbol: string
      window?: MarketWindow
      initialData?: MarketSnapshot | null
    }

const PRICE_CARD_MARKER_RE =
  /```price-?card\s*\n([\s\S]*?)```|\[price-?card:([a-zA-Z0-9$/-]+)(?::(1H|4H|1D))?\]/gi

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

// Splits assistant markdown into prose and inline <PriceCard /> markers.
// Supports fenced ```price-card JSON blocks, [price-card:BTC] tags, and
// assistant replies quoting a live crypto price.
export function splitTextWithPriceCards(text: string): TranscriptTextSegment[] {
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

function Parts({
  parts,
  streaming,
  awaiting = false,
}: {
  parts: Part[]
  streaming: boolean
  awaiting?: boolean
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

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {blocks.map((block, i) => {
        const isLast = i === blocks.length - 1
        if (block.kind === "tools") {
          const interactive = block.parts.filter((part) =>
            INTERACTIVE_TOOLS.has(toolName(part))
          )
          const plain = block.parts.filter(
            (part) => !INTERACTIVE_TOOLS.has(toolName(part))
          )
          return (
            <div key={`tools-${i}`} className="flex flex-col gap-2">
              {plain.length > 0 && (
                <TodoList steps={todoStepsFromTools(plain, streaming && isLast)} />
              )}
              {plain.length > 0 && (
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
              )}
              {interactive.map((part) => (
                <ToolCall
                  key={part.toolCallId}
                  part={part}
                  live={streaming}
                  awaiting={awaiting}
                />
              ))}
            </div>
          )
        }
        const { part, index } = block
        if (part.type === "text") {
          if (!part.text) return null
          const textSegments = splitTextWithPriceCards(part.text)
          if (textSegments.length === 0) return null
          return (
            <React.Fragment key={index}>
              {textSegments.map((seg, segIdx) =>
                seg.kind === "markdown" ? (
                  <Markdown
                    key={`${index}-md-${segIdx}`}
                    streaming={streaming && isLast && segIdx === textSegments.length - 1}
                  >
                    {seg.text}
                  </Markdown>
                ) : (
                  <PriceCard
                    key={`${index}-price-${segIdx}-${seg.symbol}`}
                    symbol={seg.symbol}
                    initialWindow={seg.window}
                    initialData={seg.initialData}
                  />
                )
              )}
            </React.Fragment>
          )
        }
        if (part.type === "file" && part.mediaType.startsWith("image/")) {
          return (
            <ImageCard
              key={index}
              src={part.url}
              alt={part.filename ?? "Generated picture"}
            />
          )
        }
        if (part.type === "reasoning") {
          return (
            <Reasoning
              key={index}
              text={part.text}
              streaming={streaming && isLast && part.state === "streaming"}
            />
          )
        }
        return null
      })}
    </div>
  )
}

function UserMessage({
  message,
  addressee,
}: {
  message: XirynMessage
  addressee?: AgentLite
}) {
  const text = message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")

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

  return (
    <div className="flex justify-end">
      <div className="flex max-w-[85%] flex-col items-end gap-1">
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
        <div className="rounded-[20px] bg-[#222226] px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-[var(--ink)]">
          {text}
        </div>
      </div>
    </div>
  )
}

function AgentMessage({
  message,
  members,
  streaming,
  awaiting = false,
  showAuthor = false,
}: {
  message: XirynMessage
  members: AgentLite[]
  streaming: boolean
  // Squads name who wrote each stretch; a single bot replies as plain text
  showAuthor?: boolean
  // The latest message, finished: its requests can still be answered
  awaiting?: boolean
}) {
  const parts = segments(message, members)
  const meta = message.metadata
  const working =
    streaming &&
    parts.every((segment) => segment.parts.every((p) => p.type === "step-start"))
  const activeAuthor = parts[parts.length - 1]?.author

  return (
    <div className="flex flex-col gap-4">
      {parts.map((segment, i) => (
        <div key={i} className="flex flex-col gap-2.5">
          {segment.via && (
            <div className="flex items-center gap-2 font-mono text-[11px] text-betelgeuse">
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
          <div className={cn("text-[15px] text-[var(--ink)]", showAuthor && "pl-[30px]")}>
            {working && i === 0 ? (
              <BotThinkingSticker
                botName={segment.author?.name}
                glyph={segment.author?.glyph}
                mode="thinking"
              />
            ) : (
              <Parts
                parts={segment.parts}
                streaming={streaming && i === parts.length - 1}
                awaiting={awaiting && i === parts.length - 1}
              />
            )}
          </div>
        </div>
      ))}
      {streaming && !working && (
        <div className={cn("flex", showAuthor && "pl-[30px]")}>
          <BotThinkingSticker
            botName={activeAuthor?.name}
            glyph={activeAuthor?.glyph}
            mode="typing"
          />
        </div>
      )}
      {!streaming && (meta?.usage || meta?.model) && (
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] text-faint",
            showAuthor && "pl-[30px]"
          )}
        >
          {meta.model && <span>{meta.model}</span>}
          {meta.usage && (
            <span>
              {formatTokens(meta.usage.input)} in · {formatTokens(meta.usage.output)} out
            </span>
          )}
          <ReplyCost meta={meta} />
          {typeof meta.durationMs === "number" && (
            <span>{(meta.durationMs / 1000).toFixed(1)}s</span>
          )}
        </div>
      )}
    </div>
  )
}

function ScrollToBottom() {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext()
  if (isAtBottom) return null
  return (
    <button
      type="button"
      onClick={() => scrollToBottom()}
      className="absolute bottom-4 left-1/2 grid size-8 -translate-x-1/2 place-items-center rounded-full border bg-popover text-muted-foreground shadow-md hover:text-foreground"
      aria-label="Scroll to latest"
    >
      <ArrowDownIcon className="size-4" />
    </button>
  )
}

export function Transcript({
  messages,
  members,
  status,
  isSquad,
  empty,
  footer,
}: {
  messages: XirynMessage[]
  members: AgentLite[]
  status: ChatStatus
  isSquad: boolean
  empty: React.ReactNode
  footer?: React.ReactNode
}) {
  const busy = status === "submitted" || status === "streaming"
  const last = messages[messages.length - 1]

  return (
    <StickToBottom className="relative min-h-0 flex-1" resize="smooth" initial="instant">
      <StickToBottom.Content className="mx-auto flex w-full max-w-[680px] flex-col gap-5 px-4 py-8">
        {messages.length === 0 && empty}
        {messages.map((message) => {
          const voiceMs = voiceCallDuration(message)
          const body =
            message.role === "user" ? (
              <UserMessage
                key={message.id}
                message={message}
                addressee={
                  isSquad
                    ? members.find((member) => member.id === message.metadata?.agentId)
                    : undefined
                }
              />
            ) : message.role === "assistant" ? (
              <AgentMessage
                key={message.id}
                message={message}
                members={members}
                streaming={busy && message === last}
                awaiting={!busy && message === last}
                showAuthor={isSquad}
              />
            ) : null
          return voiceMs === null ? (
            body
          ) : (
            <React.Fragment key={message.id}>
              {body}
              <VoiceChatMarker durationMs={voiceMs} />
            </React.Fragment>
          )
        })}
        {status === "submitted" && last?.role === "user" && (
          <div className="flex">
            <BotThinkingSticker
              botName={members[0]?.name}
              glyph={members[0]?.glyph}
              mode="thinking"
            />
          </div>
        )}
        {footer}
      </StickToBottom.Content>
      <ScrollToBottom />
    </StickToBottom>
  )
}

export { toolName }

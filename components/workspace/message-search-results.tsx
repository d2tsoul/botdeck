"use client"

import * as React from "react"
import Link from "next/link"

import { BotProfileAvatar } from "@/components/glyph"
import type { MessageSearchResult } from "@/queries/search"

// Must match SNIPPET_START / SNIPPET_END in queries/search.ts
export const SNIPPET_START = "\u0002"
export const SNIPPET_END = "\u0003"

export type SnippetPart = { text: string; match: boolean }

// Splits an FTS5 sentinel-marked snippet into plain and highlighted runs
// without constructing raw HTML.
export function splitSnippet(snippet: string): SnippetPart[] {
  if (!snippet) return []
  const parts: SnippetPart[] = []
  let index = 0
  while (index < snippet.length) {
    const start = snippet.indexOf(SNIPPET_START, index)
    if (start === -1) {
      parts.push({ text: snippet.slice(index), match: false })
      break
    }
    if (start > index) {
      parts.push({ text: snippet.slice(index, start), match: false })
    }
    const end = snippet.indexOf(SNIPPET_END, start + SNIPPET_START.length)
    if (end === -1) {
      parts.push({ text: snippet.slice(start + SNIPPET_START.length), match: true })
      break
    }
    const matchText = snippet.slice(start + SNIPPET_START.length, end)
    if (matchText) parts.push({ text: matchText, match: true })
    index = end + SNIPPET_END.length
  }
  return parts
}

export function messageResultHref(
  result: Pick<MessageSearchResult, "messageId" | "threadId" | "agentId" | "squadId">
): string {
  const message = encodeURIComponent(result.messageId)
  if (result.agentId) {
    return `/a/${encodeURIComponent(result.agentId)}?message=${message}`
  }
  if (result.squadId) {
    return `/s/${encodeURIComponent(result.squadId)}/${encodeURIComponent(result.threadId)}?message=${message}`
  }
  return "#"
}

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

export function formatSearchDate(timestampMs: number, now: Date = new Date()): string {
  const date = new Date(timestampMs)
  if (Number.isNaN(date.getTime())) return ""
  const sameYear = date.getFullYear() === now.getFullYear()
  const sameDay =
    sameYear && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
  if (sameDay) {
    const hours = date.getHours()
    const minutes = String(date.getMinutes()).padStart(2, "0")
    return `${hours % 12 || 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`
  }
  const monthDay = `${MONTHS[date.getMonth()]} ${date.getDate()}`
  return sameYear ? monthDay : `${monthDay}, ${date.getFullYear()}`
}

export function MessageSearchResults({
  results,
  loading,
  onSelect,
}: {
  results: MessageSearchResult[]
  loading: boolean
  onSelect: (result: MessageSearchResult) => void
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <h2 className="m-0 px-2 pb-1.5 text-[12px] font-normal text-muted-foreground">
        Messages
      </h2>
      {loading && results.length === 0 ? (
        <p className="px-2 text-[12px] text-muted-foreground">Searching…</p>
      ) : results.length === 0 ? (
        <p className="px-2 text-[12px] text-muted-foreground">No messages found</p>
      ) : (
        results.map((result) => (
          <Link
            key={result.messageId}
            href={messageResultHref(result)}
            data-testid="message-search-result"
            onClick={() => onSelect(result)}
            className="flex w-full items-start gap-2.5 rounded-lg p-2 text-left transition-colors duration-150 hover:bg-sidebar-accent motion-reduce:transition-none"
          >
            <BotProfileAvatar
              name={result.botName}
              glyph={result.glyph ?? undefined}
              avatarUrl={result.avatarUrl}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[13px] font-medium text-sidebar-foreground">
                  {result.botName}
                </span>
                <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                  {formatSearchDate(result.createdAt)}
                </span>
              </span>
              <span className="line-clamp-2 text-[12px] break-words text-muted-foreground">
                {splitSnippet(result.snippet).map((part, index) =>
                  part.match ? (
                    <mark
                      key={index}
                      className="rounded-[3px] bg-primary/20 px-0.5 text-foreground"
                    >
                      {part.text}
                    </mark>
                  ) : (
                    <React.Fragment key={index}>{part.text}</React.Fragment>
                  )
                )}
              </span>
            </span>
          </Link>
        ))
      )}
    </div>
  )
}

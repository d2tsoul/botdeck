"use client"

import * as React from "react"
import { ChevronDownIcon, MicIcon } from "lucide-react"

import { CreateMenu, type CreateActionId } from "@/components/ghost/create-menu"
import { SlingshotSend } from "@/components/ghost/slingshot-send"
import { Glyph } from "@/components/glyph"
import { useDictation } from "@/components/thread/dictation"
import type { AgentLite } from "@/components/thread/transcript"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"

export const COMPOSER_HINT = "Return to send · Shift + Return for a new line"
export const VOICE_CALL_EVENT = "ghost:start-voice-call"
export const GENERATE_PROMPT_PREFIX = "Generate a picture of "

export type VoiceCallDetail = { agentId: string | null; threadId: string | null }

// Wave 13's floating voice call bar listens for this on window
export function startVoiceCall(detail: VoiceCallDetail, target: EventTarget = window) {
  target.dispatchEvent(new CustomEvent<VoiceCallDetail>(VOICE_CALL_EVENT, { detail }))
}

const ROUND_BUTTON =
  "grid size-10 shrink-0 place-items-center rounded-full text-[var(--ink-muted)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--ink)] active:bg-[var(--fill-strong)] disabled:cursor-default disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"

function WaveIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none">
      {[
        [2, 6, 10],
        [5, 3.5, 12.5],
        [8, 1.5, 14.5],
        [11, 3.5, 12.5],
        [14, 6, 10],
      ].map(([x, y1, y2]) => (
        <path
          key={x}
          d={`M${x} ${y1}V${y2}`}
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
        />
      ))}
    </svg>
  )
}

export function Composer({
  placeholder,
  busy,
  disabled,
  onSend,
  onStop,
  members,
  addressee,
  onAddresseeChange,
  draftKey,
  agentId = null,
  threadId = null,
  onCreate,
}: {
  placeholder: string
  busy: boolean
  disabled?: boolean
  onSend: (text: string) => void
  onStop: () => void
  members?: AgentLite[]
  addressee?: AgentLite
  onAddresseeChange?: (agentId: string) => void
  // Kept for callers; the Ghost composer shows the hint line instead
  modelSpec?: string | null
  draftKey: string
  agentId?: string | null
  threadId?: string | null
  onCreate?: (action: CreateActionId) => void
}) {
  const [text, setText] = React.useState("")
  const ref = React.useRef<HTMLTextAreaElement>(null)

  // Unsent drafts survive navigation between threads
  React.useEffect(() => {
    try {
      // Restoring from browser storage is exactly what effects are for
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setText(sessionStorage.getItem(`xiryn:draft:${draftKey}`) ?? "")
    } catch {}
    ref.current?.focus()
  }, [draftKey])

  React.useEffect(() => {
    try {
      if (text) sessionStorage.setItem(`xiryn:draft:${draftKey}`, text)
      else sessionStorage.removeItem(`xiryn:draft:${draftKey}`)
    } catch {}
  }, [text, draftKey])

  // Voice typing: what was in the box before speaking, then the words
  // heard so far. Null once the text has been sent, so late results from
  // the recogniser don't bring it back.
  const spokenAfter = React.useRef<string | null>(null)
  const dictation = useDictation({
    onText: (final, interim) => {
      if (spokenAfter.current === null) return
      setText(spokenAfter.current + final + interim)
    },
    onProblem: (message) => toast.add({ type: "error", title: message }),
  })
  const listening = dictation.state === "listening" || dictation.state === "starting"
  const transcribing = dictation.state === "transcribing"
  const whisperDownload =
    dictation.whisperStatus?.state === "downloading" ? dictation.whisperStatus.progress : null

  const startDictation = () => {
    spokenAfter.current = text && !/\s$/.test(text) ? `${text} ` : text
    void dictation.start()
    ref.current?.focus()
  }

  const submit = () => {
    const value = text.trim()
    if (!value || busy || disabled) return
    if (listening) {
      spokenAfter.current = null
      dictation.cancel()
    }
    onSend(value)
    setText("")
  }

  const leadingControl =
    members && addressee && onAddresseeChange ? (
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Message to ${addressee.name}`}
          className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-border/70 bg-background/40 pr-2 pl-1 text-[12px] transition-colors hover:bg-accent"
        >
          <Glyph seed={addressee.glyph} className="size-6 rounded-full" />
          <span className="hidden max-w-24 truncate sm:inline">{addressee.name}</span>
          <ChevronDownIcon className="size-3 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {members.map((member) => (
            <DropdownMenuItem
              key={member.id}
              onClick={() => onAddresseeChange(member.id)}
            >
              <Glyph seed={member.glyph} className="size-5" />
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate">{member.name}</span>
                <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                  {member.role}
                </span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null

  const create = (action: CreateActionId) => {
    if (action === "generate") {
      setText((current) => current || GENERATE_PROMPT_PREFIX)
      ref.current?.focus()
    }
    onCreate?.(action)
  }

  return (
    <div className="mx-auto flex w-full max-w-[920px] flex-col items-center gap-2 px-6 pb-4">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        className="relative flex w-full items-end gap-2 rounded-[24px] bg-[#1A1A1D] py-2 pr-2 pl-4 transition-shadow focus-within:shadow-[0_0_0_1px_var(--ring)]"
      >
        {busy && (
          <div className="absolute inset-x-8 -top-px h-px bg-linear-to-r from-transparent via-[var(--ink-faint)] to-transparent" />
        )}
        {leadingControl}
        <textarea
          ref={ref}
          value={text}
          aria-label={placeholder}
          onChange={(event) => {
            // Typing takes over from the microphone
            if (listening) {
              spokenAfter.current = null
              dictation.cancel()
            }
            setText(event.target.value)
          }}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault()
              submit()
            }
          }}
          rows={1}
          placeholder={placeholder}
          disabled={disabled}
          className="block [field-sizing:content] max-h-64 min-h-10 min-w-0 flex-1 resize-none bg-transparent py-2 text-[15px] leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] disabled:opacity-40"
        />
        <div className="flex shrink-0 items-center gap-1">
          <CreateMenu onSelect={create} disabled={disabled} />
          <button
            type="button"
            aria-label="Start voice call"
            title="Start voice call"
            disabled={disabled}
            onClick={() => startVoiceCall({ agentId, threadId })}
            className={ROUND_BUTTON}
          >
            <WaveIcon />
          </button>
          {dictation.state !== "unsupported" && (
            <button
              type="button"
              onClick={() => (listening ? void dictation.stop() : startDictation())}
              aria-label={listening ? "Stop dictation" : "Dictate"}
              aria-pressed={listening}
              title={
                listening
                  ? "Stop dictation"
                  : whisperDownload !== null
                    ? `Downloading Whisper medium · ${whisperDownload}%`
                    : "Dictate"
              }
              disabled={disabled || transcribing}
              className={cn(
                ROUND_BUTTON,
                "relative",
                listening && "bg-[var(--fill)] text-[var(--ink)]"
              )}
            >
              {listening && (
                <span className="absolute inset-0 animate-ping rounded-full border border-[var(--ink-faint)]/40" />
              )}
              <MicIcon className="size-4" />
            </button>
          )}
          <SlingshotSend
            busy={busy}
            onStop={onStop}
            onSend={submit}
            disabled={!text.trim() || disabled}
          />
        </div>
      </form>
      <span className="text-[12px] text-[var(--ink-faint)]">
        {listening
          ? dictation.state === "starting"
            ? "Starting dictation…"
            : "Listening…"
          : transcribing
            ? "Transcribing…"
            : whisperDownload !== null
              ? `Downloading Whisper medium · ${whisperDownload}%`
              : COMPOSER_HINT}
      </span>
    </div>
  )
}

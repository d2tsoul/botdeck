"use client"

import * as React from "react"
import { ArrowUpIcon, ChevronDownIcon, MicIcon, PlusIcon, SquareIcon } from "lucide-react"

import { Glyph } from "@/components/glyph"
import { ModelSpecLabel } from "@/components/model-picker"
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

const SEND_BUTTON =
  "grid size-8 place-items-center rounded-full bg-foreground text-background transition-[transform,opacity] duration-150 ease-out hover:scale-105 active:scale-95 disabled:pointer-events-none disabled:opacity-30 motion-reduce:transition-none"

export function Composer({
  placeholder,
  busy,
  disabled,
  onSend,
  onStop,
  members,
  addressee,
  onAddresseeChange,
  modelSpec,
  draftKey,
  onNewThread,
}: {
  placeholder: string
  busy: boolean
  disabled?: boolean
  onSend: (text: string) => void
  onStop: () => void
  members?: AgentLite[]
  addressee?: AgentLite
  onAddresseeChange?: (agentId: string) => void
  modelSpec: string | null
  draftKey: string
  onNewThread?: () => void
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
      dictation.stop()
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
    ) : onNewThread ? (
      <button
        type="button"
        aria-label="New thread"
        title="New thread"
        onClick={onNewThread}
        className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <PlusIcon className="size-4" />
      </button>
    ) : null

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-6">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        className={cn(
          "group/composer relative flex items-end gap-2 rounded-[26px] border border-border/80 bg-elevated/90 px-3 py-2 shadow-[0_8px_28px_-12px_rgba(0,0,0,0.45)] backdrop-blur-md transition-colors focus-within:border-input",
          busy && "border-rigel/30"
        )}
      >
        {busy && (
          <div className="absolute inset-x-8 -top-px h-px bg-linear-to-r from-transparent via-rigel to-transparent" />
        )}
        {leadingControl}
        <textarea
          ref={ref}
          value={text}
          onChange={(event) => {
            // Typing takes over from the microphone
            if (listening) {
              spokenAfter.current = null
              dictation.stop()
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
          className="block [field-sizing:content] max-h-64 min-h-[36px] min-w-0 flex-1 resize-none bg-transparent px-1 py-1.5 text-[14px] leading-relaxed outline-none placeholder:text-faint disabled:opacity-50"
        />
        <div className="flex shrink-0 items-center gap-1.5">
          {listening && (
            <span className="hidden items-center gap-1.5 font-mono text-[10.5px] text-destructive sm:flex">
              <span className="size-1.5 animate-pulse-dot rounded-full bg-destructive text-destructive" />
              {dictation.state === "starting" ? "starting…" : "listening"}
              <span className="hidden text-faint md:inline">
                · {dictation.local ? "on this device" : "your browser's speech service"}
              </span>
            </span>
          )}
          {dictation.state !== "unsupported" && (
            <button
              type="button"
              onClick={() => (listening ? dictation.stop() : startDictation())}
              aria-label={listening ? "Stop voice typing" : "Voice typing"}
              aria-pressed={listening}
              title={listening ? "Stop voice typing" : "Speak your message"}
              disabled={disabled}
              className={cn(
                "relative grid size-8 place-items-center rounded-full transition-colors disabled:opacity-30",
                listening
                  ? "bg-destructive/10 text-destructive"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              {listening && (
                <span className="absolute inset-0 animate-ping rounded-full border border-destructive/40" />
              )}
              <MicIcon className="size-4" />
            </button>
          )}
          {busy ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop the agent"
              className={SEND_BUTTON}
            >
              <SquareIcon className="size-3 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Send"
              disabled={!text.trim() || disabled}
              className={SEND_BUTTON}
            >
              <ArrowUpIcon className="size-4" />
            </button>
          )}
        </div>
      </form>
      <div className="mt-1.5 flex items-center justify-center gap-2 px-3 font-mono text-[10.5px] text-faint">
        {modelSpec && (
          <ModelSpecLabel
            spec={modelSpec}
            className="max-w-56 text-[10.5px] text-faint"
          />
        )}
        <span className="hidden sm:inline">↵ send · ⇧↵ newline</span>
      </div>
    </div>
  )
}

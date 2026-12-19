"use client"

import * as React from "react"
import type { FileUIPart } from "ai"
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion"
import {
  CheckIcon,
  ChevronDownIcon,
  CornerDownRightIcon,
  MicIcon,
  XIcon,
} from "lucide-react"

import { CreateMenu, type CreateActionId } from "@/components/ghost/create-menu"
import { useImageViewer } from "@/components/ghost/image-viewer"
import { SlingshotSend } from "@/components/ghost/slingshot-send"
import { Glyph } from "@/components/glyph"
import { useDictation, voiceReadyLabel } from "@/components/thread/dictation"
import type { AgentLite } from "@/components/thread/transcript"
import type { HarnessId } from "@/db/schema"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { toast } from "@/components/ui/toast"
import {
  COMPOSER_HARNESS_MODELS,
  EFFORT_OPTIONS,
  HARNESS_INSTALL_INFO,
  labelForModelSpec,
  type EffortLevel,
} from "@/lib/harnesses/models"
import { acceptComposerImages, clipboardImageFiles } from "@/lib/attachments"
import { normalizeQuote, shortenQuote } from "@/lib/quote"
import { cn } from "@/lib/utils"

export const COMPOSER_HINT = "Return to send · Shift + Return for a new line"
export const VOICE_CALL_EVENT = "ghost:start-voice-call"
export const ADD_TO_CHAT_EVENT = "ghost:add-to-chat"
export const GENERATE_PROMPT_PREFIX = "Generate a picture of "

export type VoiceCallDetail = { agentId: string | null; threadId: string | null }
export type AddToChatDetail = { text: string }

// Wave 13's floating voice call bar listens for this on window
export function startVoiceCall(detail: VoiceCallDetail, target: EventTarget = window) {
  target.dispatchEvent(new CustomEvent<VoiceCallDetail>(VOICE_CALL_EVENT, { detail }))
}

export function addToChat(detail: AddToChatDetail, target: EventTarget = window) {
  target.dispatchEvent(new CustomEvent<AddToChatDetail>(ADD_TO_CHAT_EVENT, { detail }))
}

type Picture = { id: string; file: File; preview: string }

// Saves one picture through POST /api/attachments
async function uploadPicture(file: File): Promise<FileUIPart> {
  const form = new FormData()
  form.append("file", file)
  const response = await fetch("/api/attachments", { method: "POST", body: form })
  const body = (await response.json().catch(() => null)) as {
    url?: string
    mediaType?: string
    filename?: string
    error?: string
  } | null
  if (!response.ok || !body?.url || !body.mediaType)
    throw new Error(body?.error ?? "Couldn't upload the picture.")
  return {
    type: "file",
    url: body.url,
    mediaType: body.mediaType,
    filename: body.filename ?? file.name,
  }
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

export type ComposerProviderOption = {
  id: string
  name: string
  configured: boolean
  suggested: string[]
}

export type ComposerModelGroup = {
  label: string
  items: { spec: string; label: string; install: boolean }[]
}

// What the model menu lists: the CLI harnesses (always pickable, flagged
// when their CLI is missing), then each configured provider's models
export function composerModelGroups(
  harnesses?: Partial<Record<HarnessId, boolean>>,
  providerOptions: ComposerProviderOption[] = []
): ComposerModelGroup[] {
  const harnessGroups = (["claude", "agy"] as const).map((harness) => ({
    label: HARNESS_INSTALL_INFO[harness].name,
    items: COMPOSER_HARNESS_MODELS.filter((model) => model.harness === harness).map(
      (model) => ({
        spec: model.spec,
        label: model.label,
        install: harnesses?.[harness] === false,
      })
    ),
  }))
  const providers = providerOptions
    .filter((provider) => provider.configured && provider.suggested.length > 0)
    .flatMap((provider) =>
      provider.suggested.map((model) => ({
        spec: `${provider.id}/${model}`,
        label: `${provider.id}/${model}`,
        install: false,
      }))
    )
  return providers.length > 0
    ? [...harnessGroups, { label: "Configured Providers", items: providers }]
    : harnessGroups
}

const TOOLBAR_PILL =
  "flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#222226] px-2.5 text-[12px] transition-colors hover:bg-[#272729]"

function ModelSelect({
  selectedModel,
  onModelChange,
  harnesses,
  providerOptions,
}: {
  selectedModel?: string | null
  onModelChange: (spec: string) => void
  harnesses?: Partial<Record<HarnessId, boolean>>
  providerOptions?: ComposerProviderOption[]
}) {
  const groups = composerModelGroups(harnesses, providerOptions)
  const selected = selectedModel?.toLowerCase()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Select model"
        className={cn(TOOLBAR_PILL, "max-w-48 text-[#F2F2F3]")}
      >
        <span className="truncate">{labelForModelSpec(selectedModel) || "Model"}</span>
        <ChevronDownIcon className="size-3 shrink-0 text-[#9A9AA0]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        sideOffset={8}
        className="max-h-80 w-64 border-[#2B2B2E] bg-[#1A1A1D]"
      >
        {groups.map((group, index) => (
          <React.Fragment key={group.label}>
            {index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuGroup>
              <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
              {group.items.map((item) => (
                <DropdownMenuItem
                  key={item.spec}
                  onClick={() => onModelChange(item.spec)}
                >
                  <CheckIcon
                    className={cn(
                      "size-3.5 shrink-0",
                      item.spec.toLowerCase() === selected ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.install && (
                    <span className="shrink-0 rounded-full bg-[#222226] px-2 py-0.5 text-[10.5px] text-[#9A9AA0]">
                      Install
                    </span>
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function EffortSelect({
  effort,
  onEffortChange,
}: {
  effort: EffortLevel
  onEffortChange: (effort: EffortLevel) => void
}) {
  const current =
    EFFORT_OPTIONS.find((option) => option.id === effort) ?? EFFORT_OPTIONS[1]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Select effort"
        className={cn(TOOLBAR_PILL, "text-[#9A9AA0] hover:text-[#F2F2F3]")}
      >
        <span>Effort: {current.label}</span>
        <ChevronDownIcon className="size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        sideOffset={8}
        className="w-36 border-[#2B2B2E] bg-[#1A1A1D]"
      >
        {EFFORT_OPTIONS.map((option) => (
          <DropdownMenuItem key={option.id} onClick={() => onEffortChange(option.id)}>
            <CheckIcon
              className={cn(
                "size-3.5 shrink-0",
                option.id === current.id ? "opacity-100" : "opacity-0"
              )}
            />
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Composer({
  placeholder,
  autoFocus = false,
  busy,
  disabled,
  onSend,
  onStop,
  onSteer,
  members,
  addressee,
  onAddresseeChange,
  draftKey,
  agentId = null,
  threadId = null,
  onCreate,
  selectedModel,
  onModelChange,
  effort = "medium",
  onEffortChange,
  harnesses,
  providerOptions,
}: {
  placeholder: string
  autoFocus?: boolean
  busy: boolean
  disabled?: boolean
  // Returning false keeps the draft (e.g. a CLI must be installed first)
  onSend: (text: string, files?: FileUIPart[], quote?: string) => boolean | void
  onStop: () => void
  // While busy, Return sends here instead: a message (text, pictures or both)
  // the bot reads at its next step. Resolving false gives the text and
  // pictures back to the composer.
  onSteer?: (steer: {
    text: string
    images?: FileUIPart[]
  }) => boolean | void | Promise<boolean | void>
  members?: AgentLite[]
  addressee?: AgentLite
  onAddresseeChange?: (agentId: string) => void
  // Kept for callers; the Ghost composer shows the hint line instead
  modelSpec?: string | null
  draftKey: string
  agentId?: string | null
  threadId?: string | null
  onCreate?: (action: CreateActionId) => void
  selectedModel?: string | null
  onModelChange?: (spec: string) => void
  effort?: EffortLevel
  onEffortChange?: (effort: EffortLevel) => void
  harnesses?: Record<HarnessId, boolean>
  providerOptions?: ComposerProviderOption[]
}) {
  const [text, setText] = React.useState("")
  const [quote, setQuote] = React.useState<string | null>(null)
  const ref = React.useRef<HTMLTextAreaElement>(null)

  React.useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])

  // Unsent drafts survive navigation between threads; quotes stay scoped to one thread
  React.useEffect(() => {
    try {
      // Restoring from browser storage is exactly what effects are for
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setText(sessionStorage.getItem(`xiryn:draft:${draftKey}`) ?? "")
    } catch {}
    setQuote(null)
    ref.current?.focus()
  }, [draftKey])

  React.useEffect(() => {
    const onAdd = (event: Event) => {
      const raw = (event as CustomEvent<AddToChatDetail>).detail?.text
      if (typeof raw !== "string") return
      const next = normalizeQuote(raw)
      if (!next) return
      setQuote(next)
      ref.current?.focus()
    }
    window.addEventListener(ADD_TO_CHAT_EVENT, onAdd)
    return () => window.removeEventListener(ADD_TO_CHAT_EVENT, onAdd)
  }, [])

  React.useEffect(() => {
    try {
      if (text) sessionStorage.setItem(`xiryn:draft:${draftKey}`, text)
      else sessionStorage.removeItem(`xiryn:draft:${draftKey}`)
    } catch {}
  }, [text, draftKey])

  // Voice typing: what was in the box before speaking, plus live interim
  // words shown in grey while streaming. Null once the text has been sent
  // or committed, so late results from the recogniser don't bring it back.
  const [liveDictation, setLiveDictation] = React.useState("")
  const previewRef = React.useRef<HTMLDivElement>(null)
  const spokenAfter = React.useRef<string | null>(null)
  const dictation = useDictation({
    onText: (final, interim) => {
      if (spokenAfter.current === null) return
      if (final) {
        setLiveDictation("")
        setText(spokenAfter.current + final)
        spokenAfter.current = null
        ref.current?.focus()
      } else {
        setLiveDictation(interim)
      }
    },
    onProblem: (message) => {
      setLiveDictation("")
      spokenAfter.current = null
      toast.add({ type: "error", title: message })
    },
  })
  const listening = dictation.state === "listening" || dictation.state === "starting"
  const preparing = dictation.state === "preparing"
  const transcribing = dictation.state === "transcribing"
  const readyLabel = preparing ? voiceReadyLabel(dictation.whisperStatus) : null
  const hasLiveDictation = liveDictation.length > 0
  const dictationPrefix = text && !/\s$/.test(text) ? `${text} ` : text

  React.useEffect(() => {
    if (previewRef.current) {
      previewRef.current.scrollTop = previewRef.current.scrollHeight
    }
  }, [liveDictation])

  const startDictation = () => {
    spokenAfter.current = text && !/\s$/.test(text) ? `${text} ` : text
    setLiveDictation("")
    void dictation.start()
    ref.current?.focus()
  }

  // Pictures pasted or dropped in, shown above the box until sent
  const [pictures, setPictures] = React.useState<Picture[]>([])
  const { open: openPicture, viewer: pictureViewer } = useImageViewer(
    pictures.map((picture) => ({
      src: picture.preview,
      name: picture.file.name,
      alt: picture.file.name || "Pasted picture",
    }))
  )
  const [pictureNote, setPictureNote] = React.useState<string | null>(null)
  const [uploading, setUploading] = React.useState(false)
  const addPictures = (files: File[]) => {
    const { accepted, note } = acceptComposerImages(pictures, files)
    setPictureNote(note)
    if (accepted.length === 0) return
    setPictures((current) => [
      ...current,
      ...accepted.map((file) => ({
        id: crypto.randomUUID(),
        file,
        preview: URL.createObjectURL(file),
      })),
    ])
  }
  const removePicture = (id: string) => {
    setPictureNote(null)
    setPictures((current) =>
      current.filter((picture) => {
        if (picture.id === id) URL.revokeObjectURL(picture.preview)
        return picture.id !== id
      })
    )
  }
  const clearPictures = () => {
    for (const picture of pictures) URL.revokeObjectURL(picture.preview)
    setPictures([])
    setPictureNote(null)
  }

  // A message can be text, pictures or both, whether or not the bot is answering
  const canSend = !!text.trim() || pictures.length > 0
  const submit = () => {
    const value = (
      hasLiveDictation ? (spokenAfter.current ?? dictationPrefix) + liveDictation : text
    ).trim()
    if ((!canSend && !hasLiveDictation) || disabled || uploading || (busy && !onSteer))
      return
    if (listening || preparing || hasLiveDictation) {
      spokenAfter.current = null
      setLiveDictation("")
      dictation.cancel()
    }
    if (busy) {
      // Mid-answer the box clears at once, like an idle send; if the message
      // can't be delivered its text and pictures come back
      const sent = pictures
      setText("")
      setPictures([])
      setPictureNote(null)
      const giveBack = () => {
        setText((current) => (current ? `${value}\n\n${current}` : value))
        setPictures((current) => [...sent, ...current])
      }
      if (sent.length > 0) setUploading(true)
      void Promise.all(sent.map((picture) => uploadPicture(picture.file)))
        .then(async (images) => {
          const ok = await onSteer?.(
            images.length > 0 ? { text: value, images } : { text: value }
          )
          if (ok === false) return giveBack()
          for (const picture of sent) URL.revokeObjectURL(picture.preview)
        })
        .catch((error: unknown) => {
          giveBack()
          toast.add({
            type: "error",
            title:
              error instanceof Error ? error.message : "Couldn't upload the picture.",
          })
        })
        .finally(() => setUploading(false))
      return
    } else if (pictures.length > 0) {
      // The draft, quote and thumbnails stay until every picture is saved
      const activeQuote = quote ?? undefined
      setUploading(true)
      void Promise.all(pictures.map((picture) => uploadPicture(picture.file)))
        .then((files) => {
          if (onSend(value, files, activeQuote) === false) return
          setText("")
          setQuote(null)
          clearPictures()
        })
        .catch((error: unknown) =>
          toast.add({
            type: "error",
            title:
              error instanceof Error ? error.message : "Couldn't upload the picture.",
          })
        )
        .finally(() => setUploading(false))
      return
    } else if (onSend(value, undefined, quote ?? undefined) === false) return
    setText("")
    setQuote(null)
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
    <div
      data-testid="composer"
      className="mx-auto flex w-full max-w-[920px] flex-col items-center gap-2 px-6 pb-4"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        onDragOver={(event) => {
          if (disabled || !event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          event.dataTransfer.dropEffect = "copy"
        }}
        onDrop={(event) => {
          if (disabled || !event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          addPictures(Array.from(event.dataTransfer.files))
        }}
        className="relative flex w-full flex-col gap-1.5 rounded-[24px] bg-[#1A1A1D] py-2 pr-2 pl-4 transition-shadow focus-within:shadow-[0_0_0_1px_var(--ring)]"
      >
        {busy && (
          <div className="absolute inset-x-8 -top-px h-px bg-linear-to-r from-transparent via-[var(--ink-faint)] to-transparent" />
        )}
        {quote && (
          <div className="flex w-full pt-1">
            <div
              data-testid="composer-quote"
              title={quote}
              className="flex max-w-full min-w-0 items-center gap-2 rounded-xl border border-[var(--line)] bg-[#222226] py-1.5 pr-1.5 pl-2.5 text-[12.5px] text-[#D4D4D8]"
            >
              <CornerDownRightIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-[#9A9AA0]"
              />
              <span className="min-w-0 truncate">{shortenQuote(quote)}</span>
              <button
                type="button"
                aria-label="Remove quote"
                title="Remove quote"
                onClick={() => setQuote(null)}
                className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-[#9A9AA0] transition-colors hover:bg-[var(--fill-strong)] hover:text-[#F2F2F3]"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          </div>
        )}
        {pictures.length > 0 && (
          <div className="flex w-full flex-wrap gap-2 pt-1">
            {pictures.map((picture, index) => (
              <div key={picture.id} className="relative size-16 shrink-0">
                <button
                  type="button"
                  aria-label={`Open ${picture.file.name || "pasted picture"}`}
                  onClick={(event) => openPicture(index, event.currentTarget)}
                  className="block size-16 cursor-zoom-in rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                  <img
                    data-testid="composer-thumbnail"
                    src={picture.preview}
                    alt={picture.file.name || "Pasted picture"}
                    className="size-16 rounded-xl object-cover"
                  />
                </button>
                <button
                  type="button"
                  aria-label="Remove picture"
                  title="Remove picture"
                  disabled={uploading}
                  onClick={() => removePicture(picture.id)}
                  className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-[var(--fill-strong)] text-[var(--ink)] hover:bg-[var(--ink-faint)] disabled:opacity-40"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        {pictureViewer}
        {pictureNote && (
          <span role="status" className="text-[12px] text-[var(--ink-muted)]">
            {pictureNote}
          </span>
        )}
        <div className="flex w-full items-end gap-2">
          {leadingControl}
          <div className="grid min-w-0 flex-1">
            {hasLiveDictation && (
              <div
                ref={previewRef}
                aria-hidden="true"
                data-testid="composer-dictation-preview"
                className="pointer-events-none col-start-1 row-start-1 max-h-64 min-h-10 overflow-y-auto py-2 text-[length:var(--message-text)] leading-[var(--message-leading)] break-words whitespace-pre-wrap"
              >
                {dictationPrefix && (
                  <span className="text-[var(--ink)]">{dictationPrefix}</span>
                )}
                <span
                  data-testid="composer-dictation-interim"
                  className="text-[var(--ink-muted)]"
                >
                  {liveDictation}
                </span>
              </div>
            )}
            <textarea
              ref={ref}
              data-testid="composer-input"
              value={text}
              aria-label={placeholder}
              onChange={(event) => {
                // Typing takes over from the microphone
                if (listening || preparing || hasLiveDictation) {
                  spokenAfter.current = null
                  setLiveDictation("")
                  dictation.cancel()
                }
                setText(event.target.value)
              }}
              onPaste={(event) => {
                // Plain text pastes as usual; only image files are taken over
                const files = clipboardImageFiles(event.clipboardData)
                if (files.length === 0) return
                event.preventDefault()
                addPictures(files)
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
              autoFocus={autoFocus}
              placeholder={placeholder}
              disabled={disabled}
              className={cn(
                "col-start-1 row-start-1 block [field-sizing:content] max-h-64 min-h-10 w-full min-w-0 resize-none bg-transparent py-2 text-[length:var(--message-text)] leading-[var(--message-leading)] outline-none disabled:opacity-40",
                hasLiveDictation
                  ? "text-transparent caret-[var(--ink)] placeholder:text-transparent"
                  : "text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
              )}
            />
          </div>
        </div>
        <div className="flex w-full items-center gap-1">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            {onModelChange && (
              <ModelSelect
                selectedModel={selectedModel}
                onModelChange={onModelChange}
                harnesses={harnesses}
                providerOptions={providerOptions}
              />
            )}
            {onEffortChange && (
              <EffortSelect effort={effort} onEffortChange={onEffortChange} />
            )}
          </div>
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
              onClick={() => {
                if (listening) {
                  void dictation.stop()
                } else if (preparing) {
                  spokenAfter.current = null
                  setLiveDictation("")
                  dictation.cancel()
                } else {
                  startDictation()
                }
              }}
              aria-label={
                listening
                  ? "Stop dictation"
                  : preparing
                    ? "Cancel voice preparation"
                    : "Dictate"
              }
              aria-pressed={listening || preparing}
              title={listening ? "Stop dictation" : (readyLabel ?? "Dictate")}
              disabled={disabled || transcribing}
              className={cn(
                ROUND_BUTTON,
                "relative",
                (listening || preparing) && "bg-[var(--fill)] text-[var(--ink)]"
              )}
            >
              {listening && (
                <span className="absolute inset-0 animate-ping rounded-full border border-[var(--ink-faint)]/40" />
              )}
              <MicIcon className="size-4" />
            </button>
          )}
          <ComposerSendControls
            busy={busy}
            onSend={submit}
            onStop={onStop}
            disabled={!canSend || disabled || uploading}
          />
        </div>
      </form>
      <span className="text-[12px] text-[var(--ink-faint)]">
        {listening
          ? dictation.state === "starting"
            ? "Starting dictation…"
            : "Listening…"
          : readyLabel
            ? readyLabel
            : transcribing
              ? "Transcribing…"
              : COMPOSER_HINT}
      </span>
    </div>
  )
}

// One round button in a fixed 40px slot: Send while the bot is idle, Stop
// while it answers (Return still sends mid-answer). The swap crossfades in
// place so the rest of the toolbar never moves.
export function ComposerSendControls({
  busy,
  onSend,
  onStop,
  disabled,
}: {
  busy: boolean
  onSend: () => void
  onStop: () => void
  disabled?: boolean
}) {
  const reduce = Boolean(useReducedMotion())
  return (
    <span data-testid="composer-send" className="relative inline-flex size-10 shrink-0">
      <AnimatePresence initial={false}>
        <SendSlotLayer key={busy ? "stop" : "send"} stop={busy} reduce={reduce}>
          {busy ? (
            <SlingshotSend busy onStop={onStop} onSend={onSend} />
          ) : (
            <SlingshotSend onSend={onSend} disabled={disabled} />
          )}
        </SendSlotLayer>
      </AnimatePresence>
    </span>
  )
}

// A layer stacked in the send slot. While it fades out it is inert and drops
// its composer-stop id, so only the incoming button counts as on screen.
function SendSlotLayer({
  stop,
  reduce,
  children,
}: {
  stop: boolean
  reduce: boolean
  children: React.ReactNode
}) {
  const present = useIsPresent()
  return (
    <motion.span
      data-testid={stop && present ? "composer-stop" : undefined}
      aria-hidden={present ? undefined : true}
      inert={!present}
      className={cn("absolute inset-0 inline-flex", !present && "pointer-events-none")}
      initial={reduce ? false : { opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={
        reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.8 }
      }
      transition={{ duration: reduce ? 0 : 0.15, ease: "easeOut" }}
    >
      {children}
    </motion.span>
  )
}

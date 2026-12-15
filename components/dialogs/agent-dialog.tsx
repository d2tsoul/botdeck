"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { ChevronDownIcon, PlusIcon, XIcon } from "lucide-react"
import { nanoid } from "nanoid"

import { createAgent, deleteAgent, updateAgent } from "@/actions/agents"
import { Confirm } from "@/components/confirm"
import { botAvatarSource } from "@/components/glyph"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useWorkspace } from "@/components/workspace/context"
import type { ClaudePermissionMode } from "@/db/schema"
import { cn } from "@/lib/utils"
import type { NavAgent } from "@/queries/workspace"

/* ───────────────────────────── options ──────────────────────────── */

// The two models a Ghost bot runs on, each through its native CLI harness
export const BOT_MODEL_OPTIONS = [
  { id: "claude", label: "Claude", spec: "harness:claude/claude-opus-5-5" },
  { id: "agy", label: "Gemini", spec: "harness:agy/gemini-4-neon-medium" },
] as const
export type BotModelId = (typeof BOT_MODEL_OPTIONS)[number]["id"]

export const BOT_VOICES = [
  "Female · English",
  "Female · Russian",
  "Male · English",
  "Male · Russian",
] as const

// How a Claude bot's Claude Code handles commands outside the allow list.
// There is deliberately no Bypass option.
export const BOT_PERMISSION_OPTIONS = [
  { id: "auto", label: "Auto" },
  { id: "default", label: "Ask" },
  { id: "acceptEdits", label: "Accept edits" },
] as const satisfies readonly { id: ClaudePermissionMode; label: string }[]
export const DEFAULT_BOT_PERMISSION_MODE: ClaudePermissionMode = "auto"

export const DEFAULT_BOT_ROLE = "Personal assistant"
const MAX_NAME = 40

// "harness:agy…" is Gemini; everything else (including no model) is Claude
export function botModelOf(model: string | null | undefined): BotModelId {
  return /^harness:agy(\/|$)/i.test(model?.trim() ?? "") ? "agy" : "claude"
}

export function botModelSpec(id: BotModelId): string {
  return BOT_MODEL_OPTIONS.find((option) => option.id === id)!.spec
}

export function canSubmitBot(name: string): boolean {
  const trimmed = name.trim()
  return trimmed.length > 0 && trimmed.length <= MAX_NAME
}

export type BotDraft = {
  name: string
  model: BotModelId
  voice: string
  avatarUrl: string | null
  keepOnDesktop: boolean
  permissionMode: ClaudePermissionMode
}

// What the modal sends to createAgent / updateAgent. An existing bot keeps
// its role, standing orders, glyph and exact model unless its model changes.
export function buildBotInput(draft: BotDraft, agent?: NavAgent) {
  const keepModel = agent && botModelOf(agent.model) === draft.model && agent.model
  return {
    name: draft.name.trim(),
    role: agent?.role || DEFAULT_BOT_ROLE,
    instructions: agent?.instructions ?? "",
    model: keepModel || botModelSpec(draft.model),
    glyph: agent?.glyph ?? nanoid(10),
    voice: draft.voice,
    avatarUrl: draft.avatarUrl,
    keepOnDesktop: draft.keepOnDesktop,
    // Claude bots only; a Gemini bot keeps whatever it had
    ...(draft.model === "claude" && { permissionMode: draft.permissionMode }),
  }
}

async function uploadPicture(file: File): Promise<string> {
  const body = new FormData()
  body.append("file", file)
  const response = await fetch("/api/uploads", { method: "POST", body })
  const data = (await response.json().catch(() => ({}))) as {
    url?: string
    error?: string
  }
  if (!response.ok || !data.url) throw new Error(data.error ?? "Upload failed.")
  return data.url
}

/* ───────────────────────────── pieces ───────────────────────────── */

// Ghost Dropdown field: 40px, #1A1A1D, 10px corners, chevron-down
const DROPDOWN = "gh-field gh-dropdown truncate pr-9"
const CHEVRON =
  "pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-[var(--ink-muted)]"
const PILL =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-[var(--radius-full)] px-4 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] disabled:cursor-default disabled:opacity-40"

function PicturePicker({
  name,
  glyph,
  avatarUrl,
  onChange,
}: {
  name: string
  glyph?: string
  avatarUrl: string | null
  onChange: (url: string) => void
}) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = React.useState(false)
  const source =
    avatarUrl || glyph?.startsWith("pet:") || name.trim()
      ? botAvatarSource({ name, glyph, avatarUrl })
      : null

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setUploading(true)
    try {
      onChange(await uploadPicture(file))
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't upload the picture",
        description: error instanceof Error ? error.message : undefined,
      })
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ""
    }
  }

  return (
    <div className="flex flex-col items-center gap-2.5">
      <button
        type="button"
        aria-label={source ? "Change picture" : "Add a picture"}
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        className={cn(
          "relative grid size-16 place-items-center rounded-[16px] text-[var(--ink-muted)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]",
          source
            ? "bg-[var(--fill-active)] text-[var(--ink)]"
            : "bg-[var(--surface)] shadow-[inset_0_0_0_1.5px_var(--fill-active)] hover:bg-[var(--raised)]"
        )}
      >
        {uploading ? (
          <Spinner className="size-4" />
        ) : source?.kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element -- local upload
          <img
            src={source.src}
            alt=""
            className="size-full rounded-[16px] object-cover"
          />
        ) : source ? (
          <span className="text-[24px] font-medium">{source.letter}</span>
        ) : (
          <PlusIcon aria-hidden className="size-4" />
        )}
        {source && !uploading && (
          <span className="absolute -right-1.5 -bottom-1.5 grid size-[22px] place-items-center rounded-full bg-[var(--ring)] text-[var(--ink)] ring-2 ring-[var(--sidebar)]">
            <PlusIcon aria-hidden className="size-3" />
          </span>
        )}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg"
        hidden
        onChange={(event) => void onFile(event.target.files?.[0])}
      />
      <span className="gh-label">PNG or JPG</span>
    </div>
  )
}

/* ───────────────────────────── form ─────────────────────────────── */

function BotForm({ agent }: { agent?: NavAgent }) {
  const router = useRouter()
  const { closeDialog } = useWorkspace()
  const [draft, setDraft] = React.useState<BotDraft>(() => ({
    name: agent?.name ?? "",
    model: botModelOf(agent?.model),
    voice: agent?.voice ?? BOT_VOICES[0],
    avatarUrl: agent?.avatarUrl ?? null,
    keepOnDesktop: agent?.keepOnDesktop ?? false,
    permissionMode: agent?.permissionMode ?? DEFAULT_BOT_PERMISSION_MODE,
  }))
  const [saving, setSaving] = React.useState(false)
  const set = <K extends keyof BotDraft>(key: K, value: BotDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }))

  const valid = canSubmitBot(draft.name)

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid || saving) return
    setSaving(true)
    try {
      const values = buildBotInput(draft, agent)
      if (agent) {
        const updated = await updateAgent(agent.id, values)
        toast.add({ type: "success", title: `${updated.name} saved` })
        closeDialog()
      } else {
        const { agent: created, threadId } = await createAgent(values)
        toast.add({ type: "success", title: `${created.name} is ready` })
        closeDialog()
        router.push(`/a/${created.id}/${threadId}`)
      }
    } catch (error) {
      toast.add({
        type: "error",
        title: agent ? "Couldn't save the bot" : "Couldn't create the bot",
        description: error instanceof Error ? error.message : undefined,
      })
    } finally {
      setSaving(false)
    }
  }

  const voices: readonly string[] = BOT_VOICES.includes(
    draft.voice as (typeof BOT_VOICES)[number]
  )
    ? BOT_VOICES
    : [draft.voice, ...BOT_VOICES]

  return (
    <form onSubmit={onSubmit} className="gh flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <DialogTitle className="text-[20px] leading-[26px] font-medium tracking-[-0.01em]">
          {agent ? "Edit bot" : "New bot"}
        </DialogTitle>
        <DialogClose aria-label="Close" className="gh-icon-btn gh-icon-btn-round">
          <XIcon aria-hidden className="size-4" />
        </DialogClose>
      </div>

      <PicturePicker
        name={draft.name}
        glyph={agent?.glyph}
        avatarUrl={draft.avatarUrl}
        onChange={(url) => set("avatarUrl", url)}
      />

      <label className="flex w-[240px] max-w-full flex-col gap-1.5 self-center">
        <span className="gh-label text-center">Name</span>
        <input
          aria-label="Name"
          value={draft.name}
          maxLength={MAX_NAME}
          placeholder="Name your bot"
          autoComplete="off"
          autoFocus={!agent}
          onChange={(event) => set("name", event.target.value)}
          className="gh-field text-center"
        />
      </label>

      {/* Model and Voice: matching Ghost Dropdown fields, side by side */}
      <div className="grid grid-cols-2 gap-3">
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="gh-label">Model</span>
          <span className="relative">
            <select
              aria-label="Model"
              value={draft.model}
              onChange={(event) => set("model", event.target.value as BotModelId)}
              className={DROPDOWN}
            >
              {BOT_MODEL_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDownIcon aria-hidden className={CHEVRON} />
          </span>
        </label>

        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="gh-label">Voice</span>
          <span className="relative">
            <select
              aria-label="Voice"
              value={draft.voice}
              onChange={(event) => set("voice", event.target.value)}
              className={DROPDOWN}
            >
              {voices.map((voice) => (
                <option key={voice} value={voice}>
                  {voice}
                </option>
              ))}
            </select>
            <ChevronDownIcon aria-hidden className={CHEVRON} />
          </span>
        </label>
      </div>

      {draft.model === "claude" && (
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="gh-label">Permissions</span>
          <span className="relative">
            <select
              aria-label="Permissions"
              value={draft.permissionMode}
              onChange={(event) =>
                set("permissionMode", event.target.value as ClaudePermissionMode)
              }
              className={DROPDOWN}
            >
              {BOT_PERMISSION_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDownIcon aria-hidden className={CHEVRON} />
          </span>
        </label>
      )}

      <div className="gh-toggle-row">
        <span className="flex flex-col">
          <span className="font-medium">Keep on your desktop</span>
          <span className="gh-label">It stays above your other windows.</span>
        </span>
        <button
          type="button"
          role="switch"
          aria-label="Keep on your desktop"
          aria-checked={draft.keepOnDesktop}
          onClick={() => set("keepOnDesktop", !draft.keepOnDesktop)}
          className="gh-toggle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
        />
      </div>

      <div className="mt-2 flex items-center justify-between">
        {agent ? (
          <Confirm
            trigger={
              <button type="button" className="gh-btn-text inline-flex items-center">
                Delete bot
              </button>
            }
            title={`Delete ${agent.name}?`}
            description="Anything it's doing is stopped first. Its threads, its memory and its workstation (including every file on it) are deleted. This can't be undone."
            action="Delete bot"
            onConfirm={async () => {
              try {
                const result = await deleteAgent(agent.id)
                if (!result.ok) throw new Error(result.error)
                toast.add({ type: "success", title: `${agent.name} deleted` })
                closeDialog()
                router.push("/")
              } catch (error) {
                toast.add({
                  type: "error",
                  title: "Couldn't delete the bot",
                  description: error instanceof Error ? error.message : undefined,
                })
              }
            }}
          />
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <DialogClose
            type="button"
            className={cn(
              PILL,
              "bg-[var(--fill)] text-[var(--ink)] hover:bg-[var(--fill-strong)] active:bg-[var(--fill-active)]"
            )}
          >
            Cancel
          </DialogClose>
          <button
            type="submit"
            disabled={!valid || saving}
            aria-disabled={!valid || saving}
            className={cn(
              PILL,
              "bg-[var(--ink)] font-medium text-[var(--on-ink)] hover:bg-white active:bg-[var(--ink-2)]"
            )}
          >
            {saving && <Spinner className="size-3.5" />}
            {agent ? "Save" : "Create bot"}
          </button>
        </div>
      </div>
    </form>
  )
}

export function AgentDialog() {
  const { dialog, closeDialog } = useWorkspace()
  const state = dialog?.kind === "agent" ? dialog : null

  return (
    <Dialog open={!!state} onOpenChange={(open) => !open && closeDialog()}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[min(92svh,800px)] gap-0 overflow-y-auto rounded-[var(--radius-xl)] bg-[var(--sidebar)] p-6 shadow-[var(--shadow-pop)] ring-0 sm:max-w-[520px]"
      >
        {state && <BotForm key={state.agent?.id ?? "new"} agent={state.agent} />}
      </DialogContent>
    </Dialog>
  )
}

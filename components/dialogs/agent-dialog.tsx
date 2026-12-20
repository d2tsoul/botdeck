"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { PlusIcon, XIcon } from "lucide-react"
import { nanoid } from "nanoid"

import { createAgent, deleteAgent, updateAgent } from "@/actions/agents"
import { Confirm } from "@/components/confirm"
import { botAvatarSource, BotProfileAvatar } from "@/components/glyph"
import { RoomIconPicker } from "@/components/rooms/room-icon"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useWorkspace } from "@/components/workspace/context"
import type { ClaudePermissionMode } from "@/db/schema"
import {
  COMPOSER_HARNESS_MODELS,
  DEFAULT_EFFORT,
  EFFORT_OPTIONS,
  isEffortLevel,
  type EffortLevel,
} from "@/lib/harnesses/models"
import { getProviderMeta } from "@/lib/providers/catalog"
import { cn } from "@/lib/utils"
import type { NavAgent } from "@/queries/workspace"

/* ───────────────────────────── options ──────────────────────────── */

// The four backends a Ghost bot can run on: two native CLI harnesses and two direct APIs
export const BOT_MODEL_OPTIONS = [
  { id: "claude", label: "Claude (CLI)", spec: "harness:claude/claude-opus-5-5" },
  { id: "agy", label: "Gemini (CLI)", spec: "harness:agy/gemini-4-neon-medium" },
  { id: "google", label: "Gemini API", spec: "google/gemini-2.5-flash" },
  {
    id: "openrouter",
    label: "OpenRouter API",
    spec: "openrouter/anthropic/claude-sonnet-4.5",
  },
] as const
export type BotModelId = (typeof BOT_MODEL_OPTIONS)[number]["id"]

export const OPENROUTER_CUSTOM_VALUE = "__custom__"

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

// Map any stored model spec to one of the four backend providers
export function botModelOf(model: string | null | undefined): BotModelId {
  const value = model?.trim() ?? ""
  if (/^harness:agy(\/|$)/i.test(value)) return "agy"
  if (/^google\/.+/i.test(value)) return "google"
  if (/^openrouter\/.+/i.test(value)) return "openrouter"
  return "claude"
}

export function botModelSpec(id: BotModelId): string {
  return BOT_MODEL_OPTIONS.find((option) => option.id === id)!.spec
}

function formatGoogleModelLabel(id: string): string {
  return id
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(" ")
}

export function botModelChoices(provider: BotModelId): { spec: string; label: string }[] {
  if (provider === "claude" || provider === "agy") {
    return COMPOSER_HARNESS_MODELS.filter((m) => m.harness === provider).map((m) => ({
      spec: m.spec,
      label: m.label,
    }))
  }
  if (provider === "google") {
    const suggested = getProviderMeta("google")?.suggested ?? [
      "gemini-2.5-flash",
      "gemini-2.5-pro",
    ]
    return suggested.map((id) => ({
      spec: `google/${id}`,
      label: formatGoogleModelLabel(id),
    }))
  }
  const suggested = getProviderMeta("openrouter")?.suggested ?? [
    "anthropic/claude-sonnet-4.5",
    "openai/gpt-4o",
    "google/gemini-2.5-flash",
  ]
  return suggested.map((id) => ({
    spec: `openrouter/${id}`,
    label: id,
  }))
}

export function normalizeOpenRouterSpec(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  const stripped = trimmed.replace(/^openrouter\//i, "")
  return stripped ? `openrouter/${stripped}` : ""
}

export function isValidBotModelSpec(spec: string): boolean {
  const trimmed = spec.trim()
  if (!trimmed || /\s/.test(trimmed)) return false
  if (/^harness:(claude|agy)(\/\S+)?$/i.test(trimmed)) return true
  return /^[a-z0-9-]+\/\S+$/.test(trimmed)
}

export function supportsEffort(provider: BotModelId): boolean {
  return provider === "claude" || provider === "agy"
}

export function initialBotModelSpec(agent?: NavAgent): string {
  const raw = agent?.model?.trim() ?? ""
  const provider = botModelOf(raw)
  if (!raw || raw === "harness:claude" || raw === "harness:agy") {
    return botModelSpec(provider)
  }
  if (provider === "claude" && !/^harness:claude(\/|$)/i.test(raw)) {
    return botModelSpec("claude")
  }
  return raw
}

export function canSubmitBot(name: string, modelSpec?: string): boolean {
  const trimmed = name.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_NAME) return false
  if (modelSpec !== undefined && !isValidBotModelSpec(modelSpec)) return false
  return true
}

export type BotDraft = {
  name: string
  model: BotModelId
  modelSpec?: string
  effort?: EffortLevel
  voice: string
  avatarUrl: string | null
  permissionMode: ClaudePermissionMode
}

// What the modal sends to createAgent / updateAgent. An existing bot keeps
// its role, standing orders, glyph and exact model unless its model changes.
export function buildBotInput(draft: BotDraft, agent?: NavAgent) {
  const explicitSpec = draft.modelSpec?.trim()
  const resolvedModel =
    draft.model === "openrouter"
      ? normalizeOpenRouterSpec(explicitSpec || botModelSpec("openrouter"))
      : explicitSpec ||
        (agent && botModelOf(agent.model) === draft.model && agent.model) ||
        botModelSpec(draft.model)
  const effort =
    draft.effort ?? (isEffortLevel(agent?.effort) ? agent.effort : DEFAULT_EFFORT)
  return {
    name: draft.name.trim(),
    role: agent?.role || DEFAULT_BOT_ROLE,
    instructions: agent?.instructions ?? "",
    model: resolvedModel,
    effort,
    glyph: agent?.glyph ?? nanoid(10),
    voice: draft.voice,
    avatarUrl: draft.avatarUrl,
    // Claude bots only; non-Claude bots keep whatever they had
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
const DROPDOWN =
  "gh-field gh-dropdown h-10 data-[size=default]:h-10 w-full border-0 bg-[#1A1A1D] text-[#F2F2F3] hover:bg-[#272729] dark:bg-[#1A1A1D] dark:hover:bg-[#272729]"
const SELECT_CONTENT = "border border-[#272729] bg-[#1A1A1D] text-[#F2F2F3]"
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
    avatarUrl || name.trim() ? botAvatarSource({ name, glyph, avatarUrl }) : null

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
          "relative grid size-16 place-items-center rounded-[16px] text-[#9A9AA0] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2F2F3]",
          source
            ? "bg-[#272729] text-[#F2F2F3]"
            : "bg-[#1A1A1D] shadow-[inset_0_0_0_1.5px_#272729] hover:bg-[#272729]"
        )}
      >
        {uploading ? (
          <Spinner className="size-4" />
        ) : source ? (
          <BotProfileAvatar
            name={name}
            glyph={glyph}
            avatarUrl={avatarUrl}
            className="size-full rounded-[16px] bg-transparent text-[24px] text-[#F2F2F3]"
          />
        ) : (
          <PlusIcon aria-hidden className="size-4" />
        )}
        {source && !uploading && (
          <span className="absolute -right-1.5 -bottom-1.5 grid size-[22px] place-items-center rounded-full bg-[#3D3D3F] text-[#F2F2F3] ring-2 ring-[#141416]">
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
      <span className="gh-label">PNG or JPG · or preset</span>
      <RoomIconPicker value={avatarUrl ?? ""} onChange={onChange} size="sm" />
    </div>
  )
}

/* ───────────────────────────── form ─────────────────────────────── */

function BotForm({ agent }: { agent?: NavAgent }) {
  const router = useRouter()
  const { closeDialog, status } = useWorkspace()
  const initialProvider = botModelOf(agent?.model)
  const initialSpec = initialBotModelSpec(agent)
  const openRouterPresets = React.useMemo(() => botModelChoices("openrouter"), [])
  const initialIsCustomOpenRouter =
    initialProvider === "openrouter" &&
    !openRouterPresets.some(
      (item) => item.spec.toLowerCase() === initialSpec.toLowerCase()
    )

  const [draft, setDraft] = React.useState<BotDraft>(() => ({
    name: agent?.name ?? "",
    model: initialProvider,
    modelSpec: initialSpec,
    effort: isEffortLevel(agent?.effort) ? agent.effort : DEFAULT_EFFORT,
    voice: agent?.voice ?? BOT_VOICES[0],
    avatarUrl: agent?.avatarUrl ?? null,
    permissionMode: agent?.permissionMode ?? DEFAULT_BOT_PERMISSION_MODE,
  }))
  const [customOpenRouter, setCustomOpenRouter] = React.useState<boolean>(
    initialIsCustomOpenRouter
  )
  const [customOpenRouterId, setCustomOpenRouterId] = React.useState<string>(
    initialIsCustomOpenRouter ? initialSpec.replace(/^openrouter\//i, "") : ""
  )
  const [saving, setSaving] = React.useState(false)
  const set = <K extends keyof BotDraft>(key: K, value: BotDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }))

  const activeModelSpec =
    draft.model === "openrouter" && customOpenRouter
      ? normalizeOpenRouterSpec(customOpenRouterId)
      : (draft.modelSpec ?? botModelSpec(draft.model))

  const valid = canSubmitBot(draft.name, activeModelSpec)

  const handleProviderChange = (next: BotModelId) => {
    const nextSpec = botModelSpec(next)
    setCustomOpenRouter(false)
    setCustomOpenRouterId("")
    setDraft((current) => ({
      ...current,
      model: next,
      modelSpec: nextSpec,
    }))
  }

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid || saving) return
    setSaving(true)
    try {
      const values = buildBotInput({ ...draft, modelSpec: activeModelSpec }, agent)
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

  const baseChoices = botModelChoices(draft.model)
  const modelChoices =
    draft.model === "openrouter"
      ? [...baseChoices, { spec: OPENROUTER_CUSTOM_VALUE, label: "Custom model ID…" }]
      : baseChoices.some(
            (choice) => choice.spec.toLowerCase() === activeModelSpec.toLowerCase()
          )
        ? baseChoices
        : [
            {
              spec: activeModelSpec,
              label:
                draft.model === "google"
                  ? formatGoogleModelLabel(activeModelSpec.replace(/^google\//i, ""))
                  : activeModelSpec.slice(activeModelSpec.indexOf("/") + 1),
            },
            ...baseChoices,
          ]

  const selectedModelValue =
    draft.model === "openrouter" && customOpenRouter
      ? OPENROUTER_CUSTOM_VALUE
      : activeModelSpec

  const voices: readonly string[] = BOT_VOICES.includes(
    draft.voice as (typeof BOT_VOICES)[number]
  )
    ? BOT_VOICES
    : [draft.voice, ...BOT_VOICES]

  const missingApiKey =
    (draft.model === "google" && !status.providers.includes("google")) ||
    (draft.model === "openrouter" && !status.providers.includes("openrouter"))

  const showEffort = supportsEffort(draft.model)

  return (
    <form onSubmit={onSubmit} className="gh flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <DialogTitle className="text-[20px] leading-[26px] font-medium tracking-[-0.01em] text-[#F2F2F3]">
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
          className="gh-field bg-[#1A1A1D] text-center text-[#F2F2F3] placeholder:text-[#9A9AA0]"
        />
      </label>

      {/* Provider and Model: matching Ghost Dropdown fields, side by side */}
      <div className="grid grid-cols-2 gap-3">
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="gh-label">Provider</span>
          <Select
            value={draft.model}
            items={BOT_MODEL_OPTIONS.map((option) => ({
              value: option.id,
              label: option.label,
            }))}
            onValueChange={(next) => {
              if (next !== null) handleProviderChange(next as BotModelId)
            }}
          >
            <SelectTrigger aria-label="Provider" className={DROPDOWN}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} className={SELECT_CONTENT}>
              {BOT_MODEL_OPTIONS.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>

        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="gh-label">Model</span>
          <Select
            value={selectedModelValue}
            items={modelChoices.map((choice) => ({
              value: choice.spec,
              label: choice.label,
            }))}
            onValueChange={(next) => {
              if (next === null) return
              if (draft.model === "openrouter" && next === OPENROUTER_CUSTOM_VALUE) {
                setCustomOpenRouter(true)
                return
              }
              setCustomOpenRouter(false)
              set("modelSpec", next)
            }}
          >
            <SelectTrigger aria-label="Model" className={DROPDOWN}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} className={SELECT_CONTENT}>
              {modelChoices.map((choice) => (
                <SelectItem key={choice.spec} value={choice.spec}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>

      {draft.model === "openrouter" && customOpenRouter && (
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="gh-label">OpenRouter model ID</span>
          <input
            aria-label="OpenRouter model ID"
            value={customOpenRouterId}
            autoComplete="off"
            spellCheck={false}
            placeholder="anthropic/claude-sonnet-4.5"
            onChange={(event) => setCustomOpenRouterId(event.target.value)}
            className="gh-field bg-[#1A1A1D] text-[#F2F2F3] placeholder:text-[#9A9AA0]"
          />
        </label>
      )}

      {missingApiKey && (
        <p className="m-0 text-[12px] text-[#9A9AA0]">
          Add your {draft.model === "google" ? "Google Gemini" : "OpenRouter"} API key in
          Settings → Usage.
        </p>
      )}

      {/* Effort (CLI harnesses) and Voice */}
      <div className={cn("grid gap-3", showEffort ? "grid-cols-2" : "grid-cols-1")}>
        {showEffort && (
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="gh-label">Effort</span>
            <Select
              value={draft.effort ?? DEFAULT_EFFORT}
              items={EFFORT_OPTIONS.map((option) => ({
                value: option.id,
                label: option.label,
              }))}
              onValueChange={(next) => {
                if (next !== null) set("effort", next as EffortLevel)
              }}
            >
              <SelectTrigger aria-label="Effort" className={DROPDOWN}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} className={SELECT_CONTENT}>
                {EFFORT_OPTIONS.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        )}

        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="gh-label">Voice</span>
          <Select
            value={draft.voice}
            items={voices.map((voice) => ({ value: voice, label: voice }))}
            onValueChange={(next) => {
              if (next !== null) set("voice", next)
            }}
          >
            <SelectTrigger aria-label="Voice" className={DROPDOWN}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} className={SELECT_CONTENT}>
              {voices.map((voice) => (
                <SelectItem key={voice} value={voice}>
                  {voice}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>

      {draft.model === "claude" && (
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="gh-label">Permissions</span>
          <Select
            value={draft.permissionMode}
            items={BOT_PERMISSION_OPTIONS.map((option) => ({
              value: option.id,
              label: option.label,
            }))}
            onValueChange={(next) => {
              if (next !== null) set("permissionMode", next as ClaudePermissionMode)
            }}
          >
            <SelectTrigger aria-label="Permissions" className={DROPDOWN}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} className={SELECT_CONTENT}>
              {BOT_PERMISSION_OPTIONS.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      )}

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
              "bg-[#272729] text-[#F2F2F3] hover:bg-[#303034] active:bg-[#3D3D3F]"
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
              "bg-[#F2F2F3] font-medium text-[#0E0E10] hover:bg-white active:bg-[#C8C8CC]"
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
        className="max-h-[min(92svh,800px)] gap-0 overflow-y-auto rounded-[var(--radius-xl)] bg-[#141416] p-6 text-[#F2F2F3] shadow-[var(--shadow-pop)] ring-0 sm:max-w-[520px]"
      >
        {state && <BotForm key={state.agent?.id ?? "new"} agent={state.agent} />}
      </DialogContent>
    </Dialog>
  )
}

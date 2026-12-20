"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Trash2Icon } from "lucide-react"

import {
  copyLocalApiToken,
  regenerateLocalApiToken,
  type LocalApiTokenView,
} from "@/actions/local-api-token"
import {
  addMemory,
  addSharedMemory,
  deleteMemory,
  deleteSharedMemory,
  listMemories,
  listSharedMemory,
} from "@/actions/memory"
import {
  saveSettings,
  type CallLanguageOption,
  type GhostLanguageOption,
  type GhostSettings,
  type GhostVoiceOption,
  type SttModelOption,
  type SttProviderOption,
} from "@/actions/settings"
import { clearAllThreads } from "@/actions/threads"
import { Confirm } from "@/components/confirm"
import { BotProfileAvatar } from "@/components/glyph"
import { ChatRelayPanel } from "@/components/settings/chat-relay-panel"
import { CodingAgentsSection } from "@/components/settings/coding-agents"
import { Card } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { useWorkspace } from "@/components/workspace/context"
import { useMacElectron } from "@/components/workspace/sidebar"
import type { HarnessSimulationMode } from "@/lib/harnesses/models"
import { cn } from "@/lib/utils"
import {
  STT_OPTION_LABELS,
  sttOptionLabel,
  sttPresetFromLabel,
  type SttOptionLabel,
} from "@/lib/voice/cloud-stt"
import type { SettingsData } from "@/queries/workspace"

/* ──────────────────────────── constants ─────────────────────────── */

export const SETTINGS_SECTIONS = [
  { id: "general", label: "General" },
  { id: "bots", label: "Bots" },
  { id: "voice", label: "Voice" },
  { id: "music", label: "Music" },
  { id: "usage", label: "Usage" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "about", label: "About" },
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"]

export const GHOST_LANGUAGES: readonly GhostLanguageOption[] = ["English", "Russian"]
export const VOICE_OPTIONS: readonly GhostVoiceOption[] = [
  "Female · English",
  "Female · Russian",
  "Male · English",
  "Male · Russian",
]
export const CALL_LANGUAGE_OPTIONS: readonly CallLanguageOption[] = [
  "Auto",
  "English",
  "Russian",
  "Ukrainian",
]
export const STT_PROVIDER_OPTIONS: readonly SttOptionLabel[] = STT_OPTION_LABELS

export const GHOST_SHORTCUTS: ReadonlyArray<{
  label: string
  description: string
  keys: string
}> = [
  {
    label: "Command palette",
    description: "Jump to any bot, thread, or setting.",
    keys: "⌘ K",
  },
  {
    label: "Send message",
    description: "Send the current prompt in chat.",
    keys: "Return",
  },
  {
    label: "New line",
    description: "Insert a line break while typing.",
    keys: "Shift + Return",
  },
  {
    label: "New bot",
    description: "Open the new bot modal.",
    keys: "⌘ N",
  },
  {
    label: "Open settings",
    description: "Open the full-page Ghost settings.",
    keys: "⌘ ,",
  },
  {
    label: "Toggle right panel",
    description: "Show or hide Activity and Files.",
    keys: "⌘ .",
  },
]

type MemoryRow = {
  id: string
  content: string
  createdAt: Date | string | number
}

/* ─────────────────────────── primitives ─────────────────────────── */

const ACTION_BTN =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[8px] bg-[#272729] px-3 text-[12px] text-[#F2F2F3] transition-colors hover:bg-[#303034] active:bg-[#3D3D3F] disabled:cursor-default disabled:opacity-40"

const INPUT_CLASS =
  "h-8 min-w-0 flex-1 rounded-[8px] bg-[#272729] px-3 text-[12px] text-[#F2F2F3] outline-none placeholder:text-[#9A9AA0] hover:bg-[#303034] focus:shadow-[0_0_0_1.5px_#9A9AA0]"

function SettingsGroup({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section aria-label={title} className="flex flex-col">
      <h2 className="m-0 flex min-h-[32px] items-center text-[12px] font-normal text-[#9A9AA0]">
        {title}
      </h2>
      <Card className="gap-[2px] rounded-[16px] bg-transparent py-0 text-[13px] text-inherit ring-0">
        {children}
      </Card>
    </section>
  )
}

function SettingsRow({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex min-h-[56px] items-center justify-between gap-4 bg-[#1A1A1D] px-4 py-[10px]">
      <span className="flex min-w-0 flex-col">
        <span className="text-[13px] font-medium text-[#F2F2F3]">{title}</span>
        {subtitle && <span className="text-[12px] text-[#9A9AA0]">{subtitle}</span>}
      </span>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}

function SettingsToggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <Switch
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onChange}
      className="h-[22px] w-[36px] data-checked:bg-[#F2F2F3] data-unchecked:bg-[#303034] hover:data-unchecked:bg-[#3D3D3F] data-[size=default]:h-[22px] data-[size=default]:w-[36px] dark:data-unchecked:bg-[#303034]"
    />
  )
}

function SettingsDropdown<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string
  value: T
  options: readonly T[]
  disabled?: boolean
  onChange: (next: T) => void
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      items={options.map((option) => ({ value: option, label: option }))}
      onValueChange={(next) => {
        if (next !== null) onChange(next as T)
      }}
    >
      <SelectTrigger
        aria-label={`${label}: ${value}`}
        className="h-8 shrink-0 cursor-pointer rounded-[8px] border-0 bg-[#272729] px-3 text-[12px] text-[#F2F2F3] hover:bg-[#303034] dark:bg-[#272729] dark:hover:bg-[#303034]"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {options.map((option) => (
          <SelectItem key={option} value={option} className="text-[12px]">
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

// Lets scripts on this Mac call the issues API (lib/local-api-token.ts).
// Only the masked token is in the page; Copy fetches the real one on demand.
function LocalApiTokenRow({ initial }: { initial: LocalApiTokenView }) {
  const [prevInitial, setPrevInitial] = React.useState(initial)
  const [view, setView] = React.useState(initial)
  const [copied, setCopied] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  if (initial !== prevInitial) {
    setPrevInitial(initial)
    setView(initial)
  }

  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(await copyLocalApiToken())
      setCopied(true)
    } catch {
      toast.add({ type: "error", title: "Couldn't copy the token" })
    }
  }

  const regenerate = async () => {
    setBusy(true)
    try {
      setView(await regenerateLocalApiToken())
      setCopied(false)
      toast.add({
        type: "success",
        title: "New token made",
        description: "The old one no longer works.",
      })
    } catch {
      toast.add({ type: "error", title: "Couldn't make a new token" })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsRow title="Local API token" subtitle={view.path}>
      <code
        aria-label="Local API token (masked)"
        className="font-mono text-[12px] text-[#9A9AA0]"
      >
        {view.masked}
      </code>
      <button type="button" className={ACTION_BTN} onClick={() => void copy()}>
        {copied ? "Copied" : "Copy"}
      </button>
      <Confirm
        trigger={
          <button type="button" className={ACTION_BTN} disabled={busy}>
            {busy && <Spinner className="size-3" />}
            Regenerate
          </button>
        }
        title="Make a new local API token?"
        description="Scripts using the current token stop working until they read the new one."
        action="Regenerate"
        onConfirm={regenerate}
      />
    </SettingsRow>
  )
}

/* ──────────────────────────── sections ──────────────────────────── */

function GeneralSection({
  ghost,
  apiToken,
  simulateHarnesses,
  onUpdate,
  savingKey,
}: {
  ghost: GhostSettings
  apiToken: LocalApiTokenView
  simulateHarnesses: HarnessSimulationMode | null
  onUpdate: (patch: Record<string, string | null>, message?: string) => Promise<boolean>
  savingKey: string | null
}) {
  const router = useRouter()
  const [clearing, setClearing] = React.useState(false)

  const handleToggle = (key: string, next: boolean) => {
    void onUpdate({ [key]: next ? "on" : "off" })
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup title="App">
        <SettingsRow title="Open Ghost at login">
          <SettingsToggle
            label="Open Ghost at login"
            checked={ghost.general.openAtLogin}
            disabled={savingKey === "ghost.open_at_login"}
            onChange={(next) => handleToggle("ghost.open_at_login", next)}
          />
        </SettingsRow>
        <SettingsRow title="Language">
          <SettingsDropdown
            label="Language"
            value={ghost.general.language}
            options={GHOST_LANGUAGES}
            disabled={savingKey === "ghost.language"}
            onChange={(next) => void onUpdate({ "ghost.language": next })}
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Chat">
        <SettingsRow
          title="Return sends the message"
          subtitle="Shift + Return adds a new line."
        >
          <SettingsToggle
            label="Return sends the message"
            checked={ghost.general.returnSends}
            disabled={savingKey === "ghost.return_sends"}
            onChange={(next) => handleToggle("ghost.return_sends", next)}
          />
        </SettingsRow>
        <SettingsRow
          title="Show the to-do list"
          subtitle="See the bot's plan while it works."
        >
          <SettingsToggle
            label="Show the to-do list"
            checked={ghost.general.showTodoList}
            disabled={savingKey === "ghost.show_todo_list"}
            onChange={(next) => handleToggle("ghost.show_todo_list", next)}
          />
        </SettingsRow>
        <SettingsRow
          title="Compact the context automatically"
          subtitle="When it is nearly full."
        >
          <SettingsToggle
            label="Compact the context automatically"
            checked={ghost.general.autoCompact}
            disabled={savingKey === "ghost.auto_compact"}
            onChange={(next) => handleToggle("ghost.auto_compact", next)}
          />
        </SettingsRow>
      </SettingsGroup>

      <CodingAgentsSection simulateHarnesses={simulateHarnesses} />

      <SettingsGroup title="Connections">
        <SpotifyConnectionRow initialConnected={ghost.music.spotifyConnected} />
        <LocalApiTokenRow initial={apiToken} />
      </SettingsGroup>

      <ChatRelayPanel />

      <SettingsGroup title="Data">
        <SettingsRow
          title="Clear all threads"
          subtitle="Deletes every conversation with every bot. This cannot be undone."
        >
          <Confirm
            trigger={
              <button type="button" disabled={clearing} className={ACTION_BTN}>
                {clearing && <Spinner className="size-3" />}
                Clear
              </button>
            }
            title="Clear all threads?"
            description="Every conversation with every bot is deleted. Bots and their memory stay."
            action="Clear all threads"
            onConfirm={async () => {
              setClearing(true)
              try {
                const { removed } = await clearAllThreads()
                toast.add({
                  type: "success",
                  title:
                    removed === 1 ? "Cleared 1 thread" : `Cleared ${removed} threads`,
                })
                router.refresh()
              } catch (err) {
                toast.add({
                  type: "error",
                  title: "Couldn't clear threads",
                  description: err instanceof Error ? err.message : undefined,
                })
              } finally {
                setClearing(false)
              }
            }}
          />
        </SettingsRow>
      </SettingsGroup>
    </div>
  )
}

function BotsSection() {
  const { nav, openAgentDialog } = useWorkspace()
  const [selectedBotId, setSelectedBotId] = React.useState<string>(
    nav.agents[0]?.id ?? ""
  )
  const [sharedMemories, setSharedMemories] = React.useState<MemoryRow[]>([])
  const [botMemories, setBotMemories] = React.useState<MemoryRow[]>([])
  const [sharedDraft, setSharedDraft] = React.useState("")
  const [botDraft, setBotDraft] = React.useState("")
  const [loadingMemory, setLoadingMemory] = React.useState(true)
  const [savingShared, setSavingShared] = React.useState(false)
  const [savingBot, setSavingBot] = React.useState(false)

  const activeBotId = nav.agents.some((a) => a.id === selectedBotId)
    ? selectedBotId
    : (nav.agents[0]?.id ?? "")

  React.useEffect(() => {
    let cancelled = false
    async function loadShared() {
      try {
        const rows = await listSharedMemory()
        if (!cancelled) setSharedMemories(rows)
      } catch {
        // Ignore transient load error
      } finally {
        if (!cancelled) setLoadingMemory(false)
      }
    }
    void loadShared()
    return () => {
      cancelled = true
    }
  }, [])

  React.useEffect(() => {
    if (!activeBotId) return
    let cancelled = false
    async function loadBot() {
      try {
        const rows = await listMemories(activeBotId)
        if (!cancelled) setBotMemories(rows)
      } catch {
        // Ignore transient load error
      }
    }
    void loadBot()
    return () => {
      cancelled = true
    }
  }, [activeBotId])

  const displayedBotMemories = activeBotId ? botMemories : []

  const handleAddShared = async (e: React.FormEvent) => {
    e.preventDefault()
    const content = sharedDraft.trim()
    if (!content || savingShared) return
    setSavingShared(true)
    try {
      const updated = await addSharedMemory(content)
      setSharedMemories(updated)
      setSharedDraft("")
    } catch (err) {
      toast.add({
        type: "error",
        title: "Couldn't save shared memory",
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setSavingShared(false)
    }
  }

  const handleAddBot = async (e: React.FormEvent) => {
    e.preventDefault()
    const content = botDraft.trim()
    if (!activeBotId || !content || savingBot) return
    setSavingBot(true)
    try {
      const updated = await addMemory(activeBotId, content)
      setBotMemories(updated)
      setBotDraft("")
    } catch (err) {
      toast.add({
        type: "error",
        title: "Couldn't save bot memory",
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setSavingBot(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup title="Your bots">
        {nav.agents.length === 0 ? (
          <SettingsRow
            title="No bots yet"
            subtitle="Create your first bot to start chatting."
          >
            <button
              type="button"
              className={ACTION_BTN}
              onClick={() => openAgentDialog()}
            >
              New bot
            </button>
          </SettingsRow>
        ) : (
          <>
            {nav.agents.map((agent) => (
              <div
                key={agent.id}
                role="button"
                tabIndex={0}
                onClick={() => openAgentDialog({ agent })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    openAgentDialog({ agent })
                  }
                }}
                className="flex min-h-[56px] cursor-pointer items-center justify-between gap-4 bg-[#1A1A1D] px-4 py-[10px] transition-colors hover:bg-[#222226]"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <BotProfileAvatar
                    name={agent.name}
                    glyph={agent.glyph}
                    avatarUrl={agent.avatarUrl}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[13px] font-medium text-[#F2F2F3]">
                      {agent.name}
                    </span>
                    <span className="truncate text-[12px] text-[#9A9AA0]">
                      {agent.role || "Personal assistant"} · {agent.voice}
                    </span>
                  </span>
                </span>
                <span className="text-[12px] text-[#9A9AA0]">Edit</span>
              </div>
            ))}
            <SettingsRow title="Create another bot">
              <button
                type="button"
                className={ACTION_BTN}
                onClick={() => openAgentDialog()}
              >
                New bot
              </button>
            </SettingsRow>
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title="Ghost-shared memory">
        <div className="flex flex-col gap-3 bg-[#1A1A1D] px-4 py-3">
          <p className="m-0 text-[12px] text-[#9A9AA0]">
            Shared notes seen by every bot in Ghost.
          </p>
          <form onSubmit={handleAddShared} className="flex items-center gap-2">
            <input
              value={sharedDraft}
              onChange={(e) => setSharedDraft(e.target.value)}
              placeholder="Add a note for all bots"
              aria-label="Add shared memory"
              className={INPUT_CLASS}
            />
            <button
              type="submit"
              disabled={!sharedDraft.trim() || savingShared}
              className={ACTION_BTN}
            >
              {savingShared && <Spinner className="size-3" />}
              Add
            </button>
          </form>
        </div>
        {loadingMemory ? (
          <div className="flex min-h-[56px] items-center justify-center bg-[#1A1A1D] px-4">
            <Spinner className="size-4" />
          </div>
        ) : sharedMemories.length === 0 ? (
          <div className="flex min-h-[56px] items-center bg-[#1A1A1D] px-4 text-[12px] text-[#9A9AA0]">
            No shared memories yet.
          </div>
        ) : (
          sharedMemories.map((item) => (
            <div
              key={item.id}
              className="flex min-h-[48px] items-center justify-between gap-3 bg-[#1A1A1D] px-4 py-2"
            >
              <span className="min-w-0 flex-1 text-[13px] text-[#F2F2F3]">
                {item.content}
              </span>
              <button
                type="button"
                aria-label="Delete shared memory"
                className="gh-icon-btn"
                onClick={async () => {
                  try {
                    const updated = await deleteSharedMemory(item.id)
                    setSharedMemories(updated)
                  } catch (err) {
                    toast.add({
                      type: "error",
                      title: "Couldn't delete shared memory",
                      description: err instanceof Error ? err.message : undefined,
                    })
                  }
                }}
              >
                <Trash2Icon className="size-3.5" />
              </button>
            </div>
          ))
        )}
      </SettingsGroup>

      <SettingsGroup title="Bot-private memory">
        <SettingsRow
          title="Bot"
          subtitle="Private notes seen only by this bot across its threads."
        >
          {nav.agents.length > 0 ? (
            <Select
              value={activeBotId}
              items={nav.agents.map((agent) => ({ value: agent.id, label: agent.name }))}
              onValueChange={(next) => {
                if (next !== null) setSelectedBotId(next)
              }}
            >
              <SelectTrigger
                aria-label="Select bot for private memory"
                className="h-8 shrink-0 cursor-pointer rounded-[8px] border-0 bg-[#272729] px-3 text-[12px] text-[#F2F2F3] hover:bg-[#303034] dark:bg-[#272729] dark:hover:bg-[#303034]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {nav.agents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id} className="text-[12px]">
                    {agent.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="text-[12px] text-[#9A9AA0]">No bots</span>
          )}
        </SettingsRow>
        {activeBotId && (
          <>
            <div className="bg-[#1A1A1D] px-4 py-3">
              <form onSubmit={handleAddBot} className="flex items-center gap-2">
                <input
                  value={botDraft}
                  onChange={(e) => setBotDraft(e.target.value)}
                  placeholder="Add a private note for this bot"
                  aria-label="Add bot-private memory"
                  className={INPUT_CLASS}
                />
                <button
                  type="submit"
                  disabled={!botDraft.trim() || savingBot}
                  className={ACTION_BTN}
                >
                  {savingBot && <Spinner className="size-3" />}
                  Add
                </button>
              </form>
            </div>
            {displayedBotMemories.length === 0 ? (
              <div className="flex min-h-[56px] items-center bg-[#1A1A1D] px-4 text-[12px] text-[#9A9AA0]">
                No private memories for this bot yet.
              </div>
            ) : (
              displayedBotMemories.map((item) => (
                <div
                  key={item.id}
                  className="flex min-h-[48px] items-center justify-between gap-3 bg-[#1A1A1D] px-4 py-2"
                >
                  <span className="min-w-0 flex-1 text-[13px] text-[#F2F2F3]">
                    {item.content}
                  </span>
                  <button
                    type="button"
                    aria-label="Delete bot memory"
                    className="gh-icon-btn"
                    onClick={async () => {
                      try {
                        const updated = await deleteMemory(activeBotId, item.id)
                        setBotMemories(updated)
                      } catch (err) {
                        toast.add({
                          type: "error",
                          title: "Couldn't delete bot memory",
                          description: err instanceof Error ? err.message : undefined,
                        })
                      }
                    }}
                  >
                    <Trash2Icon className="size-3.5" />
                  </button>
                </div>
              ))
            )}
          </>
        )}
      </SettingsGroup>
    </div>
  )
}

function VoiceSection({
  ghost,
  onUpdate,
  savingKey,
}: {
  ghost: GhostSettings
  onUpdate: (patch: Record<string, string | null>, message?: string) => Promise<boolean>
  savingKey: string | null
}) {
  const [apiKey, setApiKey] = React.useState("")
  const [voiceId, setVoiceId] = React.useState(ghost.voice.elevenLabsVoiceId)
  const [groqApiKey, setGroqApiKey] = React.useState("")
  const [openaiApiKey, setOpenaiApiKey] = React.useState("")
  const [xaiApiKey, setXaiApiKey] = React.useState("")

  const selectedStt = sttOptionLabel(ghost.voice.sttProvider, ghost.voice.sttModel)

  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup title="Speech-to-text">
        <SettingsRow
          title="Transcription provider"
          subtitle={
            ghost.voice.sttProvider === "local"
              ? "Runs Whisper Medium locally on this computer."
              : ghost.voice.sttProvider === "xai"
                ? "Streams live speech to xAI Grok for real-time dictation."
                : "Sends recorded speech to your chosen cloud provider."
          }
        >
          <SettingsDropdown
            label="Transcription provider"
            value={selectedStt}
            options={STT_PROVIDER_OPTIONS}
            disabled={savingKey === "ghost.stt_provider"}
            onChange={(next) => {
              const preset = sttPresetFromLabel(next)
              void onUpdate(
                {
                  "ghost.stt_provider": preset.provider,
                  "ghost.stt_model": preset.model,
                },
                "Transcription provider updated"
              )
            }}
          />
        </SettingsRow>

        {ghost.voice.sttProvider === "groq" && (
          <div className="flex flex-col gap-2.5 bg-[#1A1A1D] px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-[13px] font-medium text-[#F2F2F3]">
                  Groq API key
                </span>
                <span className="text-[12px] text-[#9A9AA0]">
                  Used for Groq cloud transcription. Falls back to local Whisper if unset.
                </span>
              </div>
              <span className="text-[12px] text-[#9A9AA0]">
                {ghost.voice.groqApiKey.set
                  ? `Saved (${ghost.voice.groqApiKey.masked})`
                  : "Not set"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label="Groq API key"
                value={groqApiKey}
                onChange={(e) => setGroqApiKey(e.target.value)}
                placeholder={
                  ghost.voice.groqApiKey.masked
                    ? `${ghost.voice.groqApiKey.masked} (leave empty to keep)`
                    : "gsk_..."
                }
                className={INPUT_CLASS}
              />
              <button
                type="button"
                className={ACTION_BTN}
                disabled={!groqApiKey.trim() || savingKey === "groq_api_key"}
                onClick={async () => {
                  if (
                    await onUpdate(
                      { groq_api_key: groqApiKey.trim() },
                      "Groq API key saved"
                    )
                  ) {
                    setGroqApiKey("")
                  }
                }}
              >
                Save
              </button>
              {ghost.voice.groqApiKey.set && (
                <button
                  type="button"
                  className={ACTION_BTN}
                  disabled={savingKey === "groq_api_key"}
                  onClick={() =>
                    void onUpdate({ groq_api_key: null }, "Groq API key cleared")
                  }
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}

        {ghost.voice.sttProvider === "openai" && (
          <div className="flex flex-col gap-2.5 bg-[#1A1A1D] px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-[13px] font-medium text-[#F2F2F3]">
                  OpenAI API key
                </span>
                <span className="text-[12px] text-[#9A9AA0]">
                  Used for OpenAI cloud transcription. Falls back to local Whisper if
                  unset.
                </span>
              </div>
              <span className="text-[12px] text-[#9A9AA0]">
                {ghost.voice.openaiApiKey.set
                  ? `Saved (${ghost.voice.openaiApiKey.masked})`
                  : "Not set"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label="OpenAI API key"
                value={openaiApiKey}
                onChange={(e) => setOpenaiApiKey(e.target.value)}
                placeholder={
                  ghost.voice.openaiApiKey.masked
                    ? `${ghost.voice.openaiApiKey.masked} (leave empty to keep)`
                    : "sk-..."
                }
                className={INPUT_CLASS}
              />
              <button
                type="button"
                className={ACTION_BTN}
                disabled={!openaiApiKey.trim() || savingKey === "openai_api_key"}
                onClick={async () => {
                  if (
                    await onUpdate(
                      { openai_api_key: openaiApiKey.trim() },
                      "OpenAI API key saved"
                    )
                  ) {
                    setOpenaiApiKey("")
                  }
                }}
              >
                Save
              </button>
              {ghost.voice.openaiApiKey.set && (
                <button
                  type="button"
                  className={ACTION_BTN}
                  disabled={savingKey === "openai_api_key"}
                  onClick={() =>
                    void onUpdate({ openai_api_key: null }, "OpenAI API key cleared")
                  }
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}

        {ghost.voice.sttProvider === "xai" && (
          <div className="flex flex-col gap-2.5 bg-[#1A1A1D] px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-[13px] font-medium text-[#F2F2F3]">
                  xAI API key
                </span>
                <span className="text-[12px] text-[#9A9AA0]">
                  Used for Grok Streaming dictation and xAI cloud transcription. Falls
                  back to local Whisper if unset.
                </span>
              </div>
              <span className="text-[12px] text-[#9A9AA0]">
                {ghost.voice.xaiApiKey.set
                  ? `Saved (${ghost.voice.xaiApiKey.masked})`
                  : "Not set"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label="xAI API key"
                value={xaiApiKey}
                onChange={(e) => setXaiApiKey(e.target.value)}
                placeholder={
                  ghost.voice.xaiApiKey.masked
                    ? `${ghost.voice.xaiApiKey.masked} (leave empty to keep)`
                    : "xai-..."
                }
                className={INPUT_CLASS}
              />
              <button
                type="button"
                className={ACTION_BTN}
                disabled={!xaiApiKey.trim() || savingKey === "xai_api_key"}
                onClick={async () => {
                  if (
                    await onUpdate({ xai_api_key: xaiApiKey.trim() }, "xAI API key saved")
                  ) {
                    setXaiApiKey("")
                  }
                }}
              >
                Save
              </button>
              {ghost.voice.xaiApiKey.set && (
                <button
                  type="button"
                  className={ACTION_BTN}
                  disabled={savingKey === "xai_api_key"}
                  onClick={() =>
                    void onUpdate({ xai_api_key: null }, "xAI API key cleared")
                  }
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}

        <SettingsRow
          title="Call language"
          subtitle="Language used for dictation and live voice calls."
        >
          <SettingsDropdown
            label="Call language"
            value={ghost.voice.callLanguage}
            options={CALL_LANGUAGE_OPTIONS}
            disabled={savingKey === "ghost.call_language"}
            onChange={(next) =>
              void onUpdate({ "ghost.call_language": next }, "Call language updated")
            }
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="ElevenLabs">
        <div className="flex flex-col gap-2.5 bg-[#1A1A1D] px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#F2F2F3]">
              ElevenLabs API key
            </span>
            <span className="text-[12px] text-[#9A9AA0]">
              {ghost.voice.elevenLabsApiKey.set
                ? `Saved (${ghost.voice.elevenLabsApiKey.masked})`
                : "Not set"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label="ElevenLabs API key"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                ghost.voice.elevenLabsApiKey.masked
                  ? `${ghost.voice.elevenLabsApiKey.masked} (leave empty to keep)`
                  : "sk_..."
              }
              className={INPUT_CLASS}
            />
            <button
              type="button"
              className={ACTION_BTN}
              disabled={!apiKey.trim() || savingKey === "elevenlabs_api_key"}
              onClick={async () => {
                if (
                  await onUpdate(
                    { elevenlabs_api_key: apiKey.trim() },
                    "ElevenLabs API key saved"
                  )
                ) {
                  setApiKey("")
                }
              }}
            >
              Save
            </button>
            {ghost.voice.elevenLabsApiKey.set && (
              <button
                type="button"
                className={ACTION_BTN}
                disabled={savingKey === "elevenlabs_api_key"}
                onClick={() =>
                  void onUpdate(
                    { elevenlabs_api_key: null },
                    "ElevenLabs API key cleared"
                  )
                }
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <SettingsRow title="Default voice">
          <SettingsDropdown
            label="Default voice"
            value={ghost.voice.defaultVoice}
            options={VOICE_OPTIONS}
            disabled={savingKey === "ghost.default_voice"}
            onChange={(next) =>
              void onUpdate({ "ghost.default_voice": next }, "Default voice updated")
            }
          />
        </SettingsRow>

        <div className="flex flex-col gap-2.5 bg-[#1A1A1D] px-4 py-3">
          <div className="flex flex-col">
            <span className="text-[13px] font-medium text-[#F2F2F3]">
              Custom ElevenLabs voice ID
            </span>
            <span className="text-[12px] text-[#9A9AA0]">
              Optional override for your own cloned or library voice.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              aria-label="Custom ElevenLabs voice ID"
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              placeholder="21m00Tcm4TlvDq8ikWAM"
              className={INPUT_CLASS}
            />
            <button
              type="button"
              className={ACTION_BTN}
              disabled={savingKey === "elevenlabs_voice_id"}
              onClick={() =>
                void onUpdate(
                  { elevenlabs_voice_id: voiceId.trim() || null },
                  "Custom voice ID saved"
                )
              }
            >
              Save
            </button>
          </div>
        </div>
      </SettingsGroup>
    </div>
  )
}

// Spotify Connect / Disconnect, shared by General → Connections and Music.
// Connect starts the PKCE flow at /api/spotify/auth; Disconnect clears tokens.
function SpotifyConnectionRow({ initialConnected }: { initialConnected: boolean }) {
  const router = useRouter()
  const [connected, setConnected] = React.useState(initialConnected)
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    fetch("/api/spotify/state", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { connected?: boolean } | null) => {
        if (!cancelled && body) setConnected(!!body.connected)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const connect = async () => {
    setBusy(true)
    try {
      const res = await fetch("/api/spotify/auth", { cache: "no-store" })
      const body = (await res.json().catch(() => ({}))) as {
        url?: string
        error?: string
      }
      if (!res.ok || !body.url)
        throw new Error(body.error || "Couldn't start Spotify sign-in")
      window.location.assign(body.url)
    } catch (error) {
      setBusy(false)
      toast.add({
        type: "error",
        title: "Couldn't connect Spotify",
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const disconnect = async () => {
    setBusy(true)
    try {
      const res = await fetch("/api/spotify/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      })
      if (!res.ok) throw new Error("Couldn't disconnect Spotify")
      setConnected(false)
      toast.add({ type: "success", title: "Spotify disconnected" })
      router.refresh()
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't disconnect Spotify",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsRow title="Spotify" subtitle={connected ? "Connected" : "Not connected"}>
      <button
        type="button"
        className={ACTION_BTN}
        disabled={busy}
        onClick={() => void (connected ? disconnect() : connect())}
      >
        {busy && <Spinner className="size-3" />}
        {connected ? "Disconnect" : "Connect"}
      </button>
    </SettingsRow>
  )
}

function MusicSection({
  ghost,
  onUpdate,
  savingKey,
}: {
  ghost: GhostSettings
  onUpdate: (patch: Record<string, string | null>, message?: string) => Promise<boolean>
  savingKey: string | null
}) {
  const [clientId, setClientId] = React.useState(ghost.music.spotifyClientId)

  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup title="Spotify">
        <div className="flex flex-col gap-2.5 bg-[#1A1A1D] px-4 py-3">
          <div className="flex flex-col">
            <span className="text-[13px] font-medium text-[#F2F2F3]">
              Spotify Client ID
            </span>
            <span className="text-[12px] text-[#9A9AA0]">
              Used for PKCE OAuth with the Ghost sidebar player.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              aria-label="Spotify Client ID"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="Enter Spotify Client ID"
              className={INPUT_CLASS}
            />
            <button
              type="button"
              className={ACTION_BTN}
              disabled={savingKey === "spotify_client_id"}
              onClick={() =>
                void onUpdate(
                  { spotify_client_id: clientId.trim() || null },
                  "Spotify Client ID saved"
                )
              }
            >
              Save
            </button>
          </div>
        </div>

        <SpotifyConnectionRow initialConnected={ghost.music.spotifyConnected} />
      </SettingsGroup>
    </div>
  )
}

function UsageSection({
  data,
  ghost,
  onUpdate,
  savingKey,
}: {
  data: SettingsData
  ghost: GhostSettings
  onUpdate: (patch: Record<string, string | null>, message?: string) => Promise<boolean>
  savingKey: string | null
}) {
  const { openPlansDialog } = useWorkspace()
  const [googleApiKey, setGoogleApiKey] = React.useState("")
  const [openRouterApiKey, setOpenRouterApiKey] = React.useState("")

  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup title="Providers">
        <div className="flex flex-col gap-2.5 bg-[#1A1A1D] px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-col">
              <span className="text-[13px] font-medium text-[#F2F2F3]">
                Google Gemini API key
              </span>
              <span className="text-[12px] text-[#9A9AA0]">
                Used for direct Gemini API models. Falls back to
                GOOGLE_GENERATIVE_AI_API_KEY or GEMINI_API_KEY.
              </span>
            </div>
            <span className="shrink-0 text-[12px] text-[#9A9AA0]">
              {ghost.usage.googleApiKey.set
                ? `Saved (${ghost.usage.googleApiKey.masked})`
                : "Not set"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label="Google Gemini API key"
              value={googleApiKey}
              onChange={(e) => setGoogleApiKey(e.target.value)}
              placeholder={
                ghost.usage.googleApiKey.masked
                  ? `${ghost.usage.googleApiKey.masked} (leave empty to keep)`
                  : "AIza..."
              }
              className={INPUT_CLASS}
            />
            <button
              type="button"
              className={ACTION_BTN}
              disabled={!googleApiKey.trim() || savingKey === "google_api_key"}
              onClick={async () => {
                if (
                  await onUpdate(
                    { google_api_key: googleApiKey.trim() },
                    "Google Gemini API key saved"
                  )
                ) {
                  setGoogleApiKey("")
                }
              }}
            >
              Save
            </button>
            {ghost.usage.googleApiKey.set && (
              <button
                type="button"
                className={ACTION_BTN}
                disabled={savingKey === "google_api_key"}
                onClick={() =>
                  void onUpdate({ google_api_key: null }, "Google Gemini API key cleared")
                }
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2.5 bg-[#1A1A1D] px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-col">
              <span className="text-[13px] font-medium text-[#F2F2F3]">
                OpenRouter API key
              </span>
              <span className="text-[12px] text-[#9A9AA0]">
                Used for OpenRouter models. Falls back to OPENROUTER_API_KEY.
              </span>
            </div>
            <span className="shrink-0 text-[12px] text-[#9A9AA0]">
              {ghost.usage.openRouterApiKey.set
                ? `Saved (${ghost.usage.openRouterApiKey.masked})`
                : "Not set"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label="OpenRouter API key"
              value={openRouterApiKey}
              onChange={(e) => setOpenRouterApiKey(e.target.value)}
              placeholder={
                ghost.usage.openRouterApiKey.masked
                  ? `${ghost.usage.openRouterApiKey.masked} (leave empty to keep)`
                  : "sk-or-v1-..."
              }
              className={INPUT_CLASS}
            />
            <button
              type="button"
              className={ACTION_BTN}
              disabled={!openRouterApiKey.trim() || savingKey === "openrouter_api_key"}
              onClick={async () => {
                if (
                  await onUpdate(
                    { openrouter_api_key: openRouterApiKey.trim() },
                    "OpenRouter API key saved"
                  )
                ) {
                  setOpenRouterApiKey("")
                }
              }}
            >
              Save
            </button>
            {ghost.usage.openRouterApiKey.set && (
              <button
                type="button"
                className={ACTION_BTN}
                disabled={savingKey === "openrouter_api_key"}
                onClick={() =>
                  void onUpdate(
                    { openrouter_api_key: null },
                    "OpenRouter API key cleared"
                  )
                }
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="Plan">
        <SettingsRow
          title="Free plan"
          subtitle={`${data.counts.agents} bots · ${data.counts.threads} threads · ${data.counts.messages} messages`}
        >
          <button type="button" className={ACTION_BTN} onClick={() => openPlansDialog()}>
            Manage plan
          </button>
        </SettingsRow>
      </SettingsGroup>
    </div>
  )
}

function ShortcutsSection() {
  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup title="Keyboard shortcuts">
        {GHOST_SHORTCUTS.map((shortcut) => (
          <SettingsRow
            key={shortcut.label}
            title={shortcut.label}
            subtitle={shortcut.description}
          >
            <kbd className="inline-flex h-7 items-center rounded-[6px] bg-[#272729] px-2.5 font-sans text-[12px] text-[#C8C8CC]">
              {shortcut.keys}
            </kbd>
          </SettingsRow>
        ))}
      </SettingsGroup>
    </div>
  )
}

function AboutSection({ data }: { data: SettingsData }) {
  const { status } = useWorkspace()

  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup title="Ghost">
        <SettingsRow title="Version" subtitle="Desktop app for talking to AI bots.">
          <span className="text-[12px] text-[#9A9AA0] tabular-nums">
            v{status.version}
          </span>
        </SettingsRow>
        <SettingsRow
          title="Local database"
          subtitle="All threads, issues, and memories live on this computer."
        >
          <span className="max-w-[280px] truncate font-mono text-[11px] text-[#9A9AA0]">
            {data.dbPath}
          </span>
        </SettingsRow>
        <SettingsRow
          title="Design"
          subtitle="A · Quiet — dark neutral grey, zero blue, local-first."
        >
          <span className="text-[12px] text-[#9A9AA0]">Helvetica Neue</span>
        </SettingsRow>
      </SettingsGroup>
    </div>
  )
}

/* ─────────────────────────── main shell ─────────────────────────── */

export function SettingsForm({
  data,
  ghost: initialGhost,
  apiToken,
  simulateHarnesses = null,
}: {
  data: SettingsData
  ghost: GhostSettings
  apiToken: LocalApiTokenView
  simulateHarnesses?: HarnessSimulationMode | null
}) {
  const router = useRouter()
  const { status } = useWorkspace()
  const [section, setSection] = React.useState<SettingsSectionId>("general")
  const [prevInitial, setPrevInitial] = React.useState<GhostSettings>(initialGhost)
  const [ghost, setGhost] = React.useState<GhostSettings>(initialGhost)
  const [savingKey, setSavingKey] = React.useState<string | null>(null)

  if (initialGhost !== prevInitial) {
    setPrevInitial(initialGhost)
    setGhost(initialGhost)
  }

  const updateSettings = async (
    patch: Record<string, string | null>,
    message?: string
  ): Promise<boolean> => {
    const firstKey = Object.keys(patch)[0] ?? null
    const previous = ghost
    setSavingKey(firstKey)

    // Optimistic state update for toggles and dropdowns
    setGhost((current) => {
      const next = structuredClone(current)
      for (const [key, value] of Object.entries(patch)) {
        if (key === "ghost.open_at_login") next.general.openAtLogin = value === "on"
        else if (key === "ghost.language" && value)
          next.general.language = value as GhostLanguageOption
        else if (key === "ghost.return_sends") next.general.returnSends = value === "on"
        else if (key === "ghost.show_todo_list")
          next.general.showTodoList = value === "on"
        else if (key === "ghost.auto_compact") next.general.autoCompact = value === "on"
        else if (key === "ghost.default_voice" && value)
          next.voice.defaultVoice = value as GhostVoiceOption
        else if (key === "elevenlabs_voice_id") next.voice.elevenLabsVoiceId = value ?? ""
        else if (key === "ghost.call_language" && value)
          next.voice.callLanguage = value as CallLanguageOption
        else if (key === "ghost.stt_provider" && value)
          next.voice.sttProvider = value as SttProviderOption
        else if (key === "ghost.stt_model")
          next.voice.sttModel = (value ?? "") as SttModelOption
        else if (key === "spotify_client_id") next.music.spotifyClientId = value ?? ""
        else if (key === "ghost.spotify_connected")
          next.music.spotifyConnected = value === "on"
      }
      return next
    })

    try {
      await saveSettings(patch)
      if (message) toast.add({ type: "success", title: message })
      router.refresh()
      return true
    } catch (error) {
      setGhost(previous)
      toast.add({
        type: "error",
        title: "Couldn't save setting",
        description: error instanceof Error ? error.message : String(error),
      })
      return false
    } finally {
      setSavingKey(null)
    }
  }

  const macElectron = useMacElectron()
  const activeLabel =
    SETTINGS_SECTIONS.find((item) => item.id === section)?.label ?? "General"

  return (
    <div className="gh fixed inset-0 z-30 flex bg-[#0E0E10] text-[#F2F2F3]">
      <nav
        aria-label="Settings"
        className="flex w-[232px] shrink-0 flex-col gap-6 bg-[#141416] p-3"
      >
        {/* hiddenInset chrome: drag strip, and on macOS Electron clear the
            native traffic lights so they never overlap Back */}
        <div
          className={cn(
            "gh-drag flex h-8 items-center gap-[10px]",
            macElectron && "box-content pt-10"
          )}
        >
          <Link
            href="/"
            aria-label="Back to chat"
            className="flex size-8 items-center justify-center rounded-full bg-[#222226] text-[#F2F2F3] transition-colors hover:bg-[#272729] active:bg-[#303034]"
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M13 8H3M7 4L3 8l4 4" />
            </svg>
          </Link>
          <span className="text-[15px] font-medium text-[#F2F2F3]">Settings</span>
        </div>

        <div className="flex flex-col gap-[2px]">
          {SETTINGS_SECTIONS.map((item) => {
            const active = section === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setSection(item.id)}
                className={cn(
                  "flex h-[36px] items-center rounded-[8px] px-[10px] text-left text-[13px] transition-colors",
                  active
                    ? "bg-[#222226] font-medium text-[#F2F2F3]"
                    : "text-[#C8C8CC] hover:bg-[#1A1A1D] hover:text-[#F2F2F3]"
                )}
              >
                {item.label}
              </button>
            )
          })}
        </div>

        <div className="mt-auto px-2 pb-1">
          <span className="gh-status" data-state={status.ready ? "on" : "off"}>
            {status.ready ? "Connected" : "Not connected"}
          </span>
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="flex h-[56px] shrink-0 items-center px-6">
          <div className="mx-auto w-full max-w-[680px]">
            <h1 className="m-0 text-[20px] font-medium tracking-[-0.01em] text-[#F2F2F3]">
              {activeLabel}
            </h1>
          </div>
        </header>

        <div className="flex flex-1 flex-col items-center px-6 pb-8">
          <div className="w-full max-w-[680px]">
            {section === "general" && (
              <GeneralSection
                ghost={ghost}
                apiToken={apiToken}
                simulateHarnesses={simulateHarnesses}
                onUpdate={updateSettings}
                savingKey={savingKey}
              />
            )}
            {section === "bots" && <BotsSection />}
            {section === "voice" && (
              <VoiceSection
                ghost={ghost}
                onUpdate={updateSettings}
                savingKey={savingKey}
              />
            )}
            {section === "music" && (
              <MusicSection
                ghost={ghost}
                onUpdate={updateSettings}
                savingKey={savingKey}
              />
            )}
            {section === "usage" && (
              <UsageSection
                data={data}
                ghost={ghost}
                onUpdate={updateSettings}
                savingKey={savingKey}
              />
            )}
            {section === "shortcuts" && <ShortcutsSection />}
            {section === "about" && <AboutSection data={data} />}
          </div>
        </div>
      </div>
    </div>
  )
}

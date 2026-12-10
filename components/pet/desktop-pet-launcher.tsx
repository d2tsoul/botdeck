"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { MessageSquareIcon, SparklesIcon } from "lucide-react"

import { DEFAULT_PET_ID, PetStage } from "@/components/pet/pet-stage"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"

export const COMPANION_PET_IDS = ["verdia", "gpt-chan"] as const
export type CompanionPetId = (typeof COMPANION_PET_IDS)[number]

export const PET_VISIBLE_STORAGE_KEY = "botdeck.pet.visible"
export const PET_ACTIVE_STORAGE_KEY = "botdeck.pet.activeId"
export const PET_STATE_CHANGE_EVENT = "botdeck:pet-state"

export type PetDisplayMeta = {
  id: CompanionPetId
  name: string
  subtitle: string
  avatarUrl: string
}

const PET_DISPLAY_META: Record<CompanionPetId, PetDisplayMeta> = {
  verdia: {
    id: "verdia",
    name: "Verdia",
    subtitle: "Emerald forest spirit",
    avatarUrl: "/pets/verdia/avatar.png",
  },
  "gpt-chan": {
    id: "gpt-chan",
    name: "GPT-chan",
    subtitle: "Silver dragon partner",
    avatarUrl: "/pets/gpt-chan/avatar.png",
  },
}

type BotdeckDesktopBridge = {
  isElectron?: boolean
  togglePet?: () => void | boolean | Promise<void | boolean | { visible?: boolean }>
  switchPet?: (petId: string) => void | Promise<unknown>
}

type BrowserPetState = {
  petId: CompanionPetId
  visible: boolean
}

function getDesktopBridge(): BotdeckDesktopBridge | undefined {
  if (typeof window === "undefined") return undefined
  return (window as unknown as { botdeckDesktop?: BotdeckDesktopBridge }).botdeckDesktop
}

function normalizeCompanionPetId(petId: string | null | undefined): CompanionPetId {
  const normalized = petId?.trim().toLowerCase()
  if (normalized === "gpt-chan") return "gpt-chan"
  return DEFAULT_PET_ID
}

export function shouldRenderBrowserFloatingPet(
  isElectron: boolean,
  visible: boolean
): boolean {
  return !isElectron && visible
}

export function getPetDisplayMeta(petId: string): PetDisplayMeta {
  return PET_DISPLAY_META[normalizeCompanionPetId(petId)]
}

let memoryPetState: BrowserPetState = {
  petId: DEFAULT_PET_ID,
  visible: true,
}

function readBrowserPetState(): BrowserPetState {
  if (typeof window === "undefined") {
    return memoryPetState
  }
  try {
    const rawPet = window.localStorage.getItem(PET_ACTIVE_STORAGE_KEY)
    const rawVisible = window.localStorage.getItem(PET_VISIBLE_STORAGE_KEY)
    return {
      petId: rawPet === null ? memoryPetState.petId : normalizeCompanionPetId(rawPet),
      visible: rawVisible === null ? memoryPetState.visible : rawVisible !== "false",
    }
  } catch {
    return memoryPetState
  }
}

function writeBrowserPetState(next: Partial<BrowserPetState>): BrowserPetState {
  const current = readBrowserPetState()
  const merged: BrowserPetState = {
    petId: next.petId ? normalizeCompanionPetId(next.petId) : current.petId,
    visible: typeof next.visible === "boolean" ? next.visible : current.visible,
  }
  memoryPetState = merged
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PET_ACTIVE_STORAGE_KEY, merged.petId)
      window.localStorage.setItem(PET_VISIBLE_STORAGE_KEY, String(merged.visible))
    } catch {
      // Ignore storage quota or private browsing errors.
    }
    window.dispatchEvent(
      new CustomEvent<BrowserPetState>(PET_STATE_CHANGE_EVENT, { detail: merged })
    )
  }
  return merged
}

type BrowserPetSnapshot = BrowserPetState & {
  mounted: boolean
  isElectron: boolean
}

const SERVER_PET_SNAPSHOT: BrowserPetSnapshot = {
  mounted: false,
  isElectron: false,
  petId: DEFAULT_PET_ID,
  visible: true,
}

let cachedClientSnapshot: BrowserPetSnapshot | null = null

function getClientPetSnapshot(): BrowserPetSnapshot {
  const isElectron = Boolean(getDesktopBridge()?.isElectron)
  const { petId, visible } = readBrowserPetState()
  if (
    cachedClientSnapshot &&
    cachedClientSnapshot.isElectron === isElectron &&
    cachedClientSnapshot.petId === petId &&
    cachedClientSnapshot.visible === visible
  ) {
    return cachedClientSnapshot
  }
  cachedClientSnapshot = { mounted: true, isElectron, petId, visible }
  return cachedClientSnapshot
}

function subscribeBrowserPetState(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {}

  const onStorage = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === PET_ACTIVE_STORAGE_KEY ||
      event.key === PET_VISIBLE_STORAGE_KEY
    ) {
      onStoreChange()
    }
  }

  window.addEventListener(PET_STATE_CHANGE_EVENT, onStoreChange)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(PET_STATE_CHANGE_EVENT, onStoreChange)
    window.removeEventListener("storage", onStorage)
  }
}

function useBrowserPetState(): BrowserPetSnapshot {
  return React.useSyncExternalStore(
    subscribeBrowserPetState,
    getClientPetSnapshot,
    () => SERVER_PET_SNAPSHOT
  )
}

export function DesktopPetLauncher({ onNavigate }: { onNavigate?: () => void }) {
  const router = useRouter()
  const { isElectron, petId: activePetId, visible } = useBrowserPetState()
  const [openingChat, setOpeningChat] = React.useState(false)
  const activeMeta = getPetDisplayMeta(activePetId)

  const handleSelectPet = (petId: CompanionPetId) => {
    writeBrowserPetState({ petId })
    const desktop = getDesktopBridge()
    if (desktop?.isElectron) {
      void Promise.resolve(desktop.switchPet?.(petId)).catch(() => {})
    }
  }

  const handleOpenChat = async () => {
    if (openingChat) return
    setOpeningChat(true)
    try {
      const res = await fetch("/api/pets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ensure_bot", petId: activePetId }),
      })
      if (!res.ok) {
        throw new Error(`Request failed (${res.status})`)
      }
      const data = (await res.json()) as { href?: string }
      if (!data.href) {
        throw new Error("Missing bot thread route")
      }
      onNavigate?.()
      router.push(data.href)
    } catch (error) {
      toast.add({
        type: "error",
        title: `Couldn't open chat with ${activeMeta.name}`,
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setOpeningChat(false)
    }
  }

  const handleToggleFloatingPet = () => {
    const desktop = getDesktopBridge()
    if (desktop?.isElectron) {
      void Promise.resolve(desktop.switchPet?.(activePetId)).catch(() => {})
      void Promise.resolve(desktop.togglePet?.()).catch(() => {})
      return
    }
    writeBrowserPetState({ petId: activePetId, visible: !visible })
  }

  return (
    <div className="border-t px-2.5 py-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
        <span className="label-mono">Companion</span>
        <span className="truncate font-mono text-[10px] text-faint">
          {activeMeta.subtitle}
        </span>
      </div>

      <div
        role="group"
        aria-label="Choose companion"
        className="grid grid-cols-2 gap-1.5"
      >
        {COMPANION_PET_IDS.map((petId) => {
          const meta = getPetDisplayMeta(petId)
          const selected = activePetId === petId
          return (
            <button
              key={petId}
              type="button"
              aria-pressed={selected}
              onClick={() => handleSelectPet(petId)}
              className={cn(
                "flex min-w-0 items-center gap-1.5 rounded-md border px-1.5 py-1 text-left transition-colors",
                selected
                  ? "border-rigel/35 bg-rigel/10 text-foreground"
                  : "border-transparent bg-background/40 text-muted-foreground hover:border-input hover:bg-accent/60 hover:text-foreground"
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- static pet portrait */}
              <img
                src={meta.avatarUrl}
                alt={meta.name}
                draggable={false}
                className="size-6 shrink-0 rounded-[22%] bg-muted object-cover ring-1 ring-black/10 ring-inset dark:ring-white/10"
              />
              <span className="truncate text-[11.5px] font-medium">{meta.name}</span>
            </button>
          )
        })}
      </div>

      <div className="mt-1.5 flex items-center gap-1.5">
        <button
          type="button"
          disabled={openingChat}
          onClick={() => void handleOpenChat()}
          className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md border bg-background/80 px-2 text-[11.5px] font-medium text-foreground transition-colors hover:border-input hover:bg-accent disabled:opacity-50"
        >
          {openingChat ? (
            <Spinner className="size-3" />
          ) : (
            <MessageSquareIcon className="size-3 text-muted-foreground" />
          )}
          Chat
        </button>

        <button
          type="button"
          aria-pressed={!isElectron ? visible : undefined}
          onClick={handleToggleFloatingPet}
          title={
            isElectron
              ? `Toggle detached ${activeMeta.name} desktop pet window`
              : visible
                ? `Hide floating ${activeMeta.name}`
                : `Show floating ${activeMeta.name}`
          }
          className={cn(
            "inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md border px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors",
            !isElectron && visible
              ? "border-rigel/35 bg-rigel/10 text-foreground hover:bg-rigel/15"
              : "bg-background/80 text-muted-foreground hover:border-input hover:bg-accent hover:text-foreground"
          )}
        >
          <SparklesIcon className="size-3 shrink-0" />
          Floating Pet
        </button>
      </div>
    </div>
  )
}

export function FloatingPetHost() {
  const { mounted, isElectron, petId, visible } = useBrowserPetState()

  if (!mounted || !shouldRenderBrowserFloatingPet(isElectron, visible)) {
    return null
  }

  return (
    <PetStage
      key={petId}
      mode="floating"
      initialPetId={petId}
      onRequestHide={() => {
        writeBrowserPetState({ visible: false })
      }}
    />
  )
}

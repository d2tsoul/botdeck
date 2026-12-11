"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { MessageSquareIcon, SparklesIcon } from "lucide-react"

import { DEFAULT_PET_ID, PetStage } from "@/components/pet/pet-stage"
import { AnimatedTabs, type AnimatedTabItem } from "@/components/ui/animated-tabs"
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

export type DesktopPetState = {
  visible: boolean
  petId: CompanionPetId
  roaming: boolean
}

type BotdeckDesktopBridge = {
  isElectron?: boolean
  togglePet?: () => void | boolean | Promise<void | boolean | { visible?: boolean }>
  switchPet?: (petId: string) => void | Promise<unknown>
  getPetState?: () => unknown
  onPetStateChanged?: (callback: (state: unknown) => void) => (() => void) | void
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

// Validates a pet state payload from Electron main; null when it is unusable
export function parseDesktopPetState(raw: unknown): DesktopPetState | null {
  if (!raw || typeof raw !== "object") return null
  const { visible, petId, roaming } = raw as Record<string, unknown>
  if (typeof visible !== "boolean" || typeof petId !== "string") return null
  return {
    visible,
    petId: normalizeCompanionPetId(petId),
    roaming: typeof roaming === "boolean" ? roaming : true,
  }
}

// Mirrors the Electron pet window state (visibility, character, roaming)
function useDesktopPetState(isElectron: boolean) {
  const [desktopState, setDesktopState] = React.useState<DesktopPetState | null>(null)

  React.useEffect(() => {
    const desktop = getDesktopBridge()
    if (!isElectron || !desktop) return
    let active = true
    const apply = (raw: unknown) => {
      const next = parseDesktopPetState(raw)
      if (active && next) setDesktopState(next)
    }
    const unsubscribe = desktop.onPetStateChanged?.(apply)
    Promise.resolve(desktop.getPetState?.()).then(apply, () => {})
    return () => {
      active = false
      if (typeof unsubscribe === "function") unsubscribe()
    }
  }, [isElectron])

  return [desktopState, setDesktopState] as const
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

const PET_TABS: ReadonlyArray<AnimatedTabItem<CompanionPetId>> = COMPANION_PET_IDS.map(
  (petId) => ({
    id: petId,
    label: PET_DISPLAY_META[petId].name,
  })
)

const PET_ACTION_CLASS =
  "inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md border bg-background/80 px-2 text-[11.5px] font-medium whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 ease-out hover:border-input hover:bg-accent active:scale-[0.97] disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100"

export type CompanionPetControls = {
  isElectron: boolean
  activePetId: CompanionPetId
  activeMeta: PetDisplayMeta
  visible: boolean
  openingChat: boolean
  selectPet: (petId: CompanionPetId) => void
  openChat: () => Promise<void>
  toggleFloatingPet: () => void
}

// Live companion pet controls, synced with the Electron pet window when present
// and with the browser floating pet (localStorage + same-tab events) otherwise
export function useCompanionPet({
  onNavigate,
}: { onNavigate?: () => void } = {}): CompanionPetControls {
  const router = useRouter()
  const browserState = useBrowserPetState()
  const { isElectron } = browserState
  const [desktopState, setDesktopState] = useDesktopPetState(isElectron)
  // In Electron the real pet window is the source of truth once it has reported
  const activePetId = desktopState?.petId ?? browserState.petId
  const visible = isElectron ? (desktopState?.visible ?? false) : browserState.visible
  const [openingChat, setOpeningChat] = React.useState(false)
  const activeMeta = getPetDisplayMeta(activePetId)

  const selectPet = (petId: CompanionPetId) => {
    writeBrowserPetState({ petId })
    const desktop = getDesktopBridge()
    if (desktop?.isElectron) {
      setDesktopState((current) => (current ? { ...current, petId } : current))
      void Promise.resolve(desktop.switchPet?.(petId)).catch(() => {})
    }
  }

  const openChat = async () => {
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

  const toggleFloatingPet = () => {
    const desktop = getDesktopBridge()
    if (desktop?.isElectron) {
      void Promise.resolve(desktop.togglePet?.()).catch(() => {})
      return
    }
    writeBrowserPetState({ petId: activePetId, visible: !visible })
  }

  return {
    isElectron,
    activePetId,
    activeMeta,
    visible,
    openingChat,
    selectPet,
    openChat,
    toggleFloatingPet,
  }
}

export function DesktopPetLauncher({ onNavigate }: { onNavigate?: () => void }) {
  const {
    activePetId,
    activeMeta,
    visible,
    openingChat,
    selectPet: handleSelectPet,
    openChat: handleOpenChat,
    toggleFloatingPet: handleToggleFloatingPet,
  } = useCompanionPet({ onNavigate })

  return (
    <div className="border-t px-2.5 py-2.5">
      <div className="group/pet mb-2 flex items-center gap-2 px-0.5">
        <span className="size-7 shrink-0 overflow-hidden rounded-[22%] bg-muted ring-1 ring-black/10 ring-inset dark:ring-white/10">
          {/* eslint-disable-next-line @next/next/no-img-element -- static pet portrait */}
          <img
            key={activeMeta.id}
            src={activeMeta.avatarUrl}
            alt={activeMeta.name}
            draggable={false}
            className="size-full animate-panel-enter object-cover transition-transform duration-200 ease-out group-hover/pet:scale-110 motion-reduce:transition-none"
          />
        </span>
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="label-mono">Companion</span>
          <span className="truncate font-mono text-[10px] text-faint">
            {activeMeta.subtitle}
          </span>
        </span>
      </div>

      <AnimatedTabs
        ariaLabel="Choose companion"
        className="flex w-full [&>button]:flex-1"
        value={activePetId}
        onChange={handleSelectPet}
        items={PET_TABS}
      />

      <div className="mt-1.5 flex items-center gap-1.5">
        <button
          type="button"
          disabled={openingChat}
          onClick={() => void handleOpenChat()}
          className={cn(PET_ACTION_CLASS, "text-foreground")}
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
          aria-pressed={visible}
          onClick={handleToggleFloatingPet}
          title={
            visible
              ? `Hide floating ${activeMeta.name}`
              : `Show floating ${activeMeta.name}`
          }
          className={cn(
            PET_ACTION_CLASS,
            visible
              ? "border-rigel/35 bg-rigel/10 text-foreground hover:bg-rigel/15"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <SparklesIcon className="size-3 shrink-0" />
          {visible ? "Hide Pet" : "Show Pet"}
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

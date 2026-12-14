"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import {
  EyeOffIcon,
  ListTodoIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
} from "lucide-react"

import {
  animationCycleMs,
  computeLookDirection,
  createInitialRoamState,
  PET_FRAME_HEIGHT,
  PET_FRAME_WIDTH,
  selectSpriteFrame,
  stepPetRoam,
  type PetActivityState,
  type PetAnimationState,
  type PetRoamState,
  type RoamBounds,
} from "@/lib/pet-engine"
import {
  DEFAULT_PET_ID,
  resolvePetStageParams,
  sanitizePetId,
  type PetStageMode,
} from "@/lib/pet-stage-params"
import { cn } from "@/lib/utils"

export {
  DEFAULT_PET_ID,
  resolvePetStageParams,
  type PetStageMode,
  type PetStageParams,
  type PetStageRawParams,
  type ResolvedPetStageParams,
} from "@/lib/pet-stage-params"

const ALTERNATE_PET_ID = "gpt-chan"
const DRAG_THRESHOLD_PX = 4
// After a drop she rests where she was placed before roaming again
const DROP_REST_MS = 3500
const ACTIVITY_POLL_MS = 8000
const STAGE_WIDTH = PET_FRAME_WIDTH
const STAGE_HEIGHT = PET_FRAME_HEIGHT

export type FloatingPosition = {
  x: number
  y: number
}

export type PetStateOverride =
  "auto" | "idle" | "waving" | "jumping" | "running" | "review" | "waiting" | "failed"

const STATE_OVERRIDE_OPTIONS: ReadonlyArray<{
  value: PetStateOverride
  label: string
}> = [
  { value: "auto", label: "Auto" },
  { value: "idle", label: "Idle" },
  { value: "waving", label: "Wave" },
  { value: "jumping", label: "Jump" },
  { value: "running", label: "Code" },
  { value: "review", label: "Review" },
  { value: "waiting", label: "Sleep" },
  { value: "failed", label: "Panic" },
]

const PET_DISPLAY_NAMES: Record<string, string> = {
  verdia: "Verdia",
  "gpt-chan": "GPT-chan",
}

type DesktopWorkArea = {
  x: number
  y: number
  width: number
  height: number
}

type PetCommandPayload =
  | string
  | {
      type?: string
      command?: string
      action?: string
      petId?: string
    }

type DesktopDisplaysChanged = {
  type: "displays_changed"
  virtualWorkArea?: DesktopWorkArea
  workAreas?: DesktopWorkArea[]
}

type MaybePromise<T> = T | Promise<T>

type BotdeckDesktopBridge = {
  movePetBy?: (dx: number, dy: number) => unknown
  setPetPosition?: (x: number, y: number) => unknown
  movePetByFast?: (dx: number, dy: number) => void
  setPetPositionFast?: (x: number, y: number) => void
  getPetBounds?: () => MaybePromise<DesktopWorkArea | null>
  getWorkArea?: () => MaybePromise<DesktopWorkArea>
  getAllWorkAreas?: () => MaybePromise<DesktopWorkArea[]>
  getVirtualWorkArea?: () => MaybePromise<DesktopWorkArea>
  onPetCommand?: (listener: (command: PetCommandPayload) => void) => (() => void) | void
  onDisplaysChanged?: (
    listener: (payload: DesktopDisplaysChanged) => void
  ) => (() => void) | void
  openBotInMain?: (href: string) => void
  togglePet?: (show?: boolean) => unknown
  hidePet?: () => unknown
  switchPet?: (petId: string) => unknown
  setPetRoaming?: (enabled: boolean) => unknown
  setIgnoreMouse?: (ignore: boolean) => void
  startPetDrag?: () => MaybePromise<DesktopWorkArea | null>
  stepPetDrag?: () => void
  endPetDrag?: () => MaybePromise<DesktopWorkArea | null>
}

type PetApiSummary = {
  id: string
  displayName: string
  spritesheetUrl?: string
}

type PetApiResponse = {
  pets?: PetApiSummary[]
  defaultPetId?: string
  activityState?: PetActivityState | "idle"
}

function getDesktopBridge(): BotdeckDesktopBridge | undefined {
  if (typeof window === "undefined") return undefined
  return (window as unknown as { botdeckDesktop?: BotdeckDesktopBridge }).botdeckDesktop
}

function isUsableArea(area: DesktopWorkArea | null | undefined): area is DesktopWorkArea {
  return (
    !!area &&
    Number.isFinite(area.x) &&
    Number.isFinite(area.y) &&
    Number.isFinite(area.width) &&
    Number.isFinite(area.height) &&
    area.width > 0 &&
    area.height > 0
  )
}

async function readDesktop<T>(read: (() => MaybePromise<T>) | undefined) {
  try {
    return read ? await read() : undefined
  } catch {
    return undefined
  }
}

// Horizontal roam range across the whole (multi-monitor) work area
function roamBoundsFor(area: DesktopWorkArea, petWidth: number): RoamBounds {
  return { minX: area.x, maxX: Math.max(area.x, area.x + area.width - petWidth) }
}

// Fire-and-forget IPC when available; the invoke variants are the fallback
function sendDesktopPosition(x: number, y: number) {
  const desktop = getDesktopBridge()
  if (desktop?.setPetPositionFast) desktop.setPetPositionFast(x, y)
  else void desktop?.setPetPosition?.(x, y)
}

function sendDesktopMoveBy(dx: number, dy: number) {
  const desktop = getDesktopBridge()
  if (desktop?.movePetByFast) desktop.movePetByFast(dx, dy)
  else void desktop?.movePetBy?.(dx, dy)
}

// PointerEvent.buttons bitmask: bit 0 is the primary (left) button
export function isPrimaryButtonHeld(buttons: number): boolean {
  return (buttons & 1) === 1
}

// Canvas alpha (0-255) above which a pixel belongs to her silhouette
export const PET_HIT_ALPHA_THRESHOLD = 20

export function isOpaquePixel(
  alpha: number,
  threshold = PET_HIT_ALPHA_THRESHOLD
): boolean {
  return Number.isFinite(alpha) && alpha > threshold
}

// The Electron window is click-through unless the pointer is on her
// silhouette, she is being dragged, or the quick menu is open
export function shouldIgnoreMouse(state: {
  menuOpen: boolean
  dragging: boolean
  overCharacter: boolean
}): boolean {
  return !(state.menuOpen || state.dragging || state.overCharacter)
}

// Alpha of the 1×1 canvas pixel under a client point (0 when off-canvas)
function canvasAlphaAt(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return 0
  const px = Math.floor(((clientX - rect.left) * canvas.width) / rect.width)
  const py = Math.floor(((clientY - rect.top) * canvas.height) / rect.height)
  if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return 0
  try {
    return canvas.getContext("2d")?.getImageData(px, py, 1, 1).data[3] ?? 0
  } catch {
    return 0
  }
}

// Inset (px) between the Electron pet window edge and its quick menu (Tailwind 1.5)
export const ELECTRON_QUICK_MENU_INSET_PX = 6

export type PetQuickMenuRect = {
  top: number
  left: number
  right: number
  bottom: number
}

// Where the Electron quick menu sits inside the detached pet window; it is
// pinned to the viewport insets so it can never clip out of the window.
export function getElectronQuickMenuRect(viewport: {
  width: number
  height: number
}): PetQuickMenuRect {
  const inset = ELECTRON_QUICK_MENU_INSET_PX
  return {
    top: inset,
    left: inset,
    right: Math.max(inset, viewport.width - inset),
    bottom: Math.max(inset, viewport.height - inset),
  }
}

export type PetQuickMenuLayout = {
  menu: string
  item: string
  section: string
  stateGrid: string
  stateButton: string
}

const QUICK_MENU_ITEM_BASE =
  "flex w-full min-w-0 items-center gap-2 rounded-lg text-left transition-all duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:translate-x-0.5 active:scale-[0.97] disabled:opacity-50"
const QUICK_MENU_STATE_BUTTON_BASE =
  "min-w-0 rounded-md font-medium transition-all duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:scale-105 active:scale-95"

// Single source of truth for quick menu sizing: the Electron window is only
// 220×260, so its menu is viewport-pinned, scrollable and compact.
export function getPetQuickMenuLayout(mode: PetStageMode): PetQuickMenuLayout {
  if (mode === "electron") {
    return {
      menu: "inset-x-1.5 top-1.5 bottom-1.5 max-h-[calc(100vh-12px)] overflow-y-auto overscroll-contain p-1.5 text-[11px]",
      item: cn(QUICK_MENU_ITEM_BASE, "px-1.5 py-1"),
      section: "my-1 border-t border-white/10 pt-1",
      stateGrid: "grid grid-cols-4 gap-1",
      stateButton: cn(QUICK_MENU_STATE_BUTTON_BASE, "truncate px-1 py-0.5 text-[10px]"),
    }
  }
  return {
    menu: "bottom-full left-1/2 mb-1.5 w-52 -translate-x-1/2 p-2 text-xs",
    item: cn(QUICK_MENU_ITEM_BASE, "px-2 py-1.5"),
    section: "my-1.5 border-t border-white/10 pt-1.5",
    stateGrid: "grid grid-cols-4 gap-1",
    stateButton: cn(QUICK_MENU_STATE_BUTTON_BASE, "truncate px-1 py-1 text-[11px]"),
  }
}

// Next pet when cycling: walk the known pets, else flip between the two built-ins
export function resolveNextPetId(
  current: string,
  knownPets: ReadonlyArray<{ id: string }>
): string {
  if (knownPets.length > 1) {
    const idx = knownPets.findIndex((pet) => pet.id === current)
    if (idx !== -1) return knownPets[(idx + 1) % knownPets.length].id
  }
  return current === DEFAULT_PET_ID ? ALTERNATE_PET_ID : DEFAULT_PET_ID
}

export function clampFloatingPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number
): FloatingPosition {
  const safeW = Number.isFinite(width) && width > 0 ? width : 0
  const safeH = Number.isFinite(height) && height > 0 ? height : 0
  const safeVw = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0
  const safeVh =
    Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 0
  const maxX = Math.max(0, safeVw - safeW)
  const maxY = Math.max(0, safeVh - safeH)
  const safeX = Number.isFinite(x) ? x : 0
  const safeY = Number.isFinite(y) ? y : 0
  return {
    x: Math.min(maxX, Math.max(0, safeX)),
    y: Math.min(maxY, Math.max(0, safeY)),
  }
}

function formatPetLabel(petId: string, knownPets: readonly PetApiSummary[]): string {
  const match = knownPets.find((pet) => pet.id === petId)
  if (match?.displayName) return match.displayName
  return PET_DISPLAY_NAMES[petId] ?? petId
}

function isActivityState(value: unknown): value is PetActivityState {
  return (
    value === "running" || value === "review" || value === "failed" || value === "waiting"
  )
}

export type PetStageProps = {
  mode?: PetStageMode
  initialPetId?: string
  onRequestHide?: () => void
}

export function PetStage({
  mode: rawMode = "floating",
  initialPetId,
  onRequestHide,
}: PetStageProps) {
  const resolved = React.useMemo(
    () => resolvePetStageParams({ mode: rawMode, pet: initialPetId }),
    [rawMode, initialPetId]
  )
  const mode = resolved.mode
  const router = useRouter()

  const [petId, setPetId] = React.useState<string>(resolved.petId)
  const [knownPets, setKnownPets] = React.useState<PetApiSummary[]>([])
  const [activityState, setActivityState] = React.useState<PetActivityState | "idle">(
    "idle"
  )
  const [stateOverride, setStateOverride] = React.useState<PetStateOverride>("auto")
  const [roamPaused, setRoamPaused] = React.useState(false)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [hidden, setHidden] = React.useState(false)
  const [bubble, setBubble] = React.useState<string | null>("Hi!")
  const [openingChat, setOpeningChat] = React.useState(false)
  const [overCharacter, setOverCharacter] = React.useState(false)

  const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const menuRef = React.useRef<HTMLDivElement | null>(null)
  const imageRef = React.useRef<HTMLImageElement | null>(null)

  const roamRef = React.useRef<PetRoamState>(createInitialRoamState({ minX: 0, maxX: 0 }))
  const boundsRef = React.useRef<RoamBounds>({ minX: 0, maxX: 0 })
  const posRef = React.useRef<FloatingPosition>({ x: 0, y: 0 })
  const petWidthRef = React.useRef<number>(STAGE_WIDTH)
  const lastSentDesktopPosRef = React.useRef<FloatingPosition | null>(null)
  const draggingRef = React.useRef(false)
  // Mirrors the main process: createPetWindow starts click-through
  const ignoreMouseRef = React.useRef(true)
  const overCharacterRef = React.useRef(false)
  const nativeDragRef = React.useRef(false)
  const restUntilRef = React.useRef(0)
  const lookDirectionRef = React.useRef<number | null>(null)
  const activityRef = React.useRef<PetActivityState | null>(null)
  const overrideRef = React.useRef<PetStateOverride>("auto")
  const roamPausedRef = React.useRef(false)
  const menuOpenRef = React.useRef(false)
  const overrideElapsedRef = React.useRef(0)
  const reactionRef = React.useRef<{
    state: "jumping" | "waving"
    remainingMs: number
  } | null>({
    state: "waving",
    remainingMs: animationCycleMs("waving") * 2,
  })

  const dragPointerRef = React.useRef<{
    pointerId: number
    startScreenX: number
    startScreenY: number
    lastScreenX: number
    lastScreenY: number
    startClientX: number
    startClientY: number
    lastClientX: number
    lastClientY: number
    didDrag: boolean
  } | null>(null)
  // Removes the window-level drag release failsafes while a drag is active
  const detachDragFailsafesRef = React.useRef<(() => void) | null>(null)

  React.useEffect(() => {
    activityRef.current = activityState === "idle" ? null : activityState
  }, [activityState])

  React.useEffect(() => {
    overrideRef.current = stateOverride
    overrideElapsedRef.current = 0
  }, [stateOverride])

  React.useEffect(() => {
    roamPausedRef.current = roamPaused
  }, [roamPaused])

  React.useEffect(() => {
    menuOpenRef.current = menuOpen
  }, [menuOpen])

  const triggerReaction = React.useCallback(
    (state: "jumping" | "waving", text: string) => {
      const duration =
        state === "waving"
          ? animationCycleMs("waving") * 2
          : Math.max(950, animationCycleMs("jumping"))
      reactionRef.current = { state, remainingMs: duration }
      overrideElapsedRef.current = 0
      setBubble(text)
    },
    []
  )

  const switchPet = React.useCallback(
    (nextId?: string) => {
      setPetId((current) =>
        nextId ? sanitizePetId(nextId) : resolveNextPetId(current, knownPets)
      )
      triggerReaction("waving", "Hi!")
    },
    [knownPets, triggerReaction]
  )

  // Deduplicated so IPC only fires when the click-through state flips
  const syncIgnoreMouse = React.useCallback(() => {
    if (mode !== "electron") return
    const ignore = shouldIgnoreMouse({
      menuOpen: menuOpenRef.current,
      dragging: draggingRef.current || dragPointerRef.current !== null,
      overCharacter: overCharacterRef.current,
    })
    if (ignore === ignoreMouseRef.current) return
    ignoreMouseRef.current = ignore
    getDesktopBridge()?.setIgnoreMouse?.(ignore)
  }, [mode])

  const setPointerOverCharacter = React.useCallback(
    (over: boolean) => {
      if (overCharacterRef.current !== over) {
        overCharacterRef.current = over
        setOverCharacter(over)
      }
      syncIgnoreMouse()
    },
    [syncIgnoreMouse]
  )

  // An open quick menu must stay clickable even over transparent pixels
  React.useEffect(() => {
    menuOpenRef.current = menuOpen
    syncIgnoreMouse()
  }, [menuOpen, syncIgnoreMouse])

  const applyFloatingTransform = React.useCallback((pos: FloatingPosition) => {
    const el = stageRef.current
    if (!el) return
    el.style.transform = `translate3d(${Math.round(pos.x)}px, ${Math.round(pos.y)}px, 0)`
  }, [])

  // Force full transparency in Electron detached window mode.
  React.useEffect(() => {
    if (mode !== "electron") return
    const html = document.documentElement
    const body = document.body
    const prevHtmlBg = html.style.background
    const prevBodyBg = body.style.background
    const prevBodyOverflow = body.style.overflow

    html.style.background = "transparent"
    body.style.background = "transparent"
    body.style.overflow = "hidden"

    return () => {
      html.style.background = prevHtmlBg
      body.style.background = prevBodyBg
      body.style.overflow = prevBodyOverflow
    }
  }, [mode])

  // Load the active pet's v2 spritesheet whenever petId changes.
  React.useEffect(() => {
    let active = true
    const img = new Image()
    img.decoding = "async"
    img.onload = () => {
      if (active) imageRef.current = img
    }
    img.onerror = () => {
      if (active) imageRef.current = null
    }
    img.src = `/pets/${petId}/spritesheet.webp`

    return () => {
      active = false
    }
  }, [petId])

  // Initialize bounds and starting position for electron or floating mode.
  React.useEffect(() => {
    let cancelled = false

    if (mode === "electron") {
      const desktop = getDesktopBridge()
      const initDesktopArea = async () => {
        const [bounds, virtualArea] = await Promise.all([
          readDesktop(desktop?.getPetBounds),
          readDesktop(desktop?.getVirtualWorkArea),
        ])
        const area = isUsableArea(virtualArea)
          ? virtualArea
          : await readDesktop(desktop?.getWorkArea)
        if (cancelled) return
        const resolvedArea: DesktopWorkArea = isUsableArea(area)
          ? area
          : {
              x: 0,
              y: 0,
              width: window.screen.availWidth || 1280,
              height: window.screen.availHeight || 800,
            }
        const hasBounds = isUsableArea(bounds)
        const petWidth = hasBounds ? bounds.width : STAGE_WIDTH
        const petHeight = hasBounds ? bounds.height : STAGE_HEIGHT
        petWidthRef.current = petWidth
        const roamBounds = roamBoundsFor(resolvedArea, petWidth)
        boundsRef.current = roamBounds
        // Start exactly where the OS window already is: no startup teleport
        posRef.current = hasBounds
          ? { x: bounds.x, y: bounds.y }
          : {
              x: createInitialRoamState(roamBounds).x,
              y: Math.max(
                resolvedArea.y,
                resolvedArea.y + resolvedArea.height - petHeight
              ),
            }
        roamRef.current = { ...createInitialRoamState(roamBounds), x: posRef.current.x }
        lastSentDesktopPosRef.current = {
          x: Math.round(posRef.current.x),
          y: Math.round(posRef.current.y),
        }
      }
      void initDesktopArea()
      return () => {
        cancelled = true
      }
    }

    const syncViewport = (initial: boolean) => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      const bounds: RoamBounds = {
        minX: 0,
        maxX: Math.max(0, vw - STAGE_WIDTH),
      }
      boundsRef.current = bounds
      if (initial) {
        roamRef.current = createInitialRoamState(bounds)
        posRef.current = clampFloatingPosition(
          roamRef.current.x,
          vh - STAGE_HEIGHT - 8,
          STAGE_WIDTH,
          STAGE_HEIGHT,
          vw,
          vh
        )
      } else {
        posRef.current = clampFloatingPosition(
          posRef.current.x,
          posRef.current.y,
          STAGE_WIDTH,
          STAGE_HEIGHT,
          vw,
          vh
        )
        roamRef.current = { ...roamRef.current, x: posRef.current.x }
      }
      applyFloatingTransform(posRef.current)
    }

    syncViewport(true)
    const onResize = () => syncViewport(false)
    window.addEventListener("resize", onResize)
    return () => {
      window.removeEventListener("resize", onResize)
    }
  }, [applyFloatingTransform, mode])

  // Keep the roam range in sync when monitors are added, removed or resized.
  React.useEffect(() => {
    if (mode !== "electron") return
    const desktop = getDesktopBridge()
    if (!desktop?.onDisplaysChanged) return
    const unsubscribe = desktop.onDisplaysChanged((payload) => {
      if (!isUsableArea(payload?.virtualWorkArea)) return
      const bounds = roamBoundsFor(payload.virtualWorkArea, petWidthRef.current)
      boundsRef.current = bounds
      const x = Math.min(bounds.maxX, Math.max(bounds.minX, roamRef.current.x))
      roamRef.current = { ...roamRef.current, x }
    })
    return () => {
      if (typeof unsubscribe === "function") unsubscribe()
    }
  }, [mode])

  // Listen to Electron tray / IPC pet commands.
  React.useEffect(() => {
    if (mode !== "electron") return
    const desktop = getDesktopBridge()
    if (!desktop?.onPetCommand) return

    const unsubscribe = desktop.onPetCommand((payload) => {
      const raw =
        typeof payload === "string"
          ? payload
          : (payload?.type ?? payload?.command ?? payload?.action ?? "")
      const cmd = raw.trim().toLowerCase()
      const requestedPetId =
        typeof payload === "object" && payload !== null ? payload.petId : undefined

      if (cmd === "switch_pet" || cmd === "switch-pet" || cmd === "switchpet") {
        switchPet(requestedPetId)
      } else if (cmd === "toggle_roam" || cmd === "toggle-roam" || cmd === "toggleroam") {
        setRoamPaused((paused) => !paused)
      } else if (cmd === "wave") {
        triggerReaction("waving", "Hi!")
      } else if (cmd === "jump" || cmd === "pet") {
        triggerReaction("jumping", "❤️")
      }
    })

    return () => {
      if (typeof unsubscribe === "function") unsubscribe()
    }
  }, [mode, switchPet, triggerReaction])

  // Poll GET /api/pets every 8s (ignoring transient failures) for live activity.
  React.useEffect(() => {
    let active = true

    const poll = async () => {
      try {
        const res = await fetch("/api/pets", { cache: "no-store" })
        if (!res.ok) return
        const data = (await res.json()) as PetApiResponse
        if (!active) return
        if (Array.isArray(data.pets)) {
          setKnownPets(data.pets)
        }
        if (data.activityState === "idle" || isActivityState(data.activityState)) {
          setActivityState(data.activityState)
        }
      } catch {
        // Ignore transient network or parsing failures.
      }
    }

    void poll()
    const timer = window.setInterval(() => {
      void poll()
    }, ACTIVITY_POLL_MS)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  // Close the quick menu on outside pointerdown or Escape.
  React.useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false)
    }
    window.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [menuOpen])

  // 60fps requestAnimationFrame spritesheet rendering & roaming loop.
  React.useEffect(() => {
    if (hidden) return
    let rafId = 0
    let lastTime = performance.now()

    const tick = (now: number) => {
      const dtMs = Math.min(100, Math.max(0, now - lastTime))
      lastTime = now

      if (reactionRef.current) {
        reactionRef.current.remainingMs -= dtMs
        if (reactionRef.current.remainingMs <= 0) {
          reactionRef.current = null
          setBubble(null)
        }
      }

      let animState: PetAnimationState = "idle"
      let animElapsed = 0
      let look: number | null = null

      if (draggingRef.current) {
        roamRef.current = stepPetRoam(roamRef.current, dtMs, boundsRef.current, {
          dragging: true,
        })
        animState = roamRef.current.animation
        animElapsed = roamRef.current.animationElapsedMs
      } else if (reactionRef.current) {
        if (reactionRef.current.state === "jumping") {
          roamRef.current = stepPetRoam(roamRef.current, dtMs, boundsRef.current, {
            petting: true,
          })
          animState = roamRef.current.animation
          animElapsed = roamRef.current.animationElapsedMs
        } else {
          overrideElapsedRef.current += dtMs
          animState = "waving"
          animElapsed = overrideElapsedRef.current
        }
      } else if (overrideRef.current !== "auto") {
        overrideElapsedRef.current += dtMs
        animState = overrideRef.current
        animElapsed = overrideElapsedRef.current
        if (animState === "idle") look = lookDirectionRef.current
      } else if (
        menuOpenRef.current ||
        roamPausedRef.current ||
        now < restUntilRef.current
      ) {
        overrideElapsedRef.current += dtMs
        animState = activityRef.current ?? "idle"
        animElapsed = overrideElapsedRef.current
        if (animState === "idle") look = lookDirectionRef.current
      } else {
        roamRef.current = stepPetRoam(roamRef.current, dtMs, boundsRef.current, {
          activity: activityRef.current,
        })
        animState = roamRef.current.animation
        animElapsed = roamRef.current.animationElapsedMs
        if (animState === "idle") look = lookDirectionRef.current

        const nextX = roamRef.current.x
        if (Math.abs(nextX - posRef.current.x) > 0.01) {
          posRef.current = { x: nextX, y: posRef.current.y }
          if (mode === "floating") {
            applyFloatingTransform(posRef.current)
          } else {
            const rx = Math.round(posRef.current.x)
            const ry = Math.round(posRef.current.y)
            const prev = lastSentDesktopPosRef.current
            if (!prev || prev.x !== rx || prev.y !== ry) {
              lastSentDesktopPosRef.current = { x: rx, y: ry }
              sendDesktopPosition(rx, ry)
            }
          }
        }
      }

      const canvas = canvasRef.current
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        const targetW = Math.round(STAGE_WIDTH * dpr)
        const targetH = Math.round(STAGE_HEIGHT * dpr)
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW
          canvas.height = targetH
        }
        const ctx = canvas.getContext("2d")
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT)
          const img = imageRef.current
          if (img && img.complete && img.naturalWidth > 0) {
            const frame = selectSpriteFrame(animState, animElapsed, look)
            ctx.drawImage(
              img,
              frame.sx,
              frame.sy,
              frame.sw,
              frame.sh,
              0,
              0,
              STAGE_WIDTH,
              STAGE_HEIGHT
            )
          }
        }
      }

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [applyFloatingTransform, hidden, mode])

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragPointerRef.current = {
      pointerId: event.pointerId,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      lastScreenX: event.screenX,
      lastScreenY: event.screenY,
      startClientX: event.clientX,
      startClientY: event.clientY,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      didDrag: false,
    }
    attachDragFailsafes()
    syncIgnoreMouse()
  }

  // Releasing anywhere, blurring the window or pressing Escape always ends the
  // drag, even when the canvas never sees its pointerup
  const attachDragFailsafes = () => {
    detachDragFailsafesRef.current?.()
    const release = (event: Event) => cancelActiveDrag(event)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancelActiveDrag(event)
    }
    const events = ["pointerup", "mouseup", "pointercancel", "blur"] as const
    for (const name of events) window.addEventListener(name, release)
    window.addEventListener("keydown", onKeyDown)
    detachDragFailsafesRef.current = () => {
      for (const name of events) window.removeEventListener(name, release)
      window.removeEventListener("keydown", onKeyDown)
    }
  }

  const startDrag = () => {
    draggingRef.current = true
    setMenuOpen(false)
    syncIgnoreMouse()
    const desktop = getDesktopBridge()
    if (mode === "electron" && desktop?.startPetDrag) {
      // Main follows the OS cursor itself; no renderer screenX deltas needed
      nativeDragRef.current = true
      void readDesktop(desktop.startPetDrag)
    }
  }

  // Track her silhouette so transparent pixels stay click-through
  const handleStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== "electron" || dragPointerRef.current) return
    const target = event.target as Element | null
    const canvas = canvasRef.current
    const overButton = Boolean(target?.closest?.("button, [role='menu']"))
    const over =
      overButton ||
      (canvas !== null &&
        isOpaquePixel(canvasAlphaAt(canvas, event.clientX, event.clientY)))
    setPointerOverCharacter(over)
  }

  const handleStagePointerLeave = () => {
    if (dragPointerRef.current || draggingRef.current) return
    setPointerOverCharacter(false)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragPointerRef.current
    if (drag && drag.pointerId === event.pointerId) {
      // The release was missed (blur, edge of screen...): never keep dragging
      if (!isPrimaryButtonHeld(event.buttons)) {
        cancelActiveDrag(event.nativeEvent)
        return
      }
      const totalDist =
        mode === "electron"
          ? Math.hypot(
              event.screenX - drag.startScreenX,
              event.screenY - drag.startScreenY
            )
          : Math.hypot(
              event.clientX - drag.startClientX,
              event.clientY - drag.startClientY
            )

      if (!drag.didDrag && totalDist > DRAG_THRESHOLD_PX) {
        drag.didDrag = true
        startDrag()
      }

      const stepPetDrag = getDesktopBridge()?.stepPetDrag
      if (drag.didDrag && mode === "electron" && nativeDragRef.current && stepPetDrag) {
        // Main moves her to the OS cursor, once per real pointermove
        stepPetDrag()
      } else if (drag.didDrag) {
        if (mode === "electron") {
          const dx = event.screenX - drag.lastScreenX
          const dy = event.screenY - drag.lastScreenY
          if (dx !== 0 || dy !== 0) {
            sendDesktopMoveBy(dx, dy)
            posRef.current = {
              x: posRef.current.x + dx,
              y: posRef.current.y + dy,
            }
            roamRef.current = { ...roamRef.current, x: posRef.current.x }
            lastSentDesktopPosRef.current = {
              x: Math.round(posRef.current.x),
              y: Math.round(posRef.current.y),
            }
          }
        } else {
          const dx = event.clientX - drag.lastClientX
          const dy = event.clientY - drag.lastClientY
          const clamped = clampFloatingPosition(
            posRef.current.x + dx,
            posRef.current.y + dy,
            STAGE_WIDTH,
            STAGE_HEIGHT,
            window.innerWidth,
            window.innerHeight
          )
          posRef.current = clamped
          roamRef.current = { ...roamRef.current, x: clamped.x }
          applyFloatingTransform(clamped)
        }
      }

      drag.lastScreenX = event.screenX
      drag.lastScreenY = event.screenY
      drag.lastClientX = event.clientX
      drag.lastClientY = event.clientY
      return
    }

    const rect = event.currentTarget.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    lookDirectionRef.current = computeLookDirection(
      event.clientX - centerX,
      event.clientY - centerY
    )
  }

  const finishPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragPointerRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    endActiveDrag(event.timeStamp, !drag.didDrag)
  }

  // Ends a drag missed by the canvas (window release, blur, Escape, no buttons)
  const cancelActiveDrag = (event: Event) => endActiveDrag(event.timeStamp, false)

  // Single teardown for every way a pointer session can end
  const endActiveDrag = (timeStamp: number, clicked: boolean) => {
    const drag = dragPointerRef.current
    if (!drag) return
    detachDragFailsafesRef.current?.()
    detachDragFailsafesRef.current = null
    dragPointerRef.current = null
    draggingRef.current = false
    nativeDragRef.current = false
    const canvas = canvasRef.current
    if (canvas?.hasPointerCapture?.(drag.pointerId)) {
      canvas.releasePointerCapture(drag.pointerId)
    }
    if (mode === "electron") {
      // Main's endPetDrag restores click-through; mirror it so hovering her
      // silhouette again is what re-enables hit-testing
      ignoreMouseRef.current = true
      getDesktopBridge()?.setIgnoreMouse?.(true)
      setPointerOverCharacter(false)
    } else {
      syncIgnoreMouse()
    }
    if (!drag.didDrag) {
      if (mode === "electron") void readDesktop(getDesktopBridge()?.endPetDrag)
      if (clicked) triggerReaction("jumping", "❤️")
      return
    }
    // Event timestamps share performance.now()'s clock used by the rAF loop
    restUntilRef.current = timeStamp + DROP_REST_MS
    if (mode === "electron") void resyncDesktopPosition()
  }

  // Never leave a drag (or its window listeners) behind on unmount
  React.useEffect(
    () => () => {
      detachDragFailsafesRef.current?.()
      detachDragFailsafesRef.current = null
      if (dragPointerRef.current) void readDesktop(getDesktopBridge()?.endPetDrag)
    },
    []
  )

  // After a drag the OS window may have been clamped onto another monitor;
  // resume roaming from where it actually is. endPetDrag is idempotent, so it
  // is always called to guarantee main released the drag
  const resyncDesktopPosition = async () => {
    const desktop = getDesktopBridge()
    const bounds = await readDesktop(desktop?.endPetDrag ?? desktop?.getPetBounds)
    if (!isUsableArea(bounds) || draggingRef.current) return
    posRef.current = { x: bounds.x, y: bounds.y }
    roamRef.current = { ...roamRef.current, x: bounds.x }
    lastSentDesktopPosRef.current = { x: Math.round(bounds.x), y: Math.round(bounds.y) }
  }

  const handleOpenChat = async () => {
    if (openingChat) return
    setOpeningChat(true)
    setMenuOpen(false)
    try {
      const res = await fetch("/api/pets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ensure_bot", petId }),
      })
      if (!res.ok) return
      const data = (await res.json()) as { href?: string }
      if (!data.href) return
      const desktop = getDesktopBridge()
      if (desktop?.openBotInMain) {
        desktop.openBotInMain(data.href)
      } else {
        router.push(data.href)
      }
    } catch {
      // Ignore transient failure when opening chat.
    } finally {
      setOpeningChat(false)
    }
  }

  const handleOpenIssues = () => {
    setMenuOpen(false)
    const href = "/?view=issues"
    const desktop = getDesktopBridge()
    if (desktop?.openBotInMain) {
      desktop.openBotInMain(href)
    } else {
      router.push(href)
    }
  }

  const handleHidePet = () => {
    setMenuOpen(false)
    if (onRequestHide) {
      onRequestHide()
      return
    }
    const desktop = getDesktopBridge()
    if (mode === "electron" && (desktop?.togglePet || desktop?.hidePet)) {
      void (desktop.togglePet?.(false) ?? desktop.hidePet?.())
      return
    }
    setHidden(true)
  }

  // Menu-driven changes are mirrored to Electron main so tray & sidebar stay in sync
  const handleMenuSwitchPet = () => {
    const nextId = resolveNextPetId(petId, knownPets)
    setMenuOpen(false)
    switchPet(nextId)
    if (mode === "electron") void getDesktopBridge()?.switchPet?.(nextId)
  }

  const handleMenuToggleRoaming = () => {
    // Resuming when paused means roaming becomes enabled
    const roaming = roamPaused
    setMenuOpen(false)
    setRoamPaused(!roaming)
    if (mode === "electron") void getDesktopBridge()?.setPetRoaming?.(roaming)
  }

  if (hidden) return null

  const menuLayout = getPetQuickMenuLayout(mode)

  const activePetName = formatPetLabel(petId, knownPets)
  const alternatePetName =
    petId === DEFAULT_PET_ID
      ? formatPetLabel(ALTERNATE_PET_ID, knownPets)
      : formatPetLabel(DEFAULT_PET_ID, knownPets)

  return (
    <div
      ref={stageRef}
      onPointerMove={handleStagePointerMove}
      onPointerLeave={handleStagePointerLeave}
      data-pet-mode={mode}
      data-pet-id={petId}
      className={cn(
        "group bg-transparent select-none",
        mode === "floating"
          ? "fixed top-0 left-0 z-50"
          : "relative flex h-screen w-screen items-center justify-center overflow-hidden"
      )}
      style={
        mode === "floating" ? { width: STAGE_WIDTH, height: STAGE_HEIGHT } : undefined
      }
    >
      <div
        className="relative flex items-center justify-center transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:scale-[1.03] hover:drop-shadow-[0_8px_16px_rgba(0,0,0,0.35)]"
        style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT }}
        onContextMenu={(event) => {
          event.preventDefault()
          setMenuOpen((open) => !open)
        }}
      >
        {bubble && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute -top-2 left-1/2 z-10 -translate-x-1/2 animate-in rounded-full border border-white/15 bg-zinc-950/80 px-2.5 py-0.5 text-xs font-medium text-zinc-100 shadow-lg backdrop-blur-md transition-all duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] zoom-in-90 fade-in"
          >
            {bubble}
          </div>
        )}

        {!menuOpen && (
          <button
            type="button"
            aria-label="Open pet menu"
            aria-expanded={false}
            onClick={(event) => {
              event.stopPropagation()
              setMenuOpen(true)
            }}
            className="absolute top-2 right-2 z-10 flex size-6 items-center justify-center rounded-full border border-white/15 bg-zinc-950/75 text-zinc-100 opacity-0 shadow-md backdrop-blur-md transition-opacity group-hover:opacity-100 hover:bg-zinc-900/90 focus:opacity-100"
          >
            <MoreHorizontalIcon className="size-3.5" />
          </button>
        )}

        <canvas
          ref={canvasRef}
          width={STAGE_WIDTH}
          height={STAGE_HEIGHT}
          aria-label={`${activePetName} desktop companion`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointer}
          onPointerCancel={finishPointer}
          onPointerLeave={() => {
            lookDirectionRef.current = null
          }}
          className={cn(
            "block touch-none",
            mode !== "electron" || overCharacter
              ? "cursor-grab active:cursor-grabbing"
              : "cursor-default"
          )}
          style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT }}
        />
      </div>

      {menuOpen && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`${activePetName} quick menu`}
          className={cn(
            "absolute z-20 rounded-xl border border-white/15 bg-zinc-950/85 text-zinc-100 shadow-2xl backdrop-blur-md",
            menuLayout.menu
          )}
        >
          <div className="mb-1 flex min-w-0 items-center justify-between gap-2 border-b border-white/10 px-1.5 pb-1">
            <span className="truncate font-medium text-zinc-100">{activePetName}</span>
            <span className="shrink-0 font-mono text-[10px] tracking-wider text-zinc-400 uppercase">
              {stateOverride === "auto" ? activityState : stateOverride}
            </span>
          </div>

          <div className="space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={handleMenuSwitchPet}
              className={cn(menuLayout.item, "hover:bg-white/10")}
            >
              <RefreshCwIcon className="size-3.5 text-zinc-400" />
              <span className="truncate">Switch to {alternatePetName}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={handleMenuToggleRoaming}
              className={cn(menuLayout.item, "hover:bg-white/10")}
            >
              {roamPaused ? (
                <PlayIcon className="size-3.5 text-zinc-400" />
              ) : (
                <PauseIcon className="size-3.5 text-zinc-400" />
              )}
              <span>{roamPaused ? "Resume Roaming" : "Pause Roaming"}</span>
            </button>
          </div>

          <div className={menuLayout.section}>
            <div className="mb-1 px-1.5 font-mono text-[10px] tracking-wider text-zinc-400 uppercase">
              State Override
            </div>
            <div className={menuLayout.stateGrid}>
              {STATE_OVERRIDE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={stateOverride === option.value}
                  onClick={() => setStateOverride(option.value)}
                  className={cn(
                    menuLayout.stateButton,
                    stateOverride === option.value
                      ? "bg-white/20 text-white"
                      : "bg-white/5 text-zinc-300 hover:bg-white/10"
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-0.5 border-t border-white/10 pt-1">
            <button
              type="button"
              role="menuitem"
              disabled={openingChat}
              onClick={() => void handleOpenChat()}
              className={cn(menuLayout.item, "hover:bg-white/10")}
            >
              <MessageSquareIcon className="size-3.5 text-zinc-400" />
              <span>{openingChat ? "Opening Chat…" : "Open Chat"}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={handleOpenIssues}
              className={cn(menuLayout.item, "hover:bg-white/10")}
            >
              <ListTodoIcon className="size-3.5 text-zinc-400" />
              <span>Open Issues</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={handleHidePet}
              className={cn(menuLayout.item, "text-rose-300 hover:bg-rose-500/15")}
            >
              <EyeOffIcon className="size-3.5" />
              <span>Hide Pet</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

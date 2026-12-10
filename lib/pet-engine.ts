// Codex Pet v2 animation and roaming engine. Pure and client-safe: no Node
// or database imports, so the desktop pet overlay and the server share it.
//
// A v2 spritesheet is an 8×11 grid of 192×208 frames. Rows 0–8 are animation
// strips; rows 9–10 hold 16 static "look" poses, 22.5° apart, clockwise from
// straight up.

export const PET_FRAME_WIDTH = 192
export const PET_FRAME_HEIGHT = 208
export const PET_SHEET_COLUMNS = 8
export const PET_SHEET_ROWS = 11
export const PET_LOOK_ROW = 9
export const PET_LOOK_DIRECTIONS = 16
export const PET_LOOK_STEP_DEGREES = 360 / PET_LOOK_DIRECTIONS
export const DEFAULT_LOOK_DEADZONE = 24

export const PET_ANIMATIONS = {
  idle: { row: 0, durations: [250, 180, 110, 95, 110, 230] },
  running_right: { row: 1, durations: [85, 85, 85, 85, 85, 85, 85, 85] },
  running_left: { row: 2, durations: [85, 85, 85, 85, 85, 85, 85, 85] },
  waving: { row: 3, durations: [180, 135, 150, 190] },
  jumping: { row: 4, durations: [240, 130, 160, 130, 240] },
  failed: { row: 5, durations: [135, 110, 95, 105, 115, 130, 150, 210] },
  waiting: { row: 6, durations: [230, 210, 175, 210, 200, 235] },
  running: { row: 7, durations: [130, 115, 100, 130, 110, 165] },
  review: { row: 8, durations: [230, 175, 150, 140, 170, 245] },
} as const satisfies Record<string, { row: number; durations: readonly number[] }>

export type PetAnimationState = keyof typeof PET_ANIMATIONS

// States driven by what the agents are doing, which pause roaming
export type PetActivityState = "running" | "review" | "failed" | "waiting"

export type SpriteFrame = {
  row: number
  col: number
  sx: number
  sy: number
  sw: typeof PET_FRAME_WIDTH
  sh: typeof PET_FRAME_HEIGHT
}

function frameAt(row: number, col: number): SpriteFrame {
  return {
    row,
    col,
    sx: col * PET_FRAME_WIDTH,
    sy: row * PET_FRAME_HEIGHT,
    sw: PET_FRAME_WIDTH,
    sh: PET_FRAME_HEIGHT,
  }
}

export function animationCycleMs(state: PetAnimationState): number {
  return PET_ANIMATIONS[state].durations.reduce((sum, ms) => sum + ms, 0)
}

function isLookDirection(value: number | null | undefined): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < PET_LOOK_DIRECTIONS
  )
}

// Which of the 16 look poses faces (dx, dy), in screen coordinates (y grows
// downwards). 0 is straight up, counting clockwise. Null inside the deadzone,
// where the pointer is too close for a direction to mean anything.
export function computeLookDirection(
  dx: number,
  dy: number,
  deadzone: number = DEFAULT_LOOK_DEADZONE
): number | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
  if (Math.hypot(dx, dy) <= Math.max(0, deadzone)) return null
  const degrees = (Math.atan2(dx, -dy) * 180) / Math.PI
  const normalized = (degrees + 360) % 360
  return Math.round(normalized / PET_LOOK_STEP_DEGREES) % PET_LOOK_DIRECTIONS
}

// The frame to draw for a state after `elapsedMs` in it. An idle pet with a
// look direction holds that look pose instead of its idle loop.
export function selectSpriteFrame(
  state: PetAnimationState,
  elapsedMs: number,
  lookDirection?: number | null
): SpriteFrame {
  if (state === "idle" && isLookDirection(lookDirection)) {
    return frameAt(
      PET_LOOK_ROW + Math.floor(lookDirection / PET_SHEET_COLUMNS),
      lookDirection % PET_SHEET_COLUMNS
    )
  }
  const { row, durations } = PET_ANIMATIONS[state]
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0
  let t = elapsed % animationCycleMs(state)
  for (let col = 0; col < durations.length; col++) {
    if (t < durations[col]) return frameAt(row, col)
    t -= durations[col]
  }
  return frameAt(row, durations.length - 1)
}

/* ───────────────────────────── roaming ───────────────────────────── */

export type RoamBounds = { minX: number; maxX: number }

export type RoamMode = "walking" | "idle" | "waving"

export type PetRoamState = {
  x: number
  direction: 1 | -1
  mode: RoamMode
  // Time spent in the current mode and how long it lasts
  modeElapsedMs: number
  modeDurationMs: number
  // What is on screen and for how long, for selectSpriteFrame
  animation: PetAnimationState
  animationElapsedMs: number
}

export type RoamOptions = {
  // Walking speed in pixels per second
  speed?: number
  // What the agents are doing; holds the pet in place in that pose
  activity?: PetActivityState | null
  // Being dragged or petted: the pet jumps in place
  dragging?: boolean
  petting?: boolean
  // Injectable for tests; defaults to Math.random
  random?: () => number
}

export const DEFAULT_ROAM_SPEED = 60
export const WAVE_CHANCE = 0.2
const WALK_MS: [number, number] = [2500, 6000]
const IDLE_MS: [number, number] = [1500, 4000]

function normalizeBounds(bounds: RoamBounds): RoamBounds {
  const a = Number.isFinite(bounds.minX) ? bounds.minX : 0
  const b = Number.isFinite(bounds.maxX) ? bounds.maxX : a
  return a <= b ? { minX: a, maxX: b } : { minX: b, maxX: a }
}

function clamp(x: number, { minX, maxX }: RoamBounds) {
  return Math.min(maxX, Math.max(minX, x))
}

function between([lo, hi]: [number, number], random: () => number) {
  return lo + (hi - lo) * random()
}

function walkAnimation(direction: 1 | -1): PetAnimationState {
  return direction === 1 ? "running_right" : "running_left"
}

export function createInitialRoamState(bounds: RoamBounds): PetRoamState {
  const b = normalizeBounds(bounds)
  return {
    x: (b.minX + b.maxX) / 2,
    direction: 1,
    mode: "idle",
    modeElapsedMs: 0,
    modeDurationMs: IDLE_MS[0],
    animation: "idle",
    animationElapsedMs: 0,
  }
}

function withAnimation(
  roam: PetRoamState,
  animation: PetAnimationState,
  dtMs: number
): PetRoamState {
  return animation === roam.animation
    ? { ...roam, animationElapsedMs: roam.animationElapsedMs + dtMs }
    : { ...roam, animation, animationElapsedMs: 0 }
}

function nextMode(roam: PetRoamState, random: () => number): PetRoamState {
  if (roam.mode === "walking") {
    const mode: RoamMode = random() < WAVE_CHANCE ? "waving" : "idle"
    return {
      ...roam,
      mode,
      modeElapsedMs: 0,
      modeDurationMs:
        mode === "waving" ? animationCycleMs("waving") * 2 : between(IDLE_MS, random),
    }
  }
  const direction: 1 | -1 = random() < 0.5 ? -1 : 1
  return {
    ...roam,
    mode: "walking",
    direction,
    modeElapsedMs: 0,
    modeDurationMs: between(WALK_MS, random),
  }
}

// Advances the pet by dtMs: walks left and right across the bounds, turning
// at the edges, stopping now and then to idle or wave. Activity and drag
// overrides hold it in place without losing where it was in its roaming.
export function stepPetRoam(
  roam: PetRoamState,
  dtMs: number,
  bounds: RoamBounds,
  options: RoamOptions = {}
): PetRoamState {
  const b = normalizeBounds(bounds)
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0
  const random = options.random ?? Math.random
  const held = { ...roam, x: clamp(roam.x, b) }

  if (options.dragging || options.petting) return withAnimation(held, "jumping", dt)
  if (options.activity) return withAnimation(held, options.activity, dt)

  let next: PetRoamState = { ...held, modeElapsedMs: held.modeElapsedMs + dt }

  if (next.mode === "walking") {
    const speed = options.speed ?? DEFAULT_ROAM_SPEED
    let x = next.x + (next.direction * speed * dt) / 1000
    let direction = next.direction
    // Bounce off the edges; a big step may reflect off both
    for (let i = 0; i < 4 && (x > b.maxX || x < b.minX); i++) {
      if (x > b.maxX) {
        x = b.maxX - (x - b.maxX)
        direction = -1
      } else {
        x = b.minX + (b.minX - x)
        direction = 1
      }
    }
    next = { ...next, x: clamp(x, b), direction }
  }

  if (next.modeElapsedMs >= next.modeDurationMs) next = nextMode(next, random)

  const animation: PetAnimationState =
    next.mode === "walking" ? walkAnimation(next.direction) : next.mode
  return withAnimation(next, animation, dt)
}

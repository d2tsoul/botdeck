// The detached floating pet: a small transparent, always-on-top window that
// shows /pet?mode=electron and is moved around the desktop over IPC.

import electron from "electron"

export const PET_WINDOW_SIZE = Object.freeze({ width: 220, height: 260 })
export const PET_EDGE_MARGIN = 24
const BROWSER_COOKIE = "xiryn_browser"

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

// Keep the whole window inside the work area (never under the dock/taskbar)
export function clampPetPosition(x, y, size, workArea) {
  const safeX = Number.isFinite(x) ? x : workArea.x
  const safeY = Number.isFinite(y) ? y : workArea.y
  return {
    x: Math.round(clamp(safeX, workArea.x, workArea.x + workArea.width - size.width)),
    y: Math.round(clamp(safeY, workArea.y, workArea.y + workArea.height - size.height)),
  }
}

function isWorkArea(area) {
  return (
    Boolean(area) &&
    [area.x, area.y, area.width, area.height].every(Number.isFinite) &&
    area.width > 0 &&
    area.height > 0
  )
}

// Bounding box of every display's work area (left monitors have negative x)
export function computeVirtualWorkArea(workAreas) {
  const areas = Array.isArray(workAreas) ? workAreas.filter(isWorkArea) : []
  if (areas.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 }
  }
  const minX = Math.min(...areas.map((a) => a.x))
  const minY = Math.min(...areas.map((a) => a.y))
  const maxX = Math.max(...areas.map((a) => a.x + a.width))
  const maxY = Math.max(...areas.map((a) => a.y + a.height))
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    minX,
    maxX,
    minY,
    maxY,
  }
}

// Distance from a point to the nearest point of a rectangle (0 when inside)
function distanceToArea(px, py, area) {
  const cx = clamp(px, area.x, area.x + area.width)
  const cy = clamp(py, area.y, area.y + area.height)
  return Math.hypot(px - cx, py - cy)
}

// Max gap (px) between two displays that still counts as a shared seam, so a
// side Dock (workArea narrower than bounds) never splits two monitors apart
export const PET_SEAM_TOLERANCE = 80

// Accept Electron-like { bounds, workArea } displays or plain work-area rects
function normalizeDisplays(displays) {
  if (!Array.isArray(displays)) return []
  return displays.flatMap((d) => {
    if (isWorkArea(d)) return [{ bounds: d, workArea: d }]
    if (!d || !isWorkArea(d.workArea)) return []
    return [
      { bounds: isWorkArea(d.bounds) ? d.bounds : d.workArea, workArea: d.workArea },
    ]
  })
}

// Per side: the target's edge, the neighbour's facing edge, and the axis on
// which the two displays must overlap to really touch
const SIDES = {
  left: {
    edge: (r) => r.x,
    facing: (r) => r.x + r.width,
    overlap: (a, b) => Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  },
  right: {
    edge: (r) => r.x + r.width,
    facing: (r) => r.x,
    overlap: (a, b) => Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  },
  top: {
    edge: (r) => r.y,
    facing: (r) => r.y + r.height,
    overlap: (a, b) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  },
  bottom: {
    edge: (r) => r.y + r.height,
    facing: (r) => r.y,
    overlap: (a, b) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  },
}

// Displays sharing the target's seam on `side` (left | right | top | bottom)
function adjacentDisplays(target, displays, side) {
  const spec = SIDES[side]
  if (!spec || !target) return []
  const [t] = normalizeDisplays([target])
  if (!t) return []
  return normalizeDisplays(displays).filter((d) => {
    if (d.bounds.x === t.bounds.x && d.bounds.y === t.bounds.y) return false
    const gap = spec.facing(d.bounds) - spec.edge(t.bounds)
    return Math.abs(gap) <= PET_SEAM_TOLERANCE && spec.overlap(t.bounds, d.bounds) > 0
  })
}

export function hasAdjacentDisplay(target, allDisplays, side) {
  return adjacentDisplays(target, allDisplays, side).length > 0
}

// Allowed [min, max] window origin on one axis: outer edges keep the whole
// window inside the work area, shared seams only stop her center at the
// neighbour's facing edge so she can straddle the seam 1px at a time
function axisRange(display, displays, size, axis) {
  const [lowSide, highSide] = axis === "x" ? ["left", "right"] : ["top", "bottom"]
  const extent = axis === "x" ? size.width : size.height
  const half = extent / 2
  const wa = display.workArea
  const start = axis === "x" ? wa.x : wa.y
  const end = start + (axis === "x" ? wa.width : wa.height)
  // Furthest seam edge on a side (covers side-Dock gaps between displays)
  const seam = (side, pick) => {
    const neighbours = adjacentDisplays(display, displays, side)
    if (neighbours.length === 0) return null
    return pick(
      SIDES[side].edge(display.bounds),
      ...neighbours.map((d) => SIDES[side].facing(d.bounds))
    )
  }
  const lowSeam = seam(lowSide, Math.min)
  const highSeam = seam(highSide, Math.max)
  const min = lowSeam === null ? start : lowSeam - half
  const max = highSeam === null ? end - extent : highSeam - half
  return [min, max]
}

// Clamp against the display under (or nearest to) the pet's center. Outer
// edges are walls; shared seams are not, so she crosses monitors smoothly
// (dragging or walking) but never gets lost in the dead space around them
export function clampPetToDisplays(x, y, size, displaysOrWorkAreas) {
  const displays = normalizeDisplays(displaysOrWorkAreas)
  if (displays.length === 0) {
    return {
      x: Math.round(Number.isFinite(x) ? x : 0),
      y: Math.round(Number.isFinite(y) ? y : 0),
    }
  }
  const centerX = (Number.isFinite(x) ? x : displays[0].workArea.x) + size.width / 2
  const centerY = (Number.isFinite(y) ? y : displays[0].workArea.y) + size.height / 2
  let best = displays[0]
  let bestDistance = distanceToArea(centerX, centerY, best.bounds)
  for (const display of displays.slice(1)) {
    const distance = distanceToArea(centerX, centerY, display.bounds)
    if (distance < bestDistance) {
      best = display
      bestDistance = distance
    }
  }
  const [minX, maxX] = axisRange(best, displays, size, "x")
  const [minY, maxY] = axisRange(best, displays, size, "y")
  return {
    x: Math.round(clamp(Number.isFinite(x) ? x : best.workArea.x, minX, maxX)),
    y: Math.round(clamp(Number.isFinite(y) ? y : best.workArea.y, minY, maxY)),
  }
}

// Bottom-right of the primary display's work area, a little off the edges
export function computeInitialPetBounds(workArea) {
  const { width, height } = PET_WINDOW_SIZE
  const position = clampPetPosition(
    workArea.x + workArea.width - width - PET_EDGE_MARGIN,
    workArea.y + workArea.height - height - PET_EDGE_MARGIN,
    PET_WINDOW_SIZE,
    workArea
  )
  return { ...position, width, height }
}

export function petUrl(baseUrl, petId) {
  return `${baseUrl.replace(/\/+$/, "")}/pet?mode=electron&pet=${encodeURIComponent(petId)}`
}

export async function createPetWindow({
  baseUrl,
  unlockUrl,
  petId,
  preloadPath,
  workArea,
}) {
  const bounds = computeInitialPetBounds(workArea)
  const win = new electron.BrowserWindow({
    ...bounds,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      // Own zoom level so the main window's 110% never leaks in via same origin
      zoomMode: "isolated",
    },
  })
  // Transparent pixels must never steal clicks, scrolls or hovers from apps
  // underneath; the page turns hit-testing back on over her silhouette only
  win.setIgnoreMouseEvents(true, { forward: true })
  // "floating" (not "screen-saver") keeps her above apps without ever covering
  // macOS system dialogs, Spotlight or Force Quit
  win.setAlwaysOnTop(true, "floating")
  if (process.platform === "darwin") {
    // On every Desktop Space / monitor, including over fullscreen apps
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    })
  }
  win.once("ready-to-show", () => win.showInactive())

  if (unlockUrl) {
    const cookies = await win.webContents.session.cookies.get({
      url: baseUrl,
      name: BROWSER_COOKIE,
    })
    // /unlock trades the key for the session cookie, then redirects to "/"
    if (cookies.length === 0) await win.loadURL(unlockUrl)
  }
  await win.loadURL(petUrl(baseUrl, petId))
  return win
}

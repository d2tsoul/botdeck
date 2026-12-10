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
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY, minX, maxX, minY, maxY }
}

// Distance from a point to the nearest point of a rectangle (0 when inside)
function distanceToArea(px, py, area) {
  const cx = clamp(px, area.x, area.x + area.width)
  const cy = clamp(py, area.y, area.y + area.height)
  return Math.hypot(px - cx, py - cy)
}

// Clamp inside the display under (or nearest to) the pet's center, so she can
// cross between monitors but never get lost in the gaps between them
export function clampPetToDisplays(x, y, size, workAreas) {
  const areas = Array.isArray(workAreas) ? workAreas.filter(isWorkArea) : []
  if (areas.length === 0) {
    return { x: Math.round(Number.isFinite(x) ? x : 0), y: Math.round(Number.isFinite(y) ? y : 0) }
  }
  const centerX = (Number.isFinite(x) ? x : areas[0].x) + size.width / 2
  const centerY = (Number.isFinite(y) ? y : areas[0].y) + size.height / 2
  let best = areas[0]
  let bestDistance = distanceToArea(centerX, centerY, best)
  for (const area of areas.slice(1)) {
    const distance = distanceToArea(centerX, centerY, area)
    if (distance < bestDistance) {
      best = area
      bestDistance = distance
    }
  }
  return clampPetPosition(x, y, size, best)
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

export async function createPetWindow({ baseUrl, unlockUrl, petId, preloadPath, workArea }) {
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
    webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false },
  })
  win.setAlwaysOnTop(true, "floating")
  if (process.platform === "darwin") {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }
  win.once("ready-to-show", () => win.showInactive())

  if (unlockUrl) {
    const cookies = await win.webContents.session.cookies.get({ url: baseUrl, name: BROWSER_COOKIE })
    // /unlock trades the key for the session cookie, then redirects to "/"
    if (cookies.length === 0) await win.loadURL(unlockUrl)
  }
  await win.loadURL(petUrl(baseUrl, petId))
  return win
}

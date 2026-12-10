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

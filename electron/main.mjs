// BotDeck desktop: boots (or reuses) the local server, opens the main
// workspace window and a detached floating pet over the desktop, and offers a
// tray menu. BOTDECK_ELECTRON_SMOKE=1 boots everything once, prints a JSON
// status line and exits.

import path from "node:path"
import { fileURLToPath } from "node:url"

import electron from "electron"

import {
  clampPetToDisplays,
  computeVirtualWorkArea,
  createPetWindow,
  PET_WINDOW_SIZE,
} from "./pet-window.mjs"
import { ensureBotDeckServer } from "./server.mjs"
import { downloadAndInstallDmg, resolveAppBundlePath } from "./updater.mjs"

const { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, shell, Tray } = electron

const DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(DIR, "..")
const PRELOAD = path.join(DIR, "preload.cjs")
const SMOKE = process.env.BOTDECK_ELECTRON_SMOKE === "1"
// Main window zoom (110%) so text, icons and spacing grow together; pet stays 100%
const MAIN_ZOOM = 1.1
const PETS = [
  { id: "verdia", label: "Verdia" },
  { id: "gpt-chan", label: "GPT-chan" },
]

const state = {
  server: null,
  main: null,
  pet: null,
  tray: null,
  petId: "verdia",
  roaming: true,
  quitting: false,
  // One update download/install at a time
  updating: false,
  // createPetWindow starts the pet click-through
  petIgnoreMouse: true,
  // { grabOffset } while a drag is active
  drag: null,
}

const alive = (win) => Boolean(win && !win.isDestroyed())

function workArea() {
  const pet = alive(state.pet) ? state.pet.getBounds() : null
  return (pet ? screen.getDisplayMatching(pet) : screen.getPrimaryDisplay()).workArea
}

function allWorkAreas() {
  return screen.getAllDisplays().map((d) => d.workArea)
}

// Full descriptors so side-Dock gaps never block crossing between monitors
function allDisplays() {
  return screen.getAllDisplays().map((d) => ({ bounds: d.bounds, workArea: d.workArea }))
}

function movePetTo(x, y) {
  if (!alive(state.pet)) return null
  const next = clampPetToDisplays(x, y, PET_WINDOW_SIZE, allDisplays())
  // setPosition (not setBounds) avoids macOS resize jitter while moving
  state.pet.setPosition(next.x, next.y, false)
  return state.pet.getBounds()
}

function movePetBy(dx, dy) {
  if (!alive(state.pet)) return null
  const { x, y } = state.pet.getBounds()
  return movePetTo(x + (Number(dx) || 0), y + (Number(dy) || 0))
}

// Only call Electron when the click-through state actually changes
function setPetIgnoreMouse(ignore) {
  const next = Boolean(ignore)
  if (!alive(state.pet) || next === state.petIgnoreMouse) return
  state.petIgnoreMouse = next
  state.pet.setIgnoreMouseEvents(next, { forward: true })
}

// Records where she was grabbed; she only moves when the renderer reports a
// pointermove (pet:drag-step), so she can never chase the cursor on her own
function startPetDrag() {
  if (!alive(state.pet)) return null
  const cursor = screen.getCursorScreenPoint()
  const bounds = state.pet.getBounds()
  state.drag = { grabOffset: { x: cursor.x - bounds.x, y: cursor.y - bounds.y } }
  setPetIgnoreMouse(false)
  return bounds
}

// Reads the OS cursor directly: immune to mixed-DPI renderer screenX drift
function stepPetDrag() {
  if (!state.drag || !alive(state.pet)) return
  const { grabOffset } = state.drag
  const point = screen.getCursorScreenPoint()
  movePetTo(point.x - grabOffset.x, point.y - grabOffset.y)
}

// Idempotent: leaves her where she was dropped and restores click-through
function endPetDrag() {
  state.drag = null
  setPetIgnoreMouse(true)
  return alive(state.pet) ? state.pet.getBounds() : null
}

function notifyDisplaysChanged() {
  const workAreas = allWorkAreas()
  sendPetCommand({
    type: "displays_changed",
    virtualWorkArea: computeVirtualWorkArea(workAreas),
    workAreas,
  })
  // Pull the pet back onto a remaining display if hers went away
  if (alive(state.pet)) {
    const { x, y } = state.pet.getBounds()
    movePetTo(x, y)
  }
}

function sendPetCommand(payload, origin) {
  // Skip echoing a change back to the pet page that made it
  if (alive(state.pet) && origin !== state.pet.webContents) {
    state.pet.webContents.send("pet:command", payload)
  }
}

// Ghost chrome: on macOS the native traffic lights sit inside the app's own
// #141416 / #0E0E10 top strip (hiddenInset), with no separate titlebar band
export function mainWindowChrome(platform = process.platform) {
  const chrome = { title: "Ghost", backgroundColor: "#0E0E10" }
  if (platform !== "darwin") return chrome
  return {
    ...chrome,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 14, y: 14 },
  }
}

async function openMain(href = "/") {
  const { baseUrl, unlockUrl } = state.server
  if (!alive(state.main)) {
    state.main = new BrowserWindow({
      width: 1440,
      height: 920,
      ...mainWindowChrome(),
      show: !SMOKE,
      webPreferences: {
        preload: PRELOAD,
        contextIsolation: true,
        nodeIntegration: false,
        zoomMode: "isolated",
        zoomFactor: MAIN_ZOOM,
      },
    })
    state.main.on("closed", () => (state.main = null))
    // Unlock sets the session cookie and redirects to "/"
    await state.main.loadURL(unlockUrl ?? baseUrl)
  }
  // Only same-origin paths; never let a page steer the main window elsewhere
  if (
    typeof href === "string" &&
    href.startsWith("/") &&
    !href.startsWith("//") &&
    href !== "/"
  ) {
    await state.main.loadURL(`${baseUrl}${href}`)
  }
  if (!SMOKE) focusMain()
}

function focusMain() {
  if (!state.server) return
  if (!alive(state.main)) return void openMain()
  if (state.main.isMinimized()) state.main.restore()
  state.main.show()
  state.main.focus()
}

async function openPet() {
  if (alive(state.pet)) return state.pet
  const { baseUrl, unlockUrl } = state.server
  state.pet = await createPetWindow({
    baseUrl,
    unlockUrl,
    petId: state.petId,
    preloadPath: PRELOAD,
    workArea: screen.getPrimaryDisplay().workArea,
  })
  state.pet.on("show", syncPetState)
  state.pet.on("hide", syncPetState)
  // Failsafes: losing focus or hiding always releases the drag
  state.pet.on("blur", endPetDrag)
  state.pet.on("hide", endPetDrag)
  state.petIgnoreMouse = true
  state.pet.on("closed", () => {
    state.drag = null
    state.pet = null
    syncPetState()
  })
  syncPetState()
  return state.pet
}

function togglePet(show) {
  const visible = alive(state.pet) && state.pet.isVisible()
  const want = typeof show === "boolean" ? show : !visible
  if (want && !alive(state.pet)) void openPet()
  else if (want) state.pet.showInactive()
  else if (alive(state.pet)) state.pet.hide()
  syncPetState()
  return want
}

// origin: the webContents that requested the change (not echoed back to it)
function switchPet(petId, origin) {
  if (!PETS.some((pet) => pet.id === petId)) return state.petId
  state.petId = petId
  sendPetCommand({ type: "switch_pet", petId }, origin)
  syncPetState()
  return state.petId
}

function setRoaming(enabled, origin) {
  const want = Boolean(enabled)
  // The pet page only knows "toggle", so send it only on a real change
  if (want !== state.roaming) sendPetCommand({ type: "toggle_roam" }, origin)
  state.roaming = want
  syncPetState()
  return state.roaming
}

function petState() {
  return {
    visible: alive(state.pet) && state.pet.isVisible(),
    petId: state.petId,
    roaming: state.roaming,
  }
}

// Single place that pushes pet state to the tray and the main window sidebar
function syncPetState() {
  refreshTray()
  if (alive(state.main)) state.main.webContents.send("pet:state-changed", petState())
}

function registerIpc() {
  ipcMain.handle("pet:move-by", (_e, dx, dy) => movePetBy(dx, dy))
  ipcMain.handle("pet:set-position", (_e, x, y) => movePetTo(Number(x), Number(y)))
  // Fire-and-forget variants so 60fps roaming/dragging never queue promises
  ipcMain.on("pet:move-by-fast", (_e, dx, dy) => void movePetBy(dx, dy))
  ipcMain.on("pet:set-position-fast", (_e, x, y) => void movePetTo(Number(x), Number(y)))
  ipcMain.on("pet:set-ignore-mouse", (_e, ignore) => setPetIgnoreMouse(ignore))
  ipcMain.handle("pet:drag-start", () => startPetDrag())
  ipcMain.on("pet:drag-step", () => stepPetDrag())
  ipcMain.handle("pet:drag-end", () => endPetDrag())
  ipcMain.handle("pet:get-all-work-areas", () => allWorkAreas())
  ipcMain.handle("pet:get-virtual-work-area", () =>
    computeVirtualWorkArea(allWorkAreas())
  )
  ipcMain.handle("pet:get-bounds", () =>
    alive(state.pet) ? state.pet.getBounds() : null
  )
  ipcMain.handle("pet:get-work-area", () => workArea())
  ipcMain.handle("pet:toggle", (_e, show) => togglePet(show))
  ipcMain.handle("pet:switch", (e, petId) => switchPet(petId, e.sender))
  ipcMain.handle("pet:set-roaming", (e, enabled) => setRoaming(enabled, e.sender))
  ipcMain.handle("pet:get-state", () => petState())
  ipcMain.handle("pet:open-main", (_e, href) => openMain(href))
  ipcMain.handle("pet:focus-main", () => focusMain())
  ipcMain.handle("updater:install", (e, dmgUrl, version) =>
    installUpdate(e.sender, dmgUrl, version)
  )
}

// Download the release .dmg, swap Ghost.app in place and relaunch; dev
// checkouts get the .dmg revealed in Finder instead
async function installUpdate(sender, dmgUrl, version) {
  if (state.updating) throw new Error("An update is already in progress")
  state.updating = true
  try {
    const result = await downloadAndInstallDmg({
      url: String(dmgUrl ?? ""),
      version: typeof version === "string" ? version : "",
      appPath: app.isPackaged ? resolveAppBundlePath(process.execPath) : null,
      onProgress: (payload) => {
        if (!sender.isDestroyed()) sender.send("updater:progress", payload)
      },
    })
    if (result.installed === false && result.downloadedPath) {
      shell.showItemInFolder(result.downloadedPath)
    }
    if (result.relaunch === true) {
      app.relaunch()
      void shutdown(0)
    }
    return result
  } finally {
    state.updating = false
  }
}

function refreshTray() {
  if (!state.tray) return
  const petVisible = petState().visible
  state.tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show Ghost", click: () => focusMain() },
      {
        label: petVisible ? "Hide Floating Pet" : "Show Floating Pet",
        click: () => togglePet(),
      },
      { type: "separator" },
      ...PETS.map((pet) => ({
        label: `Character: ${pet.label}`,
        type: "radio",
        checked: state.petId === pet.id,
        click: () => switchPet(pet.id),
      })),
      { type: "separator" },
      {
        label: "Toggle Roaming",
        type: "checkbox",
        checked: state.roaming,
        click: () => setRoaming(!state.roaming),
      },
      { type: "separator" },
      { label: "Quit Ghost", click: () => app.quit() },
    ])
  )
}

// Packaged builds ship public/ inside Resources/standalone (extraResources)
function trayIconPath() {
  const publicDir = app.isPackaged
    ? path.join(process.resourcesPath, "standalone", "public")
    : path.join(ROOT, "public")
  return path.join(publicDir, "pets", "verdia", "avatar.png")
}

function createTray() {
  const icon = nativeImage
    .createFromPath(trayIconPath())
    .resize({ width: 18, height: 18 })
  state.tray = new Tray(icon)
  state.tray.setToolTip("Ghost")
  refreshTray()
}

async function shutdown(code) {
  state.quitting = true
  state.drag = null
  for (const win of [state.pet, state.main]) if (alive(win)) win.destroy()
  state.tray?.destroy()
  state.tray = null
  await state.server?.stop()
  app.exit(code)
}

const MEDIA_PERMISSIONS = new Set(["media", "microphone", "audioCapture"])

// Only Ghost's own loopback server may use the microphone
function isLoopbackOrigin(url) {
  try {
    const { hostname } = new URL(url)
    return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]"
  } catch {
    return false
  }
}

async function askMicrophoneAccess() {
  if (process.platform !== "darwin") return true
  try {
    return (await electron.systemPreferences?.askForMediaAccess?.("microphone")) ?? true
  } catch {
    return false
  }
}

// Local dictation and voice calls need the microphone (macOS asks once)
function configureMediaPermissions() {
  const ses = electron.session?.defaultSession
  if (!ses) return
  ses.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin) =>
      MEDIA_PERMISSIONS.has(permission) && isLoopbackOrigin(requestingOrigin)
  )
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details?.requestingUrl ?? webContents?.getURL?.() ?? ""
    if (!MEDIA_PERMISSIONS.has(permission) || !isLoopbackOrigin(origin))
      return callback(false)
    const wantsAudio =
      permission !== "media" ||
      !details?.mediaTypes?.length ||
      details.mediaTypes.includes("audio")
    if (!wantsAudio) return callback(false)
    void askMicrophoneAccess().then((granted) => callback(Boolean(granted)))
  })
}

async function boot() {
  configureMediaPermissions()
  try {
    state.server = await ensureBotDeckServer({
      port: 6796,
      host: "127.0.0.1",
      cwd: ROOT,
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      // The .app bundle is read-only: keep the database etc. in userData
      ...(app.isPackaged ? { dataDir: path.join(app.getPath("userData"), "data") } : {}),
    })
  } catch (error) {
    console.error(
      `[botdeck-desktop] failed to start the Ghost server (packaged=${app.isPackaged}, resources=${process.resourcesPath}): ${error?.stack ?? error}`
    )
    throw error
  }
  if (!state.server.unlockUrl) {
    console.error(
      `[botdeck-desktop] no unlock URL from ${state.server.baseUrl}; check the server output above and the browser key in the data dir`
    )
  }
  registerIpc()
  for (const event of ["display-added", "display-removed", "display-metrics-changed"]) {
    screen.on(event, notifyDisplaysChanged)
  }
  if (!SMOKE) createTray()
  await openMain("/")
  await openPet()

  if (SMOKE) {
    console.log(
      JSON.stringify({
        ok: true,
        mainLoaded: true,
        petLoaded: true,
        petBounds: state.pet.getBounds(),
      })
    )
    await shutdown(0)
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on("second-instance", () => focusMain())
  // The tray and pet keep BotDeck running when the main window is closed
  app.on("window-all-closed", () => {})
  app.on("activate", () => state.server && focusMain())
  app.on("before-quit", (event) => {
    if (state.quitting) return
    event.preventDefault()
    void shutdown(0)
  })
  app
    .whenReady()
    .then(boot)
    .catch(async (error) => {
      console.error(`[botdeck-desktop] ${error?.stack ?? error}`)
      if (SMOKE)
        console.log(JSON.stringify({ ok: false, error: String(error?.message ?? error) }))
      await shutdown(1)
    })
}

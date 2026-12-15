// BotDeck desktop: boots (or reuses) the local server, opens the main
// workspace window and offers a tray menu. BOTDECK_ELECTRON_SMOKE=1 boots
// everything once, prints a JSON status line and exits.

import path from "node:path"
import { fileURLToPath } from "node:url"

import electron from "electron"

import { isPermissionAllowed, permissionRequestDecision } from "./permissions.mjs"
import { ensureBotDeckServer } from "./server.mjs"
import { downloadAndInstallDmg, resolveAppBundlePath } from "./updater.mjs"

const { app, BrowserWindow, ipcMain, Menu, nativeImage, shell, Tray } = electron

const DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(DIR, "..")
const PRELOAD = path.join(DIR, "preload.cjs")
const SMOKE = process.env.BOTDECK_ELECTRON_SMOKE === "1"
// Main window zoom (110%) so text, icons and spacing grow together
const MAIN_ZOOM = 1.1

const state = {
  server: null,
  main: null,
  tray: null,
  quitting: false,
  // One update download/install at a time
  updating: false,
}

const alive = (win) => Boolean(win && !win.isDestroyed())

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

function registerIpc() {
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
  state.tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show Ghost", click: () => focusMain() },
      { type: "separator" },
      { label: "Quit Ghost", click: () => app.quit() },
    ])
  )
}

// Ships next to this file (electron-builder files: electron/**/*)
function trayIconPath() {
  return path.join(DIR, "tray-icon.png")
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
  if (alive(state.main)) state.main.destroy()
  state.tray?.destroy()
  state.tray = null
  await state.server?.stop()
  app.exit(code)
}

async function askMicrophoneAccess() {
  if (process.platform !== "darwin") return true
  try {
    return (await electron.systemPreferences?.askForMediaAccess?.("microphone")) ?? true
  } catch {
    return false
  }
}

// Local dictation and voice calls need the microphone (macOS asks once);
// copy buttons need clipboard writes
function configureMediaPermissions() {
  const ses = electron.session?.defaultSession
  if (!ses) return
  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin) =>
    isPermissionAllowed(permission, requestingOrigin)
  )
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details?.requestingUrl ?? webContents?.getURL?.() ?? ""
    const decision = permissionRequestDecision(permission, origin, details)
    if (decision === "grant") return callback(true)
    if (decision === "deny") return callback(false)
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
  if (!SMOKE) createTray()
  await openMain("/")

  if (SMOKE) {
    console.log(JSON.stringify({ ok: true, mainLoaded: true }))
    await shutdown(0)
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on("second-instance", () => focusMain())
  // The tray keeps BotDeck running when the main window is closed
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

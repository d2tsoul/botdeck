// Bridge between the BotDeck web pages and the Electron main process.
// Exposed as window.botdeckDesktop (contextIsolation on, no Node in pages).

const { contextBridge, ipcRenderer } = require("electron")

const PET_COMMAND = "pet:command"
const PET_STATE_CHANGED = "pet:state-changed"
const UPDATER_PROGRESS = "updater:progress"

contextBridge.exposeInMainWorld("botdeckDesktop", {
  isElectron: true,
  movePetBy: (dx, dy) => ipcRenderer.invoke("pet:move-by", dx, dy),
  setPetPosition: (x, y) => ipcRenderer.invoke("pet:set-position", x, y),
  movePetByFast: (dx, dy) => ipcRenderer.send("pet:move-by-fast", dx, dy),
  setPetPositionFast: (x, y) => ipcRenderer.send("pet:set-position-fast", x, y),
  setIgnoreMouse: (ignore) => ipcRenderer.send("pet:set-ignore-mouse", Boolean(ignore)),
  startPetDrag: () => ipcRenderer.invoke("pet:drag-start"),
  stepPetDrag: () => ipcRenderer.send("pet:drag-step"),
  endPetDrag: () => ipcRenderer.invoke("pet:drag-end"),
  getAllWorkAreas: () => ipcRenderer.invoke("pet:get-all-work-areas"),
  getVirtualWorkArea: () => ipcRenderer.invoke("pet:get-virtual-work-area"),
  getPetBounds: () => ipcRenderer.invoke("pet:get-bounds"),
  getWorkArea: () => ipcRenderer.invoke("pet:get-work-area"),
  togglePet: (show) => ipcRenderer.invoke("pet:toggle", show),
  hidePet: () => ipcRenderer.invoke("pet:toggle", false),
  switchPet: (petId) => ipcRenderer.invoke("pet:switch", petId),
  setPetRoaming: (enabled) => ipcRenderer.invoke("pet:set-roaming", enabled),
  openBotInMain: (href) => ipcRenderer.invoke("pet:open-main", href),
  openIssuesInMain: () => ipcRenderer.invoke("pet:open-main", "/?view=issues"),
  focusMain: () => ipcRenderer.invoke("pet:focus-main"),
  getPetState: () => ipcRenderer.invoke("pet:get-state"),
  onPetStateChanged: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on(PET_STATE_CHANGED, listener)
    return () => ipcRenderer.removeListener(PET_STATE_CHANGED, listener)
  },
  onPetCommand: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on(PET_COMMAND, listener)
    return () => ipcRenderer.removeListener(PET_COMMAND, listener)
  },
  installUpdate: (dmgUrl, version) =>
    ipcRenderer.invoke("updater:install", dmgUrl, version),
  onUpdateProgress: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on(UPDATER_PROGRESS, listener)
    return () => ipcRenderer.removeListener(UPDATER_PROGRESS, listener)
  },
  onDisplaysChanged: (callback) => {
    const listener = (_event, payload) => {
      if (payload && payload.type === "displays_changed") callback(payload)
    }
    ipcRenderer.on(PET_COMMAND, listener)
    return () => ipcRenderer.removeListener(PET_COMMAND, listener)
  },
})

// Bridge between the BotDeck web pages and the Electron main process.
// Exposed as window.botdeckDesktop (contextIsolation on, no Node in pages).

const { contextBridge, ipcRenderer } = require("electron")

const PET_COMMAND = "pet:command"

contextBridge.exposeInMainWorld("botdeckDesktop", {
  isElectron: true,
  movePetBy: (dx, dy) => ipcRenderer.invoke("pet:move-by", dx, dy),
  setPetPosition: (x, y) => ipcRenderer.invoke("pet:set-position", x, y),
  getPetBounds: () => ipcRenderer.invoke("pet:get-bounds"),
  getWorkArea: () => ipcRenderer.invoke("pet:get-work-area"),
  togglePet: (show) => ipcRenderer.invoke("pet:toggle", show),
  hidePet: () => ipcRenderer.invoke("pet:toggle", false),
  switchPet: (petId) => ipcRenderer.invoke("pet:switch", petId),
  setPetRoaming: (enabled) => ipcRenderer.invoke("pet:set-roaming", enabled),
  openBotInMain: (href) => ipcRenderer.invoke("pet:open-main", href),
  openIssuesInMain: () => ipcRenderer.invoke("pet:open-main", "/?view=issues"),
  focusMain: () => ipcRenderer.invoke("pet:focus-main"),
  onPetCommand: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on(PET_COMMAND, listener)
    return () => ipcRenderer.removeListener(PET_COMMAND, listener)
  },
})

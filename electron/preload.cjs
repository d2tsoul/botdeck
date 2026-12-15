// Bridge between the BotDeck web pages and the Electron main process.
// Exposed as window.botdeckDesktop (contextIsolation on, no Node in pages).

const { contextBridge, ipcRenderer } = require("electron")

const UPDATER_PROGRESS = "updater:progress"

contextBridge.exposeInMainWorld("botdeckDesktop", {
  isElectron: true,
  installUpdate: (dmgUrl, version) =>
    ipcRenderer.invoke("updater:install", dmgUrl, version),
  onUpdateProgress: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on(UPDATER_PROGRESS, listener)
    return () => ipcRenderer.removeListener(UPDATER_PROGRESS, listener)
  },
  // { message, stack?, kind? } → ~/Library/Logs/Ghost/ghost.log (main validates)
  logError: (payload) => ipcRenderer.send("log:error", payload),
  // "/api/media/<uploads|generated>/<file>" → shown in Finder (main validates)
  revealMedia: (mediaPath) => ipcRenderer.invoke("media:reveal", mediaPath),
})

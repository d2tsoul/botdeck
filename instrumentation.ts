// Runs once when the Xiryn server boots
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return

  // Open the database (and apply pending migrations) before the first request
  const { connect } = await import("./db")
  connect()

  // Recover any steering messages that were pending when the server stopped
  const { recoverSteers, recoverTurnDeliveriesOnBoot } =
    await import("./lib/agent/runtime")
  await recoverSteers().catch((error) =>
    console.error("[xiryn] steering: recovery failed:", error)
  )

  // Reconcile interrupted turn deliveries and replay any queued turns
  void recoverTurnDeliveriesOnBoot().catch((error) =>
    console.error("[xiryn] deliveries: boot recovery failed:", error)
  )

  // Periodically deduplicate/demote bot memories and sync per-bot AGENTS.md
  const { startMemoryDistiller } = await import("./lib/agent/memory-distill")
  startMemoryDistiller()

  // Connect to the self-hosted chat relay if configured (no-op otherwise)
  const { syncChatRelay } = await import("./lib/chat-relay/bridge")
  void syncChatRelay().catch((error) =>
    console.error("[xiryn] chat-relay: boot sync failed:", error)
  )

  // The link that opens Xiryn in the person's browser (lib/browser-key.ts).
  // The first start makes its key and opens the link, so nobody has to find it.
  const { browserKey, unlockUrl } = await import("./lib/browser-key")
  const { created } = browserKey()
  console.log(`[xiryn] open Xiryn with this link: ${unlockUrl()}`)
  if (created) {
    const { openInBrowser } = await import("./lib/open-browser")
    openInBrowser(unlockUrl())
  }

  // The local API token for scripts on this computer (lib/local-api-token.ts).
  // Made now so the file is there before any script reads it; never logged.
  const { localApiToken } = await import("./lib/local-api-token")
  localApiToken()

  // One-time vault entries (codes, a card used once) don't outlive a day
  const { sweepVault } = await import("./lib/vault")
  sweepVault()
  setInterval(sweepVault, 60 * 60_000).unref()

  // The issue change feed keeps 30 days of events (lib/issue-events.ts)
  const { pruneIssueEvents } = await import("./lib/issue-events")
  const prune = () => pruneIssueEvents()
  prune()
  setInterval(prune, 60 * 60_000).unref()

  // Resume the Telegram bridge if a bot token is configured
  const { syncTelegram } = await import("./lib/telegram/bridge")
  syncTelegram()

  // Routines: tasks agents run on their own, on a schedule
  const { startRoutines } = await import("./lib/routines")
  startRoutines()

  // Workstations: see whether Docker is there, tidy up after deleted agents,
  // and get the workstation image ready so the first task doesn't wait for it
  const { probeEngine } = await import("./lib/docker")
  const { startWorkstationJanitor } = await import("./lib/workstation")
  const { buildImage, getImageState } = await import("./lib/workstation-image")
  const engine = await probeEngine().catch(() => null)
  startWorkstationJanitor()
  if (engine?.state === "ready") {
    getImageState()
      .then((image) => {
        if (image.state === "absent") {
          console.log("[xiryn] building the agent workstation image (first run only)…")
          return buildImage().then((tag) =>
            console.log(`[xiryn] workstation image ready: ${tag}`)
          )
        }
      })
      .catch((error) => console.error("[xiryn] workstation image:", error))
  }
}

// A route handler or page failed (a 500): print it to stderr, which the
// desktop app writes to ~/Library/Logs/Ghost/ghost.log (electron/server.mjs)
export function onRequestError(
  error: unknown,
  request: { path: string; method: string }
) {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
  console.error(`[xiryn] request error ${request.method} ${request.path}: ${detail}`)
}

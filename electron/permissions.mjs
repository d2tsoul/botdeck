// Pure Chromium permission decisions for the Electron session. No `electron`
// import so tests can load this module directly.

const MEDIA_PERMISSIONS = new Set(["media", "microphone", "audioCapture"])
// Copy buttons need clipboard writes; clipboard reads stay denied
const CLIPBOARD_WRITE = "clipboard-sanitized-write"

// Only Ghost's own loopback server may use these permissions
export function isLoopbackOrigin(url) {
  try {
    const { hostname } = new URL(url)
    return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]"
  } catch {
    return false
  }
}

export function isPermissionAllowed(permission, origin) {
  return (
    (MEDIA_PERMISSIONS.has(permission) || permission === CLIPBOARD_WRITE) &&
    isLoopbackOrigin(origin)
  )
}

/** @returns {"deny" | "grant" | "ask-microphone"} */
export function permissionRequestDecision(permission, origin, details) {
  if (!isPermissionAllowed(permission, origin)) return "deny"
  if (permission === CLIPBOARD_WRITE) return "grant"
  const wantsAudio =
    permission !== "media" ||
    !details?.mediaTypes?.length ||
    details.mediaTypes.includes("audio")
  return wantsAudio ? "ask-microphone" : "deny"
}

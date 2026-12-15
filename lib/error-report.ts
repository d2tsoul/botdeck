// Turn any thrown value into text the owner can paste into a bug report, and
// hand window errors to the desktop log (electron/preload.cjs → logError).

type ErrorLike = Error & { digest?: string }

// Name, message, Next's digest (server errors) and the stack
export function formatErrorReport(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const { digest } = error as ErrorLike
  const lines = [`${error.name}: ${error.message}`]
  if (digest) lines.push(`Digest: ${digest}`)
  // V8 stacks repeat "Name: message" as their first line
  const stack = error.stack?.startsWith(lines[0])
    ? error.stack.slice(lines[0].length).replace(/^\n/, "")
    : error.stack
  if (stack) lines.push(stack)
  return lines.join("\n")
}

type LogErrorPayload = { message: string; stack?: string; kind?: string }
type LogBridge = { logError?: (payload: LogErrorPayload) => void }

// Writes to ~/Library/Logs/Ghost/ghost.log inside Ghost; a no-op in a browser
export function logWindowError(error: unknown, kind?: string) {
  if (typeof window === "undefined") return
  const bridge = (window as unknown as { botdeckDesktop?: LogBridge }).botdeckDesktop
  if (typeof bridge?.logError !== "function") return
  const digest = (error as ErrorLike | null)?.digest
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}${digest ? ` (digest ${digest})` : ""}`
      : String(error)
  try {
    bridge.logError({
      message,
      stack: error instanceof Error ? error.stack : undefined,
      kind,
    })
  } catch {}
}

// Batching helpers for messages sent in a row: prompt shaping, typing status
// labels, and the post-text steer debounce window.

export const BATCH_PROMPT_HEADER =
  "The owner sent these messages in a row. Answer them together in one reply."

// Formats one or more consecutive owner messages into a single prompt.
// One message is returned unchanged; two or more get the batch header followed
// by each message on its own line in send order.
export function batchPrompt(texts: readonly string[]): string {
  if (texts.length === 0) return ""
  if (texts.length === 1) return texts[0]
  return [BATCH_PROMPT_HEADER, ...texts].join("\n")
}

// Visible status text next to the typing dots while a batch grows.
export function batchStatusLabel(count: number): string {
  if (count >= 3) return "Putting it together"
  if (count === 2) return "Thinking it through"
  return "Typing\u2026"
}

// How long post-text steers wait in the debounce window before going out as
// one steer; XIRYN_STEER_BATCH_MS overrides it (tests set it low).
export const STEER_BATCH_MS = 2_000

export function steerBatchMs(): number {
  const raw = process.env.XIRYN_STEER_BATCH_MS
  const ms = Number(raw)
  return raw && Number.isFinite(ms) && ms >= 0 ? ms : STEER_BATCH_MS
}

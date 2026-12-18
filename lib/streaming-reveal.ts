// Smoothed trailing text reveal for streaming markdown bubbles.
// When chunks arrive in bursts (e.g. batched deltas or step chunks), advances
// the rendered prefix smoothly per animation frame so text glides in instead
// of popping abruptly, and snaps immediately once streaming finishes.

export function advanceRevealLength(
  currentLength: number,
  targetText: string,
  elapsedMs = 16.67
): number {
  const targetLength = targetText.length
  if (currentLength >= targetLength) return targetLength
  const behind = targetLength - currentLength
  // Scale smoothly with frame time (clamped to avoid huge jumps on tab switch)
  const frameScale = Math.min(3, Math.max(0.5, elapsedMs / 16.67))
  // Minimum 3 chars/frame for tiny trickles; proportional catch-up (~24%/frame)
  // for large bursts so display never falls far behind fast models
  const step = Math.max(3, Math.ceil(behind * 0.24)) * frameScale
  let next = Math.min(targetLength, currentLength + Math.ceil(step))

  // Prefer snapping to the end of a short word or whitespace within a small
  // lookahead when not catching up on a massive burst, to reduce mid-word jitter
  if (next < targetLength && behind <= 48) {
    const lookahead = Math.min(targetLength, next + 6)
    for (let i = next; i < lookahead; i++) {
      const ch = targetText.charCodeAt(i)
      if (ch === 32 || ch === 10 || ch === 9) {
        next = i + 1
        break
      }
    }
  }
  return next
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

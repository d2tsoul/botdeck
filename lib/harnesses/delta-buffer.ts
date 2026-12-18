// Coalesces high-frequency text-delta chunks before pushing them over SSE to
// React, keeping streaming smooth without flooding the stream or the UI.
// The very first delta of a run flushes immediately (zero TTFT overhead), and
// any non-text chunk or turn end flushes pending text synchronously to preserve
// strict chunk ordering.

export const DEFAULT_DELTA_FLUSH_MS = 40
export const DEFAULT_DELTA_MAX_BYTES = 4096

export type BufferedDelta = {
  id: string
  delta: string
}

export class DeltaBuffer {
  private pendingId: string | null = null
  private pendingText = ""
  private pendingBytes = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private flushedFirst = false

  constructor(
    private readonly onFlush: (item: BufferedDelta) => void,
    private readonly options: {
      flushIntervalMs?: number
      maxBytes?: number
    } = {}
  ) {}

  private get flushIntervalMs(): number {
    if (this.options.flushIntervalMs !== undefined) return this.options.flushIntervalMs
    const raw = process.env.XIRYN_DELTA_FLUSH_MS
    const ms = Number(raw)
    return raw !== undefined && raw !== "" && Number.isFinite(ms) && ms >= 0
      ? ms
      : DEFAULT_DELTA_FLUSH_MS
  }

  private get maxBytes(): number {
    return this.options.maxBytes ?? DEFAULT_DELTA_MAX_BYTES
  }

  push(id: string, delta: string): void {
    if (!delta) return
    // Different text part id: flush the previous part first so order stays exact
    if (this.pendingId !== null && this.pendingId !== id) {
      this.flush()
    }
    this.pendingId = id
    this.pendingText += delta
    this.pendingBytes += Buffer.byteLength(delta, "utf8")

    // Flush the first delta immediately so Time-To-First-Token pays 0 ms delay
    if (
      !this.flushedFirst ||
      this.flushIntervalMs <= 0 ||
      this.pendingBytes >= this.maxBytes
    ) {
      this.flush()
      return
    }
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null
        this.flush()
      }, this.flushIntervalMs)
    }
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.pendingId === null || !this.pendingText) {
      this.pendingId = null
      this.pendingText = ""
      this.pendingBytes = 0
      return
    }
    const item: BufferedDelta = { id: this.pendingId, delta: this.pendingText }
    this.pendingId = null
    this.pendingText = ""
    this.pendingBytes = 0
    this.flushedFirst = true
    this.onFlush(item)
  }

  dispose(): void {
    this.flush()
  }
}

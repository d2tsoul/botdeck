// Zoom and pan math for the picture viewer (components/ghost/image-viewer.tsx).
//
// A view is { scale, x, y }: scale 1 is the picture's natural size (100%),
// and (x, y) moves the picture's centre away from the stage's centre, in px.
// Points are in stage coordinates (0, 0 is the stage's top-left corner).

export type Size = { width: number; height: number }
export type Point = { x: number; y: number }
export type View = { scale: number; x: number; y: number }

// Zoom tops out at 8× the natural size (or at fit, if fit is already above)
export const MAX_ZOOM = 8
// +/− buttons and keys multiply or divide the scale by this
export const ZOOM_STEP = 1.25
// At least this much of the picture (or all of it, if smaller) stays in view
export const PAN_KEEP = 64
// Room left around the picture at fit
export const FIT_MARGIN = 24

const EPSILON = 1e-6

// Contain: the largest scale at which the whole picture fits the stage
export function fitScale(natural: Size, viewport: Size, margin = FIT_MARGIN): number {
  if (natural.width <= 0 || natural.height <= 0) return 1
  const width = Math.max(1, viewport.width - 2 * margin)
  const height = Math.max(1, viewport.height - 2 * margin)
  return Math.min(width / natural.width, height / natural.height)
}

export function maxScale(fit: number): number {
  return Math.max(fit, MAX_ZOOM)
}

export function clampScale(scale: number, fit: number): number {
  return Math.min(maxScale(fit), Math.max(fit, scale))
}

export function isAboveFit(scale: number, fit: number): boolean {
  return scale > fit * (1 + EPSILON)
}

export function fitView(natural: Size, viewport: Size): View {
  return { scale: fitScale(natural, viewport), x: 0, y: 0 }
}

// One axis: keep min(PAN_KEEP, shown size) of the picture inside [0, length]
function clampAxis(offset: number, shown: number, length: number): number {
  const keep = Math.min(PAN_KEEP, shown)
  const low = keep - length / 2 - shown / 2
  const high = length / 2 + shown / 2 - keep
  return Math.min(high, Math.max(low, offset))
}

export function clampPan(view: View, natural: Size, viewport: Size): View {
  return {
    scale: view.scale,
    x: clampAxis(view.x, natural.width * view.scale, viewport.width),
    y: clampAxis(view.y, natural.height * view.scale, viewport.height),
  }
}

// Zoom to `scale` (clamped to [fit, max]) so the picture pixel under `point`
// stays under it. Back at fit the picture is centred again.
export function zoomAt(
  view: View,
  scale: number,
  point: Point,
  natural: Size,
  viewport: Size
): View {
  const fit = fitScale(natural, viewport)
  const next = clampScale(scale, fit)
  if (!isAboveFit(next, fit)) return { scale: fit, x: 0, y: 0 }
  const ratio = next / view.scale
  const cx = point.x - viewport.width / 2
  const cy = point.y - viewport.height / 2
  return clampPan(
    { scale: next, x: cx - (cx - view.x) * ratio, y: cy - (cy - view.y) * ratio },
    natural,
    viewport
  )
}

// One +/− step (direction 1 zooms in, -1 out), around `point` or the centre
export function stepZoom(
  view: View,
  direction: 1 | -1,
  natural: Size,
  viewport: Size,
  point: Point = { x: viewport.width / 2, y: viewport.height / 2 }
): View {
  return zoomAt(view, view.scale * ZOOM_STEP ** direction, point, natural, viewport)
}

// Double-click: fit ↔ 100%, centred on the pointer
export function toggleZoom(
  view: View,
  point: Point,
  natural: Size,
  viewport: Size
): View {
  const fit = fitScale(natural, viewport)
  if (isAboveFit(view.scale, fit)) return fitView(natural, viewport)
  return zoomAt(view, 1, point, natural, viewport)
}

// Drag by (dx, dy) from `start`; nothing moves at fit
export function panBy(
  start: View,
  dx: number,
  dy: number,
  natural: Size,
  viewport: Size
): View {
  if (!isAboveFit(start.scale, fitScale(natural, viewport))) return start
  return clampPan({ ...start, x: start.x + dx, y: start.y + dy }, natural, viewport)
}

// Ctrl/⌘ + wheel and trackpad pinch: smooth factor, one notch at most ×/÷ ~1.65
export function wheelZoomFactor(deltaY: number): number {
  return Math.exp(-Math.max(-50, Math.min(50, deltaY)) * 0.01)
}

export function zoomPercent(scale: number): string {
  return `${Math.round(scale * 100)}%`
}

// Same rules as app/api/media/[...path]/route.ts
const MEDIA_PATH = /^\/api\/media\/(uploads|generated)\/([A-Za-z0-9_-]+\.[A-Za-z0-9]+)$/

// "/api/media/<uploads|generated>/<safe name>" for a local media src, else null
export function mediaPathOf(src: string, origin?: string): string | null {
  let url: URL
  try {
    url = new URL(src, "http://local.invalid")
  } catch {
    return null
  }
  const sameOrigin =
    url.origin === "http://local.invalid" ||
    (origin !== undefined && url.origin === origin)
  if (!sameOrigin || url.search || url.hash) return null
  return MEDIA_PATH.test(url.pathname) ? url.pathname : null
}

// The image's own name, else its media file name, else picture.png
export function downloadNameOf(image: { src: string; name?: string | null }): string {
  const name = image.name?.trim()
  if (name) return name
  const media = mediaPathOf(image.src)
  return media ? media.slice(media.lastIndexOf("/") + 1) : "picture.png"
}

// The clipboard takes PNG; anything else is re-encoded through a canvas
export function needsPngReencode(type: string): boolean {
  return type.toLowerCase() !== "image/png"
}

// ←/→ stop at the ends instead of wrapping
export function stepIndex(index: number, direction: 1 | -1, count: number): number {
  return Math.min(count - 1, Math.max(0, index + direction))
}

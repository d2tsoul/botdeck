"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  FolderOpenIcon,
  MinusIcon,
  PlusIcon,
  XIcon,
} from "lucide-react"

import { Dialog, DialogOverlay, DialogPortal } from "@/components/ui/dialog"
import { toast } from "@/components/ui/toast"
import {
  downloadNameOf,
  fitView,
  fitScale,
  isAboveFit,
  maxScale,
  mediaPathOf,
  needsPngReencode,
  panBy,
  stepIndex,
  stepZoom,
  toggleZoom,
  wheelZoomFactor,
  zoomAt,
  zoomPercent,
  type Point,
  type Size,
  type View,
} from "@/lib/image-viewer"

// Full-window picture viewer: dark backdrop, the picture fitted and centred,
// zoom from fit to 8× (wheel/pinch around the pointer, +/−, 0, double-click),
// drag to pan, Copy / Save / Open in Finder, ←/→ between a message's pictures.
// It reuses the src that is already loaded, so it opens with no new request.

export type ViewerImage = { src: string; name?: string | null; alt?: string | null }

type RevealBridge = { revealMedia?: (path: string) => Promise<unknown> }

function revealBridge(): RevealBridge["revealMedia"] {
  if (typeof window === "undefined") return undefined
  return (window as unknown as { botdeckDesktop?: RevealBridge }).botdeckDesktop
    ?.revealMedia
}

async function pngBlobOf(src: string): Promise<Blob> {
  const blob = await (await fetch(src)).blob()
  if (!needsPngReencode(blob.type)) return blob
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement("canvas")
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (png) => (png ? resolve(png) : reject(new Error("PNG encode failed"))),
      "image/png"
    )
  )
}

function savePicture(image: ViewerImage) {
  const link = document.createElement("a")
  link.href = image.src
  link.download = downloadNameOf(image)
  document.body.append(link)
  link.click()
  link.remove()
}

// One viewer per group of pictures (a message, the composer, a screenshot).
// open(index, trigger) shows it; focus goes back to `trigger` on close.
export function useImageViewer(images: readonly ViewerImage[]) {
  const [index, setIndex] = React.useState<number | null>(null)
  const trigger = React.useRef<HTMLElement | null>(null)
  const open = React.useCallback((at: number, from?: HTMLElement | null) => {
    trigger.current = from ?? null
    setIndex(at)
  }, [])
  const shown = index === null ? null : Math.min(index, images.length - 1)
  const viewer =
    shown !== null && shown >= 0 ? (
      <ImageViewer
        images={images}
        index={shown}
        onIndexChange={setIndex}
        onClose={() => setIndex(null)}
        finalFocus={trigger}
      />
    ) : null
  return { open, viewer }
}

const TOOL_BUTTON =
  "grid h-8 min-w-8 place-items-center rounded-full px-2 text-[13px] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)] disabled:opacity-35 disabled:hover:bg-transparent"

export function ImageViewer({
  images,
  index,
  onIndexChange,
  onClose,
  finalFocus,
}: {
  images: readonly ViewerImage[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  finalFocus?: React.RefObject<HTMLElement | null>
}) {
  const image = images[index]
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const [loaded, setLoaded] = React.useState<{ src: string; size: Size } | null>(null)
  const [viewport, setViewport] = React.useState<Size | null>(null)
  const [stored, setStored] = React.useState<{ key: string; view: View } | null>(null)
  const [copied, setCopied] = React.useState(false)

  const natural = loaded?.src === image.src ? loaded.size : null
  // A new picture, or a new stage size, starts again at fit
  const key =
    natural && viewport
      ? `${image.src}|${natural.width}x${natural.height}|${viewport.width}x${viewport.height}`
      : null
  const view =
    natural && viewport
      ? stored?.key === key
        ? stored.view
        : fitView(natural, viewport)
      : null

  // The src is already loaded, so the size is usually known at once
  const readNatural = React.useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth > 0)
      setLoaded({
        src: img.getAttribute("src") ?? "",
        size: { width: img.naturalWidth, height: img.naturalHeight },
      })
  }, [])

  const stage = React.useCallback((element: HTMLDivElement | null) => {
    stageRef.current = element
    if (!element) return
    const measure = () =>
      setViewport({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const update = React.useCallback(
    (change: (view: View, natural: Size, viewport: Size) => View) => {
      if (!natural || !viewport || !key) return
      setStored((current) => ({
        key,
        view: change(
          current?.key === key ? current.view : fitView(natural, viewport),
          natural,
          viewport
        ),
      }))
    },
    [natural, viewport, key]
  )

  const stagePoint = React.useCallback((clientX: number, clientY: number): Point => {
    const rect = stageRef.current?.getBoundingClientRect()
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) }
  }, [])

  // Native and non-passive, so the page behind never scrolls
  React.useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const point = stagePoint(event.clientX, event.clientY)
      if (event.ctrlKey || event.metaKey) {
        const factor = wheelZoomFactor(event.deltaY)
        update((v, n, vp) => zoomAt(v, v.scale * factor, point, n, vp))
      } else {
        update((v, n, vp) => panBy(v, -event.deltaX, -event.deltaY, n, vp))
      }
    }
    stage.addEventListener("wheel", onWheel, { passive: false })
    return () => stage.removeEventListener("wheel", onWheel)
  }, [stagePoint, update])

  const go = (direction: 1 | -1) => {
    const next = stepIndex(index, direction, images.length)
    if (next !== index) onIndexChange(next)
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const actions: Record<string, () => void> = {
      "+": () => update((v, n, vp) => stepZoom(v, 1, n, vp)),
      "=": () => update((v, n, vp) => stepZoom(v, 1, n, vp)),
      "-": () => update((v, n, vp) => stepZoom(v, -1, n, vp)),
      "0": () => update((_, n, vp) => fitView(n, vp)),
      ArrowLeft: () => go(-1),
      ArrowRight: () => go(1),
    }
    const action = actions[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }

  // Drag to pan above fit; a click (no drag) on the backdrop closes
  const drag = React.useRef<{
    id: number
    start: Point
    from: View
    moved: boolean
    onBackdrop: boolean
  } | null>(null)
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !view) return
    drag.current = {
      id: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      from: view,
      moved: false,
      onBackdrop: event.target === event.currentTarget,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || current.id !== event.pointerId) return
    const dx = event.clientX - current.start.x
    const dy = event.clientY - current.start.y
    if (Math.hypot(dx, dy) > 3) current.moved = true
    update((_, n, vp) => panBy(current.from, dx, dy, n, vp))
  }
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || current.id !== event.pointerId) return
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    if (event.type === "pointerup" && current.onBackdrop && !current.moved) onClose()
  }

  const copy = async () => {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": pngBlobOf(image.src) }),
      ])
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.add({ type: "error", title: "Couldn't copy to the clipboard" })
    }
  }

  const reveal = revealBridge()
  const mediaPath = mediaPathOf(
    image.src,
    typeof window === "undefined" ? undefined : window.location.origin
  )

  const fit = natural && viewport ? fitScale(natural, viewport) : 1
  const zoomed = view ? isAboveFit(view.scale, fit) : false
  const atMax = view ? !isAboveFit(maxScale(fit), view.scale) : true
  const many = images.length > 1

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPortal>
        <DialogOverlay className="bg-[var(--ground)] supports-backdrop-filter:backdrop-blur-none" />
        <DialogPrimitive.Popup
          data-testid="image-viewer"
          finalFocus={finalFocus}
          onKeyDown={onKeyDown}
          className="fixed inset-0 z-50 flex flex-col bg-[var(--ground)] outline-none"
        >
          <DialogPrimitive.Title className="sr-only">
            {image.alt || image.name || "Picture"}
          </DialogPrimitive.Title>
          <div
            role="toolbar"
            aria-label="Picture"
            className="relative z-10 flex h-14 shrink-0 items-center justify-center gap-1 border-b border-[var(--line)] bg-[var(--surface)] px-3"
          >
            {many && (
              <>
                <button
                  type="button"
                  aria-label="Previous picture"
                  title="Previous picture"
                  disabled={index === 0}
                  onClick={() => go(-1)}
                  className={TOOL_BUTTON}
                >
                  <ChevronLeftIcon className="size-4" />
                </button>
                <span className="px-1 text-[12px] text-[var(--ink-muted)] tabular-nums">
                  {index + 1} / {images.length}
                </span>
                <button
                  type="button"
                  aria-label="Next picture"
                  title="Next picture"
                  disabled={index === images.length - 1}
                  onClick={() => go(1)}
                  className={TOOL_BUTTON}
                >
                  <ChevronRightIcon className="size-4" />
                </button>
                <span className="mx-1 h-5 w-px bg-[var(--track)]" />
              </>
            )}
            <button
              type="button"
              aria-label="Zoom out"
              title="Zoom out (−)"
              disabled={!zoomed}
              onClick={() => update((v, n, vp) => stepZoom(v, -1, n, vp))}
              className={TOOL_BUTTON}
            >
              <MinusIcon className="size-4" />
            </button>
            <span
              data-testid="image-viewer-zoom"
              aria-live="polite"
              className="w-12 text-center text-[12px] text-[var(--ink-2)] tabular-nums"
            >
              {view ? zoomPercent(view.scale) : ""}
            </span>
            <button
              type="button"
              aria-label="Zoom in"
              title="Zoom in (+)"
              disabled={atMax}
              onClick={() => update((v, n, vp) => stepZoom(v, 1, n, vp))}
              className={TOOL_BUTTON}
            >
              <PlusIcon className="size-4" />
            </button>
            <button
              type="button"
              title="Fit to window (0)"
              onClick={() => update((_, n, vp) => fitView(n, vp))}
              className={TOOL_BUTTON}
            >
              Fit
            </button>
            <span className="mx-1 h-5 w-px bg-[var(--track)]" />
            <button
              type="button"
              aria-label="Copy picture"
              title="Copy picture"
              onClick={() => void copy()}
              className={TOOL_BUTTON}
            >
              {copied ? (
                <CheckIcon className="size-4" />
              ) : (
                <CopyIcon className="size-4" />
              )}
            </button>
            <button
              type="button"
              aria-label="Save"
              title="Save"
              onClick={() => savePicture(image)}
              className={TOOL_BUTTON}
            >
              <DownloadIcon className="size-4" />
            </button>
            {reveal && mediaPath && (
              <button
                type="button"
                aria-label="Open in Finder"
                title="Open in Finder"
                onClick={() => void reveal(mediaPath).catch(() => {})}
                className={TOOL_BUTTON}
              >
                <FolderOpenIcon className="size-4" />
              </button>
            )}
            <DialogPrimitive.Close
              aria-label="Close"
              title="Close (Esc)"
              className={`${TOOL_BUTTON} absolute right-3`}
            >
              <XIcon className="size-4" />
            </DialogPrimitive.Close>
          </div>
          <div
            ref={stage}
            data-testid="image-viewer-stage"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={(event) => {
              const point = stagePoint(event.clientX, event.clientY)
              update((v, n, vp) => toggleZoom(v, point, n, vp))
            }}
            className={`relative min-h-0 flex-1 touch-none overflow-hidden select-none ${
              zoomed ? "cursor-grab active:cursor-grabbing" : ""
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- same src as the thumbnail, already loaded */}
            <img
              key={image.src}
              ref={readNatural}
              src={image.src}
              alt={image.alt || image.name || "Picture"}
              draggable={false}
              onLoad={(event) => readNatural(event.currentTarget)}
              style={{
                width: natural?.width,
                height: natural?.height,
                maxWidth: "none",
                visibility: view ? "visible" : "hidden",
                transform: view
                  ? `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.scale})`
                  : "translate(-50%, -50%)",
              }}
              className="absolute top-1/2 left-1/2 origin-center will-change-transform"
            />
          </div>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  )
}

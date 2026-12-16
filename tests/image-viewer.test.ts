import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  clampPan,
  clampScale,
  downloadNameOf,
  FIT_MARGIN,
  fitScale,
  fitView,
  MAX_ZOOM,
  mediaPathOf,
  needsPngReencode,
  PAN_KEEP,
  panBy,
  stepIndex,
  stepZoom,
  toggleZoom,
  wheelZoomFactor,
  ZOOM_STEP,
  zoomAt,
  zoomPercent,
  type Size,
  type View,
} from "@/lib/image-viewer"

const viewport: Size = { width: 1000 + 2 * FIT_MARGIN, height: 600 + 2 * FIT_MARGIN }
const natural: Size = { width: 2000, height: 1000 }
// Width-bound: 1000 / 2000
const FIT = 0.5

// Where a picture pixel shows on the stage
function onStage(view: View, pixel: { x: number; y: number }, size = natural) {
  return {
    x: viewport.width / 2 + view.x + (pixel.x - size.width / 2) * view.scale,
    y: viewport.height / 2 + view.y + (pixel.y - size.height / 2) * view.scale,
  }
}

// The picture pixel under a stage point
function pixelAt(view: View, point: { x: number; y: number }, size = natural) {
  return {
    x: (point.x - viewport.width / 2 - view.x) / view.scale + size.width / 2,
    y: (point.y - viewport.height / 2 - view.y) / view.scale + size.height / 2,
  }
}

describe("fitScale", () => {
  it("contains the picture inside the stage minus the margin", () => {
    expect(fitScale(natural, viewport)).toBe(FIT)
    expect(fitScale({ width: 500, height: 1200 }, viewport)).toBe(0.5)
  })

  it("scales small pictures up to fit", () => {
    expect(fitScale({ width: 100, height: 60 }, viewport)).toBe(10)
  })

  it("treats an unknown size as 100%", () => {
    expect(fitScale({ width: 0, height: 0 }, viewport)).toBe(1)
  })

  it("starts centred at fit", () => {
    expect(fitView(natural, viewport)).toEqual({ scale: FIT, x: 0, y: 0 })
  })
})

describe("clampScale", () => {
  it("keeps the scale between fit and 8×", () => {
    expect(clampScale(0.1, FIT)).toBe(FIT)
    expect(clampScale(2, FIT)).toBe(2)
    expect(clampScale(20, FIT)).toBe(MAX_ZOOM)
  })

  it("makes fit the only level when fit is above 8×", () => {
    expect(clampScale(1, 12)).toBe(12)
    expect(clampScale(50, 12)).toBe(12)
  })
})

describe("zoomAt", () => {
  it("keeps the picture pixel under the pointer", () => {
    const start = fitView(natural, viewport)
    const point = { x: 200, y: 150 }
    const before = pixelAt(start, point)
    const zoomed = zoomAt(start, 2, point, natural, viewport)
    expect(zoomed.scale).toBe(2)
    const after = onStage(zoomed, before)
    expect(after.x).toBeCloseTo(point.x)
    expect(after.y).toBeCloseTo(point.y)
  })

  it("clamps to 8× and recentres at fit", () => {
    const start = fitView(natural, viewport)
    expect(zoomAt(start, 100, { x: 10, y: 10 }, natural, viewport).scale).toBe(MAX_ZOOM)
    const panned = { scale: 3, x: 400, y: -200 }
    expect(zoomAt(panned, 0.01, { x: 0, y: 0 }, natural, viewport)).toEqual({
      scale: FIT,
      x: 0,
      y: 0,
    })
  })

  it("does nothing when fit is already above 8×", () => {
    const tiny = { width: 10, height: 6 }
    const start = fitView(tiny, viewport)
    expect(start.scale).toBe(100)
    expect(zoomAt(start, 200, { x: 5, y: 5 }, tiny, viewport)).toEqual(start)
  })
})

describe("stepZoom", () => {
  it("zooms in and out by ×1.25 around the centre", () => {
    const start = fitView(natural, viewport)
    const zoomedIn = stepZoom(start, 1, natural, viewport)
    expect(zoomedIn).toEqual({ scale: FIT * ZOOM_STEP, x: 0, y: 0 })
    const back = stepZoom(zoomedIn, -1, natural, viewport)
    expect(back.scale).toBeCloseTo(FIT)
  })

  it("stops at fit going out and at 8× going in", () => {
    const start = fitView(natural, viewport)
    expect(stepZoom(start, -1, natural, viewport)).toEqual(start)
    expect(stepZoom({ scale: 7.9, x: 0, y: 0 }, 1, natural, viewport).scale).toBe(
      MAX_ZOOM
    )
  })

  it("shows the rounded percent", () => {
    expect(zoomPercent(FIT)).toBe("50%")
    expect(zoomPercent(0.4296)).toBe("43%")
    expect(zoomPercent(FIT * ZOOM_STEP)).toBe("63%")
  })
})

describe("toggleZoom", () => {
  it("goes from fit to 100% on the pointer and back to fit", () => {
    const start = fitView(natural, viewport)
    const point = { x: 300, y: 200 }
    const before = pixelAt(start, point)
    const full = toggleZoom(start, point, natural, viewport)
    expect(full.scale).toBe(1)
    const after = onStage(full, before)
    expect(after.x).toBeCloseTo(point.x)
    expect(after.y).toBeCloseTo(point.y)
    expect(toggleZoom(full, point, natural, viewport)).toEqual(start)
  })
})

describe("clampPan / panBy", () => {
  it("keeps 64 px of a large picture inside the stage on each axis", () => {
    const view = clampPan({ scale: 2, x: 99_999, y: -99_999 }, natural, viewport)
    const left = viewport.width / 2 + view.x - (natural.width * 2) / 2
    const bottom = viewport.height / 2 + view.y + (natural.height * 2) / 2
    expect(viewport.width - left).toBe(PAN_KEEP)
    expect(bottom).toBe(PAN_KEEP)
  })

  it("keeps all of a picture smaller than 64 px inside", () => {
    const small = { width: 40, height: 20 }
    const view = clampPan({ scale: 1, x: 99_999, y: 99_999 }, small, viewport)
    const right = viewport.width / 2 + view.x + small.width / 2
    const bottom = viewport.height / 2 + view.y + small.height / 2
    expect(right).toBe(viewport.width)
    expect(bottom).toBe(viewport.height)
  })

  it("pans above fit and does nothing at fit", () => {
    const start = fitView(natural, viewport)
    expect(panBy(start, 50, 50, natural, viewport)).toBe(start)
    expect(panBy({ scale: 2, x: 0, y: 0 }, 50, -30, natural, viewport)).toEqual({
      scale: 2,
      x: 50,
      y: -30,
    })
  })
})

describe("wheelZoomFactor", () => {
  it("zooms in on wheel up / pinch out and out on wheel down", () => {
    expect(wheelZoomFactor(-10)).toBeGreaterThan(1)
    expect(wheelZoomFactor(10)).toBeLessThan(1)
    expect(wheelZoomFactor(0)).toBe(1)
    expect(wheelZoomFactor(-1000)).toBe(wheelZoomFactor(-50))
  })
})

describe("mediaPathOf", () => {
  it("accepts local uploads and generated pictures", () => {
    expect(mediaPathOf("/api/media/generated/cat.png")).toBe(
      "/api/media/generated/cat.png"
    )
    expect(
      mediaPathOf(
        "http://127.0.0.1:6796/api/media/uploads/a_1-b.jpg",
        "http://127.0.0.1:6796"
      )
    ).toBe("/api/media/uploads/a_1-b.jpg")
  })

  it("rejects anything else", () => {
    for (const src of [
      "data:image/png;base64,AAAA",
      "blob:http://127.0.0.1:6796/abc",
      "https://example.com/api/media/generated/cat.png",
      "/api/media/other/cat.png",
      "/api/media/generated/../x.png",
      "/api/media/generated/a%2Fb.png",
      "/api/media/generated/cat.png?x=1",
      "/api/media/generated/sub/cat.png",
      "/api/media/generated/noext",
    ]) {
      expect(mediaPathOf(src, "http://127.0.0.1:6796")).toBeNull()
    }
  })
})

describe("downloadNameOf", () => {
  it("uses the image's own name, then the media file name, then picture.png", () => {
    expect(downloadNameOf({ src: "blob:x", name: "shot.jpg" })).toBe("shot.jpg")
    expect(downloadNameOf({ src: "/api/media/generated/abc.png" })).toBe("abc.png")
    expect(downloadNameOf({ src: "data:image/png;base64,AAAA", name: " " })).toBe(
      "picture.png"
    )
  })
})

describe("needsPngReencode / stepIndex", () => {
  it("re-encodes only non-PNG pictures", () => {
    expect(needsPngReencode("image/png")).toBe(false)
    expect(needsPngReencode("image/jpeg")).toBe(true)
    expect(needsPngReencode("")).toBe(true)
  })

  it("moves between pictures and stops at the ends", () => {
    expect(stepIndex(0, 1, 3)).toBe(1)
    expect(stepIndex(2, 1, 3)).toBe(2)
    expect(stepIndex(0, -1, 3)).toBe(0)
  })
})

describe("ImageViewer chrome", () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, "..", "components/ghost/image-viewer.tsx"),
    "utf8"
  )
  const classNameAfter = (marker: string) => {
    const at = source.indexOf(marker)
    expect(at).toBeGreaterThanOrEqual(0)
    const match = /className=(?:"([^"]*)"|\{`([^`]*)`\})/.exec(source.slice(at))
    return match?.[1] ?? match?.[2] ?? ""
  }

  it("gives the toolbar a solid surface with a hairline under it", () => {
    const toolbar = classNameAfter('role="toolbar"')
    expect(toolbar).toContain("bg-[var(--surface)]")
    expect(toolbar).toContain("border-b")
    expect(toolbar).toContain("border-[var(--line)]")
    expect(toolbar).not.toMatch(/bg-transparent|backdrop-blur|opacity-|\/\d+/)
  })

  it("makes the backdrop and popup fully opaque without the default blur", () => {
    const overlay = classNameAfter("<DialogOverlay")
    expect(overlay).toMatch(/\bbg-\S+/)
    expect(overlay.match(/\bbg-\S+/)?.[0]).not.toContain("/")
    expect(overlay).toContain("supports-backdrop-filter:backdrop-blur-none")
    const popup = classNameAfter('data-testid="image-viewer"')
    expect(popup).toContain(overlay.match(/\bbg-\S+/)?.[0])
  })

  it("uses no white/ or black/ alpha utilities", () => {
    expect(source).not.toMatch(/\b(?:bg|text|border)-(?:white|black)\/\d+/)
  })

  it("styles tool buttons with theme tokens", () => {
    const toolButton = /const TOOL_BUTTON =\s*"([^"]*)"/.exec(source)?.[1] ?? ""
    expect(toolButton).toContain("text-[var(--ink-2)]")
    expect(toolButton).toContain("hover:bg-[var(--fill)]")
    expect(toolButton).toContain("hover:text-[var(--ink)]")
    expect(toolButton).toContain("disabled:opacity-35")
    expect(toolButton).toContain("disabled:hover:bg-transparent")
  })
})

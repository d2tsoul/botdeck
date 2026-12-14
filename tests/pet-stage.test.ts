import fs from "node:fs"
import path from "node:path"

import { isValidElement, type ReactElement } from "react"
import { describe, expect, it } from "vitest"

import {
  clampPetToDisplays,
  computeVirtualWorkArea,
  PET_WINDOW_SIZE,
  // @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
} from "../electron/pet-window.mjs"

import PetPage from "@/app/pet/page"
import { parseDesktopPetState } from "@/components/pet/desktop-pet-launcher"
import {
  clampFloatingPosition,
  DEFAULT_PET_ID,
  ELECTRON_QUICK_MENU_INSET_PX,
  getElectronQuickMenuRect,
  getPetQuickMenuLayout,
  isOpaquePixel,
  isPrimaryButtonHeld,
  PET_HIT_ALPHA_THRESHOLD,
  PetStage,
  resolveNextPetId,
  resolvePetStageParams as resolvePetStageParamsFromComponent,
  shouldIgnoreMouse,
} from "@/components/pet/pet-stage"
import {
  DEFAULT_PET_ID as LIB_DEFAULT_PET_ID,
  resolvePetStageParams,
} from "@/lib/pet-stage-params"

describe("pet-stage-params module", () => {
  it("is re-exported from the pet-stage component for backward compatibility", () => {
    expect(resolvePetStageParamsFromComponent).toBe(resolvePetStageParams)
    expect(DEFAULT_PET_ID).toBe(LIB_DEFAULT_PET_ID)
  })
})

describe("PetPage server component", () => {
  it("resolves electron mode and pet id into a PetStage element", async () => {
    const element = (await PetPage({
      searchParams: Promise.resolve({ mode: "electron", pet: "verdia" }),
    })) as ReactElement<{ mode: string; initialPetId: string }>
    expect(isValidElement(element)).toBe(true)
    expect(element.type).toBe(PetStage)
    expect(element.props).toEqual({ mode: "electron", initialPetId: "verdia" })
  })

  it("falls back to floating mode and the default pet for invalid params", async () => {
    const element = (await PetPage({
      searchParams: Promise.resolve({ mode: "bogus", pet: "../etc" }),
    })) as ReactElement<{ mode: string; initialPetId: string }>
    expect(isValidElement(element)).toBe(true)
    expect(element.props).toEqual({ mode: "floating", initialPetId: DEFAULT_PET_ID })
  })
})

describe("resolvePetStageParams", () => {
  it("defaults to floating mode and verdia when params are missing", () => {
    expect(resolvePetStageParams()).toEqual({ mode: "floating", petId: DEFAULT_PET_ID })
    expect(resolvePetStageParams(null)).toEqual({
      mode: "floating",
      petId: DEFAULT_PET_ID,
    })
    expect(resolvePetStageParams({})).toEqual({
      mode: "floating",
      petId: DEFAULT_PET_ID,
    })
  })

  it("parses valid electron and floating modes case-insensitively", () => {
    expect(resolvePetStageParams({ mode: "electron" })).toEqual({
      mode: "electron",
      petId: "verdia",
    })
    expect(resolvePetStageParams({ mode: "  ELECTRON " })).toEqual({
      mode: "electron",
      petId: "verdia",
    })
    expect(resolvePetStageParams({ mode: "floating" })).toEqual({
      mode: "floating",
      petId: "verdia",
    })
  })

  it("falls back to floating for unknown modes", () => {
    expect(resolvePetStageParams({ mode: "desktop" }).mode).toBe("floating")
    expect(resolvePetStageParams({ mode: "" }).mode).toBe("floating")
  })

  it("accepts valid pet slugs and normalizes case and whitespace", () => {
    expect(resolvePetStageParams({ pet: "gpt-chan" })).toEqual({
      mode: "floating",
      petId: "gpt-chan",
    })
    expect(resolvePetStageParams({ pet: "  GPT-Chan  " })).toEqual({
      mode: "floating",
      petId: "gpt-chan",
    })
    expect(resolvePetStageParams({ petId: "verdia-2" })).toEqual({
      mode: "floating",
      petId: "verdia-2",
    })
  })

  it("reads the first value from Next.js string[] searchParams", () => {
    expect(
      resolvePetStageParams({
        mode: ["electron", "floating"],
        pet: ["gpt-chan", "verdia"],
      })
    ).toEqual({
      mode: "electron",
      petId: "gpt-chan",
    })
  })

  it("supports URLSearchParams inputs", () => {
    const query = new URLSearchParams("mode=electron&pet=gpt-chan")
    expect(resolvePetStageParams(query)).toEqual({
      mode: "electron",
      petId: "gpt-chan",
    })
  })

  it("falls back to verdia for invalid or unsafe pet ids", () => {
    for (const invalid of [
      "",
      "   ",
      "../etc/passwd",
      "verdia/spritesheet",
      "pet_with_underscore",
      "pet with spaces",
      "a".repeat(41),
    ]) {
      expect(resolvePetStageParams({ pet: invalid }).petId).toBe("verdia")
    }
  })
})

describe("clampFloatingPosition", () => {
  it("keeps coordinates inside the viewport unchanged", () => {
    expect(clampFloatingPosition(120, 300, 192, 208, 1280, 720)).toEqual({
      x: 120,
      y: 300,
    })
  })

  it("clamps negative coordinates to zero", () => {
    expect(clampFloatingPosition(-40, -10, 192, 208, 1280, 720)).toEqual({
      x: 0,
      y: 0,
    })
  })

  it("clamps coordinates that overflow the right or bottom edge", () => {
    expect(clampFloatingPosition(1200, 700, 192, 208, 1280, 720)).toEqual({
      x: 1088,
      y: 512,
    })
  })

  it("clamps to zero when the pet is larger than the viewport", () => {
    expect(clampFloatingPosition(50, 50, 300, 400, 200, 200)).toEqual({
      x: 0,
      y: 0,
    })
  })

  it("handles non-finite inputs safely", () => {
    expect(
      clampFloatingPosition(Number.NaN, Number.POSITIVE_INFINITY, 192, 208, 1000, 800)
    ).toEqual({
      x: 0,
      y: 0,
    })
    expect(clampFloatingPosition(50, 50, Number.NaN, -10, 1000, 800)).toEqual({
      x: 50,
      y: 50,
    })
  })
})

describe("multi-monitor desktop roaming", () => {
  const size = { width: 192, height: 208 }
  const left = { x: -2560, y: -300, width: 2560, height: 1415 }
  const laptop = { x: 0, y: 38, width: 1512, height: 944 }
  const displays = [laptop, left]

  it("spans every monitor so roaming is never walled in by one display", () => {
    const area = computeVirtualWorkArea(displays)
    expect(area.minX).toBe(-2560)
    expect(area.maxX).toBe(1512)
    expect(area.minY).toBe(-300)
    expect(area.maxY).toBe(1115)
  })

  it("keeps every roam step across the virtual range on a real display", () => {
    const area = computeVirtualWorkArea(displays)
    const y = 700
    for (let x = area.minX; x <= area.maxX - size.width; x += 97) {
      const next = clampPetToDisplays(x, y, size, displays)
      // She may straddle the shared seam, but her center is always on a display
      const centerX = next.x + size.width / 2
      const centerY = next.y + size.height / 2
      const host = displays.find(
        (d) =>
          centerX >= d.x &&
          centerY >= d.y &&
          centerX <= d.x + d.width &&
          centerY <= d.y + d.height
      )
      expect(host).toBeDefined()
      expect(Math.abs(next.x - x)).toBeLessThanOrEqual(size.width / 2)
    }
  })

  it("drags from the laptop onto a negative-x monitor at a lower height", () => {
    // Valid only on the taller left monitor
    expect(clampPetToDisplays(-1000, 900, size, displays)).toEqual({ x: -1000, y: 900 })
    // Same height on the laptop gets pulled above its dock
    expect(clampPetToDisplays(600, 900, size, displays)).toEqual({
      x: 600,
      y: 38 + 944 - 208,
    })
  })
})

describe("electron quick menu geometry", () => {
  it("keeps the menu rect strictly inside the 220×260 pet window", () => {
    const rect = getElectronQuickMenuRect(PET_WINDOW_SIZE)
    expect(rect.top).toBeGreaterThanOrEqual(0)
    expect(rect.left).toBeGreaterThanOrEqual(0)
    expect(rect.right).toBeLessThanOrEqual(220)
    expect(rect.bottom).toBeLessThanOrEqual(260)
    expect(rect).toEqual({ top: 6, left: 6, right: 214, bottom: 254 })
  })

  it("never inverts the rect for degenerate viewports", () => {
    const rect = getElectronQuickMenuRect({ width: 0, height: 0 })
    expect(rect.right).toBeGreaterThanOrEqual(rect.left)
    expect(rect.bottom).toBeGreaterThanOrEqual(rect.top)
  })

  it("pins the electron menu to viewport insets that match the rect, with scrolling", () => {
    const { menu } = getPetQuickMenuLayout("electron")
    const classes = menu.split(/\s+/)
    for (const cls of [
      "inset-x-1.5",
      "top-1.5",
      "bottom-1.5",
      "max-h-[calc(100vh-12px)]",
      "overflow-y-auto",
    ]) {
      expect(classes).toContain(cls)
    }
    // Tailwind 1.5 spacing = 6px, and the max height reserves both insets
    expect(ELECTRON_QUICK_MENU_INSET_PX).toBe(6)
    expect(classes).not.toContain("bottom-full")
  })

  it("uses compact, truncating state override buttons so Review never overlaps Sleep", () => {
    const { stateButton, stateGrid } = getPetQuickMenuLayout("electron")
    const classes = stateButton.split(/\s+/)
    for (const cls of ["px-1", "text-[10px]", "truncate", "min-w-0"]) {
      expect(classes).toContain(cls)
    }
    expect(stateGrid.split(/\s+/)).toContain("grid-cols-4")
  })

  it("keeps the floating menu anchored above the pet", () => {
    const { menu, stateButton } = getPetQuickMenuLayout("floating")
    expect(menu.split(/\s+/)).toContain("bottom-full")
    expect(stateButton.split(/\s+/)).toContain("truncate")
  })
})

describe("resolveNextPetId", () => {
  it("flips between the built-in companions without a pet catalog", () => {
    expect(resolveNextPetId("verdia", [])).toBe("gpt-chan")
    expect(resolveNextPetId("gpt-chan", [])).toBe(DEFAULT_PET_ID)
  })

  it("cycles through known pets and wraps around", () => {
    const pets = [{ id: "verdia" }, { id: "gpt-chan" }, { id: "nova" }]
    expect(resolveNextPetId("gpt-chan", pets)).toBe("nova")
    expect(resolveNextPetId("nova", pets)).toBe("verdia")
  })

  it("falls back to the built-in flip for unknown current pets", () => {
    expect(resolveNextPetId("ghost", [{ id: "verdia" }, { id: "nova" }])).toBe(
      DEFAULT_PET_ID
    )
  })
})

describe("parseDesktopPetState", () => {
  it("accepts Electron pet state and normalizes the pet id", () => {
    expect(
      parseDesktopPetState({ visible: true, petId: " GPT-Chan ", roaming: false })
    ).toEqual({
      visible: true,
      petId: "gpt-chan",
      roaming: false,
    })
  })

  it("defaults roaming and unknown pets safely", () => {
    expect(parseDesktopPetState({ visible: false, petId: "nope" })).toEqual({
      visible: false,
      petId: DEFAULT_PET_ID,
      roaming: true,
    })
  })

  it("rejects malformed payloads", () => {
    expect(parseDesktopPetState(null)).toBeNull()
    expect(parseDesktopPetState("visible")).toBeNull()
    expect(parseDesktopPetState({ visible: "yes", petId: "verdia" })).toBeNull()
    expect(parseDesktopPetState({ visible: true })).toBeNull()
  })
})

describe("isOpaquePixel", () => {
  it("treats alpha above 20 as her silhouette", () => {
    expect(PET_HIT_ALPHA_THRESHOLD).toBe(20)
    expect(isOpaquePixel(255)).toBe(true)
    expect(isOpaquePixel(21)).toBe(true)
    expect(isOpaquePixel(20)).toBe(false)
    expect(isOpaquePixel(0)).toBe(false)
  })

  it("honours a custom threshold", () => {
    expect(isOpaquePixel(100, 128)).toBe(false)
    expect(isOpaquePixel(129, 128)).toBe(true)
    expect(isOpaquePixel(1, 0)).toBe(true)
  })

  it("never treats invalid samples as opaque", () => {
    expect(isOpaquePixel(NaN)).toBe(false)
    expect(isOpaquePixel(Infinity)).toBe(false)
    expect(isOpaquePixel(-1)).toBe(false)
  })
})

describe("shouldIgnoreMouse click-through", () => {
  const idle = { menuOpen: false, dragging: false, overCharacter: false }

  it("lets clicks through transparent space when idle", () => {
    expect(shouldIgnoreMouse(idle)).toBe(true)
  })

  it("captures the mouse over her silhouette", () => {
    expect(shouldIgnoreMouse({ ...idle, overCharacter: true })).toBe(false)
  })

  it("always captures while dragging or with the quick menu open", () => {
    expect(shouldIgnoreMouse({ ...idle, dragging: true })).toBe(false)
    expect(shouldIgnoreMouse({ ...idle, menuOpen: true })).toBe(false)
    expect(
      shouldIgnoreMouse({ menuOpen: true, dragging: true, overCharacter: false })
    ).toBe(false)
  })
})

describe("isPrimaryButtonHeld", () => {
  it("is true only while the primary button bit is set", () => {
    expect(isPrimaryButtonHeld(0)).toBe(false)
    expect(isPrimaryButtonHeld(1)).toBe(true)
    expect(isPrimaryButtonHeld(2)).toBe(false)
    expect(isPrimaryButtonHeld(3)).toBe(true)
  })
})

describe("pet stage drag release failsafes", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../components/pet/pet-stage.tsx"),
    "utf8"
  )

  it("ends the drag on pointermove once the primary button is no longer held", () => {
    expect(source).toMatch(
      /if \(!isPrimaryButtonHeld\(event\.buttons\)\) \{\s+cancelActiveDrag\(event\.nativeEvent\)/
    )
  })

  it("listens on window for release, cancel, blur and Escape while dragging", () => {
    expect(source).toContain('["pointerup", "mouseup", "pointercancel", "blur"] as const')
    expect(source).toContain('window.addEventListener("keydown", onKeyDown)')
    expect(source).toContain('if (event.key === "Escape") cancelActiveDrag(event)')
  })

  it("steps the native drag per pointermove and always tells main the drag ended", () => {
    expect(source).toContain("stepPetDrag()")
    expect(source).toContain("getDesktopBridge()?.setIgnoreMouse?.(true)")
    expect(source).toContain("void readDesktop(getDesktopBridge()?.endPetDrag)")
    expect(source).toContain("readDesktop(desktop?.endPetDrag ?? desktop?.getPetBounds)")
  })
})

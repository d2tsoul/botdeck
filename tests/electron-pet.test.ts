import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import vm from "node:vm"

import { describe, expect, it } from "vitest"

import {
  clampPetPosition,
  clampPetToDisplays,
  computeInitialPetBounds,
  computeVirtualWorkArea,
  hasAdjacentDisplay,
  PET_WINDOW_SIZE,
  // @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
} from "../electron/pet-window.mjs"
import {
  augmentedPath,
  parseUnlockUrl,
  redactUnlockKey,
  resolveNodeBinary,
  resolveServerLaunch,
  // @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
} from "../electron/server.mjs"
import {
  betterSqlitePrebuildUrl,
  BUNDLED_NODE_ABI,
  BUNDLED_NODE_VERSION,
  bundledNodeUrl,
  copyStandaloneModules,
  SCRUB_PATHS,
  scrubStandalone,
  STANDALONE_MODULES,
  verifyBundledShiki,
  // @ts-expect-error -- plain ESM build script, no type declarations
} from "../scripts/prepare-mac-bundle.mjs"

const KEY = "a".repeat(20) + "B_-9".repeat(6)
const primary = { x: 0, y: 25, width: 1440, height: 875 }
const secondary = { x: -1920, y: -200, width: 1920, height: 1040 }

describe("PET_WINDOW_SIZE", () => {
  it("is a frozen 220×260 window", () => {
    expect(PET_WINDOW_SIZE).toEqual({ width: 220, height: 260 })
    expect(Object.isFrozen(PET_WINDOW_SIZE)).toBe(true)
  })
})

describe("computeInitialPetBounds", () => {
  it("places the pet near the bottom-right of the work area", () => {
    const bounds = computeInitialPetBounds(primary)
    expect(bounds.width).toBe(220)
    expect(bounds.height).toBe(260)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(primary.x + primary.width)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(primary.y + primary.height)
    expect(primary.x + primary.width - (bounds.x + bounds.width)).toBeLessThan(100)
    expect(primary.y + primary.height - (bounds.y + bounds.height)).toBeLessThan(100)
  })

  it("respects work areas with negative origins", () => {
    const bounds = computeInitialPetBounds(secondary)
    expect(bounds.x).toBeGreaterThanOrEqual(secondary.x)
    expect(bounds.y).toBeGreaterThanOrEqual(secondary.y)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(secondary.x + secondary.width)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(secondary.y + secondary.height)
  })

  it("stays inside a work area smaller than the margin allows", () => {
    const tiny = { x: 10, y: 10, width: 230, height: 270 }
    const bounds = computeInitialPetBounds(tiny)
    expect(bounds.x).toBeGreaterThanOrEqual(10)
    expect(bounds.y).toBeGreaterThanOrEqual(10)
    expect(bounds.x + 220).toBeLessThanOrEqual(240)
    expect(bounds.y + 260).toBeLessThanOrEqual(280)
  })
})

describe("clampPetPosition", () => {
  it("leaves positions inside the work area untouched", () => {
    expect(clampPetPosition(300, 400, PET_WINDOW_SIZE, primary)).toEqual({
      x: 300,
      y: 400,
    })
  })

  it("clamps past the top-left edges", () => {
    expect(clampPetPosition(-500, -500, PET_WINDOW_SIZE, primary)).toEqual({
      x: 0,
      y: 25,
    })
  })

  it("clamps past the bottom-right edges so the whole window stays visible", () => {
    expect(clampPetPosition(5000, 5000, PET_WINDOW_SIZE, primary)).toEqual({
      x: 1440 - 220,
      y: 25 + 875 - 260,
    })
  })

  it("clamps within offset displays", () => {
    expect(clampPetPosition(0, 2000, PET_WINDOW_SIZE, secondary)).toEqual({
      x: -220,
      y: -200 + 1040 - 260,
    })
  })

  it("rounds fractional positions and falls back to the origin for non-numbers", () => {
    expect(clampPetPosition(100.6, 200.4, PET_WINDOW_SIZE, primary)).toEqual({
      x: 101,
      y: 200,
    })
    expect(clampPetPosition(Number.NaN, Infinity, PET_WINDOW_SIZE, primary)).toEqual({
      x: 0,
      y: 25,
    })
  })

  it("pins to the origin when the work area is smaller than the window", () => {
    const small = { x: 50, y: 60, width: 100, height: 100 }
    expect(clampPetPosition(500, 500, PET_WINDOW_SIZE, small)).toEqual({ x: 50, y: 60 })
  })
})

// Left monitor at negative x, taller than the primary; a shorter right monitor
const left = { x: -1920, y: 0, width: 1920, height: 1080 }
const main = { x: 0, y: 25, width: 1440, height: 875 }
const right = { x: 1440, y: 200, width: 1280, height: 700 }
const trio = [main, left, right]

describe("computeVirtualWorkArea", () => {
  it("matches a single display's work area", () => {
    expect(computeVirtualWorkArea([main])).toEqual({
      x: 0,
      y: 25,
      width: 1440,
      height: 875,
      minX: 0,
      maxX: 1440,
      minY: 25,
      maxY: 900,
    })
  })

  it("unions negative-x and mismatched-height displays", () => {
    expect(computeVirtualWorkArea(trio)).toEqual({
      x: -1920,
      y: 0,
      width: 1920 + 1440 + 1280,
      height: 1080,
      minX: -1920,
      maxX: 2720,
      minY: 0,
      maxY: 1080,
    })
  })

  it("handles vertically stacked displays", () => {
    const above = { x: 200, y: -1080, width: 1920, height: 1055 }
    const area = computeVirtualWorkArea([main, above])
    expect(area).toMatchObject({ minX: 0, maxX: 2120, minY: -1080, maxY: 900 })
    expect(area.width).toBe(2120)
    expect(area.height).toBe(1980)
  })

  it("ignores invalid areas and returns an empty box without displays", () => {
    const empty = { x: 0, y: 0, width: 0, height: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 }
    expect(computeVirtualWorkArea([])).toEqual(empty)
    expect(computeVirtualWorkArea(undefined)).toEqual(empty)
    expect(computeVirtualWorkArea([{ x: NaN, y: 0, width: 10, height: 10 }])).toEqual(
      empty
    )
    expect(
      computeVirtualWorkArea([main, { x: 5000, y: 0, width: 0, height: 10 }]).maxX
    ).toBe(1440)
  })
})

describe("clampPetToDisplays", () => {
  it("leaves positions inside a display untouched", () => {
    expect(clampPetToDisplays(300, 400, PET_WINDOW_SIZE, trio)).toEqual({
      x: 300,
      y: 400,
    })
  })

  it("lets the pet walk onto a negative-x left monitor", () => {
    expect(clampPetToDisplays(-900, 600, PET_WINDOW_SIZE, trio)).toEqual({
      x: -900,
      y: 600,
    })
  })

  it("lets the pet straddle the seam onto the right monitor without snapping", () => {
    // center x = 1340 + 110 = 1450, inside the right display: no 110px jump
    expect(clampPetToDisplays(1340, 400, PET_WINDOW_SIZE, trio)).toEqual({
      x: 1340,
      y: 400,
    })
    // center still on the main display: no jump yet
    expect(clampPetToDisplays(1200, 400, PET_WINDOW_SIZE, trio)).toEqual({
      x: 1200,
      y: 400,
    })
  })

  it("clamps the height to the shorter display she is on", () => {
    // y = 800 is valid on the left monitor but too low on the right one
    expect(clampPetToDisplays(-500, 800, PET_WINDOW_SIZE, trio)).toEqual({
      x: -500,
      y: 800,
    })
    expect(clampPetToDisplays(1800, 800, PET_WINDOW_SIZE, trio)).toEqual({
      x: 1800,
      y: 200 + 700 - 260,
    })
  })

  it("snaps from dead space between mismatched displays to the nearest one", () => {
    // Below the short right monitor (center y = 1080 + 130), nothing there
    expect(clampPetToDisplays(2000, 1080, PET_WINDOW_SIZE, trio)).toEqual({
      x: 2000,
      y: 640,
    })
    // Far beyond every display on the left
    expect(clampPetToDisplays(-9000, 300, PET_WINDOW_SIZE, trio)).toEqual({
      x: -1920,
      y: 300,
    })
    // Far beyond the right edge
    expect(clampPetToDisplays(9000, 300, PET_WINDOW_SIZE, trio)).toEqual({
      x: 2720 - 220,
      y: 300,
    })
  })

  it("matches clampPetPosition for a single display", () => {
    for (const [x, y] of [
      [-500, -500],
      [5000, 5000],
      [100.6, 200.4],
    ]) {
      expect(clampPetToDisplays(x, y, PET_WINDOW_SIZE, [main])).toEqual(
        clampPetPosition(x, y, PET_WINDOW_SIZE, main)
      )
    }
  })

  it("falls back safely for non-numbers and missing displays", () => {
    expect(clampPetToDisplays(NaN, Infinity, PET_WINDOW_SIZE, trio)).toEqual({
      x: 0,
      y: 25,
    })
    expect(clampPetToDisplays(12.4, 7.6, PET_WINDOW_SIZE, [])).toEqual({ x: 12, y: 8 })
    expect(clampPetToDisplays(NaN, NaN, PET_WINDOW_SIZE, undefined)).toEqual({
      x: 0,
      y: 0,
    })
  })
})

describe("parseUnlockUrl", () => {
  it("extracts the 127.0.0.1 unlock link from server logs", () => {
    const logs = `ready\n[xiryn] open Xiryn with this link: http://127.0.0.1:6796/unlock?key=${KEY}\n`
    expect(parseUnlockUrl(logs)).toBe(`http://127.0.0.1:6796/unlock?key=${KEY}`)
  })

  it("extracts localhost links on other ports", () => {
    expect(parseUnlockUrl(`go to http://localhost:3000/unlock?key=${KEY} now`)).toBe(
      `http://localhost:3000/unlock?key=${KEY}`
    )
  })

  it("ignores unlock links on non-loopback hosts", () => {
    expect(parseUnlockUrl(`http://evil.example:6796/unlock?key=${KEY}`)).toBeNull()
  })

  it("derives the link from the browser key when logs have none", () => {
    expect(
      parseUnlockUrl("no link here", {
        baseUrl: "http://127.0.0.1:6796/",
        key: `${KEY}\n`,
      })
    ).toBe(`http://127.0.0.1:6796/unlock?key=${KEY}`)
  })

  it("returns null without a link or a valid key", () => {
    expect(parseUnlockUrl("")).toBeNull()
    expect(parseUnlockUrl(undefined)).toBeNull()
    expect(
      parseUnlockUrl("", { baseUrl: "http://127.0.0.1:6796", key: "short" })
    ).toBeNull()
    expect(parseUnlockUrl("", { key: KEY })).toBeNull()
  })
})

describe("redactUnlockKey", () => {
  it("hides the raw key in forwarded server output", () => {
    const out = redactUnlockKey(`link: http://127.0.0.1:6796/unlock?key=${KEY}`)
    expect(out).toBe("link: http://127.0.0.1:6796/unlock?key=<redacted>")
    expect(out).not.toContain(KEY)
  })
})

function loadPreloadBridge() {
  const calls: Array<{ kind: string; channel: string; args: unknown[] }> = []
  const listeners = new Map<string, (event: unknown, payload: unknown) => void>()
  let bridge: Record<string, (...args: unknown[]) => unknown> = {}
  const electron = {
    contextBridge: {
      exposeInMainWorld: (_name: string, api: typeof bridge) => {
        bridge = api
      },
    },
    ipcRenderer: {
      invoke: (channel: string, ...args: unknown[]) =>
        calls.push({ kind: "invoke", channel, args }),
      send: (channel: string, ...args: unknown[]) =>
        calls.push({ kind: "send", channel, args }),
      on: (channel: string, listener: (event: unknown, payload: unknown) => void) =>
        listeners.set(channel, listener),
      removeListener: (channel: string) => listeners.delete(channel),
    },
  }
  const source = fs.readFileSync(path.join(__dirname, "../electron/preload.cjs"), "utf8")
  vm.runInNewContext(source, {
    require: (id: string) => (id === "electron" ? electron : undefined),
  })
  return { bridge, calls, listeners }
}

describe("preload botdeckDesktop bridge", () => {
  it("exposes hidePet, which invokes pet:toggle with false", () => {
    const { bridge, calls } = loadPreloadBridge()
    bridge.hidePet()
    expect(calls).toEqual([{ kind: "invoke", channel: "pet:toggle", args: [false] }])
  })

  it("sends fast position channels fire-and-forget and invokes work-area queries", () => {
    const { bridge, calls } = loadPreloadBridge()
    bridge.setPetPositionFast(10, 20)
    bridge.movePetByFast(-3, 4)
    bridge.getAllWorkAreas()
    bridge.getVirtualWorkArea()
    expect(calls).toEqual([
      { kind: "send", channel: "pet:set-position-fast", args: [10, 20] },
      { kind: "send", channel: "pet:move-by-fast", args: [-3, 4] },
      { kind: "invoke", channel: "pet:get-all-work-areas", args: [] },
      { kind: "invoke", channel: "pet:get-virtual-work-area", args: [] },
    ])
  })

  it("keeps existing methods and only forwards displays_changed payloads to onDisplaysChanged", () => {
    const { bridge, listeners } = loadPreloadBridge()
    for (const name of [
      "movePetBy",
      "setPetPosition",
      "getPetBounds",
      "getWorkArea",
      "togglePet",
      "onPetCommand",
    ]) {
      expect(typeof bridge[name]).toBe("function")
    }
    const received: unknown[] = []
    const unsubscribe = bridge.onDisplaysChanged((payload: unknown) =>
      received.push(payload)
    ) as () => void
    const listener = listeners.get("pet:command")!
    listener({}, { type: "say", text: "hi" })
    listener({}, { type: "displays_changed", workAreas: [] })
    expect(received).toEqual([{ type: "displays_changed", workAreas: [] }])
    unsubscribe()
    expect(listeners.has("pet:command")).toBe(false)
  })
})

describe("preload pet state sync", () => {
  it("invokes pet:get-state from getPetState", () => {
    const { bridge, calls } = loadPreloadBridge()
    bridge.getPetState()
    expect(calls).toEqual([{ kind: "invoke", channel: "pet:get-state", args: [] }])
  })

  it("forwards pet:state-changed payloads and unsubscribes cleanly", () => {
    const { bridge, listeners } = loadPreloadBridge()
    const received: unknown[] = []
    const unsubscribe = bridge.onPetStateChanged((payload: unknown) =>
      received.push(payload)
    ) as () => void
    const state = { visible: false, petId: "gpt-chan", roaming: true }
    listeners.get("pet:state-changed")!({}, state)
    expect(received).toEqual([state])
    expect(typeof unsubscribe).toBe("function")
    unsubscribe()
    expect(listeners.has("pet:state-changed")).toBe(false)
  })
})

describe("electron main pet state wiring", () => {
  const main = fs.readFileSync(path.join(__dirname, "../electron/main.mjs"), "utf8")

  it("serves pet:get-state and broadcasts pet:state-changed to the main window", () => {
    expect(main).toContain('ipcMain.handle("pet:get-state"')
    expect(main).toMatch(
      /state\.main\.webContents\.send\("pet:state-changed", petState\(\)\)/
    )
  })

  it("syncs state on toggle, switch, roaming and pet window show/hide/close", () => {
    for (const fn of ["togglePet", "switchPet", "setRoaming"]) {
      const body = main.slice(main.indexOf(`function ${fn}(`))
      expect(body.slice(0, body.indexOf("\n}\n"))).toContain("syncPetState()")
    }
    expect(main).toContain('state.pet.on("show", syncPetState)')
    expect(main).toContain('state.pet.on("hide", syncPetState)')
  })

  it("does not echo pet-originated switch/roam changes back to the pet window", () => {
    expect(main).toContain(
      'ipcMain.handle("pet:switch", (e, petId) => switchPet(petId, e.sender))'
    )
    expect(main).toContain(
      'ipcMain.handle("pet:set-roaming", (e, enabled) => setRoaming(enabled, e.sender))'
    )
    expect(main).toContain("origin !== state.pet.webContents")
  })
})

// Real macOS layouts: Electron-like { bounds, workArea } descriptors
const laptop = {
  bounds: { x: 0, y: 0, width: 1728, height: 1117 },
  workArea: { x: 0, y: 38, width: 1728, height: 1079 },
}
const leftMonitor = {
  bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
  workArea: { x: -1920, y: 25, width: 1920, height: 1055 },
}
// Dock pinned to the right edge of the laptop: 63px gap in the work area
const dockedLaptop = {
  bounds: { x: 0, y: 0, width: 1728, height: 1117 },
  workArea: { x: 0, y: 38, width: 1665, height: 1079 },
}
const display2 = {
  bounds: { x: 1728, y: 0, width: 1920, height: 1080 },
  workArea: { x: 1728, y: 25, width: 1920, height: 1055 },
}
const aboveMonitor = {
  bounds: { x: 0, y: -1080, width: 1920, height: 1080 },
  workArea: { x: 0, y: -1055, width: 1920, height: 1055 },
}

// Walk 1px per step and require every clamp to be a no-op (zero wall)
function walk(
  from: { x: number; y: number },
  to: { x: number; y: number },
  displays: unknown[]
) {
  const stepX = Math.sign(to.x - from.x)
  const stepY = Math.sign(to.y - from.y)
  let x = from.x
  let y = from.y
  while (x !== to.x || y !== to.y) {
    if (x !== to.x) x += stepX
    if (y !== to.y) y += stepY
    const next = clampPetToDisplays(x, y, PET_WINDOW_SIZE, displays)
    if (next.x !== x || next.y !== y) return { blockedAt: { x, y }, next }
  }
  return { blockedAt: null }
}

describe("hasAdjacentDisplay", () => {
  it("finds side-by-side neighbours only on the shared side", () => {
    const pair = [laptop, display2]
    expect(hasAdjacentDisplay(laptop, pair, "right")).toBe(true)
    expect(hasAdjacentDisplay(laptop, pair, "left")).toBe(false)
    expect(hasAdjacentDisplay(display2, pair, "left")).toBe(true)
    expect(hasAdjacentDisplay(display2, pair, "right")).toBe(false)
  })

  it("finds a negative-x left monitor", () => {
    const pair = [laptop, leftMonitor]
    expect(hasAdjacentDisplay(laptop, pair, "left")).toBe(true)
    expect(hasAdjacentDisplay(leftMonitor, pair, "right")).toBe(true)
    expect(hasAdjacentDisplay(leftMonitor, pair, "left")).toBe(false)
  })

  it("bridges a right-side Dock gap with bounds or plain work areas", () => {
    expect(hasAdjacentDisplay(dockedLaptop, [dockedLaptop, display2], "right")).toBe(true)
    const workAreas = [dockedLaptop.workArea, display2.workArea]
    expect(hasAdjacentDisplay(dockedLaptop.workArea, workAreas, "right")).toBe(true)
    expect(hasAdjacentDisplay(display2.workArea, workAreas, "left")).toBe(true)
  })

  it("finds vertically stacked monitors", () => {
    const stack = [laptop, aboveMonitor]
    expect(hasAdjacentDisplay(laptop, stack, "top")).toBe(true)
    expect(hasAdjacentDisplay(aboveMonitor, stack, "bottom")).toBe(true)
    expect(hasAdjacentDisplay(laptop, stack, "bottom")).toBe(false)
    expect(hasAdjacentDisplay(laptop, stack, "right")).toBe(false)
  })

  it("ignores far-apart or non-overlapping displays and bad input", () => {
    const far = { x: 1728 + 200, y: 0, width: 1920, height: 1080 }
    expect(hasAdjacentDisplay(laptop, [laptop, far], "right")).toBe(false)
    const diagonal = { x: 1728, y: 1117, width: 800, height: 600 }
    expect(hasAdjacentDisplay(laptop, [laptop, diagonal], "right")).toBe(false)
    expect(hasAdjacentDisplay(laptop, [laptop, display2], "diagonal")).toBe(false)
    expect(hasAdjacentDisplay(null, [laptop], "left")).toBe(false)
    expect(hasAdjacentDisplay(laptop, undefined, "left")).toBe(false)
  })
})

describe("clampPetToDisplays seam crossing", () => {
  const { width, height } = PET_WINDOW_SIZE

  it("walks 1px at a time from Display 1 onto Display 2 with no seam wall", () => {
    const displays = [laptop, display2]
    expect(walk({ x: 100, y: 400 }, { x: 3000, y: 400 }, displays)).toEqual({
      blockedAt: null,
    })
    expect(walk({ x: 3000, y: 400 }, { x: 100, y: 400 }, displays)).toEqual({
      blockedAt: null,
    })
  })

  it("walks right-to-left onto a negative-x monitor", () => {
    const displays = [laptop, leftMonitor]
    expect(walk({ x: 1000, y: 500 }, { x: -1800, y: 500 }, displays)).toEqual({
      blockedAt: null,
    })
  })

  it("crosses a 63px right-side Dock gap in both directions", () => {
    for (const displays of [
      [dockedLaptop, display2],
      [dockedLaptop.workArea, display2.workArea],
    ]) {
      expect(walk({ x: 1000, y: 400 }, { x: 2500, y: 400 }, displays)).toEqual({
        blockedAt: null,
      })
      expect(walk({ x: 2500, y: 400 }, { x: 1000, y: 400 }, displays)).toEqual({
        blockedAt: null,
      })
    }
  })

  it("walks vertically across stacked displays", () => {
    const displays = [laptop, aboveMonitor]
    expect(walk({ x: 500, y: 600 }, { x: 500, y: -900 }, displays)).toEqual({
      blockedAt: null,
    })
    expect(walk({ x: 500, y: -900 }, { x: 500, y: 600 }, displays)).toEqual({
      blockedAt: null,
    })
  })

  it("still walls in the outer edges of the work area", () => {
    const displays = [dockedLaptop, display2, leftMonitor]
    // Far left of the negative-x monitor
    expect(clampPetToDisplays(-5000, 400, PET_WINDOW_SIZE, displays).x).toBe(-1920)
    // Right edge of Display 2
    expect(clampPetToDisplays(9000, 400, PET_WINDOW_SIZE, displays).x).toBe(
      1728 + 1920 - width
    )
    // Under the laptop menu bar and below its work area
    expect(clampPetToDisplays(500, -50, PET_WINDOW_SIZE, displays).y).toBe(38)
    expect(clampPetToDisplays(500, 5000, PET_WINDOW_SIZE, displays).y).toBe(1117 - height)
  })

  it("never loses her center in dead space past a partially shared seam", () => {
    // A short monitor beside the bottom half of the laptop only
    const short = {
      bounds: { x: 1728, y: 600, width: 1280, height: 517 },
      workArea: { x: 1728, y: 600, width: 1280, height: 517 },
    }
    const displays = [laptop, short]
    // Top half of the laptop has no neighbour: her center stops at the seam
    const next = clampPetToDisplays(1700, 100, PET_WINDOW_SIZE, displays)
    expect(next.x + width / 2).toBeLessThanOrEqual(1728)
    // Pushed far right she lands on the short monitor, fully inside it
    expect(clampPetToDisplays(5000, 100, PET_WINDOW_SIZE, displays)).toEqual({
      x: 1728 + 1280 - width,
      y: 600,
    })
  })

  it("clamps only the perpendicular axis into the display she is entering", () => {
    const displays = [laptop, display2]
    const y = 1117 - height // valid on the laptop, too low for Display 2
    expect(clampPetToDisplays(1600, y, PET_WINDOW_SIZE, displays)).toEqual({ x: 1600, y })
    expect(clampPetToDisplays(1700, y, PET_WINDOW_SIZE, displays)).toEqual({
      x: 1700,
      y: 25 + 1055 - height,
    })
  })
})

describe("pet window click-through and Spaces", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../electron/pet-window.mjs"),
    "utf8"
  )

  it("starts click-through with forwarded mouse moves", () => {
    expect(source).toContain("win.setIgnoreMouseEvents(true, { forward: true })")
  })

  it("floats at the safe level on every macOS Space without covering system dialogs", () => {
    expect(source).toContain('win.setAlwaysOnTop(true, "floating")')
    expect(source).not.toContain(`"screen-saver",`)
    expect(source).toMatch(/visibleOnFullScreen: true,\s+skipTransformProcessType: true/)
  })
})

describe("electron main click-through and native drag wiring", () => {
  const main = fs.readFileSync(path.join(__dirname, "../electron/main.mjs"), "utf8")

  it("clamps with full display descriptors so Dock gaps never block crossing", () => {
    expect(main).toContain(
      "screen.getAllDisplays().map((d) => ({ bounds: d.bounds, workArea: d.workArea }))"
    )
    expect(main).toContain("clampPetToDisplays(x, y, PET_WINDOW_SIZE, allDisplays())")
  })

  it("deduplicates pet:set-ignore-mouse before calling Electron", () => {
    expect(main).toContain('ipcMain.on("pet:set-ignore-mouse"')
    expect(main).toContain("next === state.petIgnoreMouse) return")
    expect(main).toContain("state.pet.setIgnoreMouseEvents(next, { forward: true })")
  })

  const fnBody = (name: string) => {
    const start = main.indexOf(`function ${name}(`)
    expect(start).toBeGreaterThanOrEqual(0)
    return main.slice(start, main.indexOf("\n}\n", start))
  }

  it("never runs a timer loop that chases the cursor on its own", () => {
    expect(main).not.toMatch(/setInterval|clearInterval|PET_DRAG_INTERVAL_MS/)
    expect(fnBody("startPetDrag")).toContain(
      "state.drag = { grabOffset: { x: cursor.x - bounds.x, y: cursor.y - bounds.y } }"
    )
    expect(fnBody("startPetDrag")).toContain("setPetIgnoreMouse(false)")
  })

  it("moves her to the OS cursor only on a pet:drag-step while a drag is active", () => {
    expect(main).toContain('ipcMain.handle("pet:drag-start", () => startPetDrag())')
    expect(main).toContain('ipcMain.on("pet:drag-step", () => stepPetDrag())')
    const step = fnBody("stepPetDrag")
    expect(step).toContain("if (!state.drag || !alive(state.pet)) return")
    expect(step).toContain("screen.getCursorScreenPoint()")
    expect(step).toContain("movePetTo(point.x - grabOffset.x, point.y - grabOffset.y)")
  })

  it("endPetDrag clears the drag and restores click-through", () => {
    expect(main).toContain('ipcMain.handle("pet:drag-end", () => endPetDrag())')
    const end = fnBody("endPetDrag")
    expect(end).toContain("state.drag = null")
    expect(end).toContain("setPetIgnoreMouse(true)")
  })

  it("releases the drag when the pet window blurs or hides", () => {
    expect(main).toContain('state.pet.on("blur", endPetDrag)')
    expect(main).toContain('state.pet.on("hide", endPetDrag)')
  })
})

describe("preload click-through and drag bridge", () => {
  it("sends setIgnoreMouse and drag steps fire-and-forget and invokes drag start/end", () => {
    const { bridge, calls } = loadPreloadBridge()
    bridge.setIgnoreMouse(1)
    bridge.setIgnoreMouse(false)
    bridge.startPetDrag()
    bridge.stepPetDrag()
    bridge.endPetDrag()
    expect(calls).toEqual([
      { kind: "send", channel: "pet:set-ignore-mouse", args: [true] },
      { kind: "send", channel: "pet:set-ignore-mouse", args: [false] },
      { kind: "invoke", channel: "pet:drag-start", args: [] },
      { kind: "send", channel: "pet:drag-step", args: [] },
      { kind: "invoke", channel: "pet:drag-end", args: [] },
    ])
  })
})

describe("augmentedPath", () => {
  it("adds Homebrew, /usr/local, ~/.local/bin and ~/.volta/bin to a minimal Finder PATH", () => {
    const parts = augmentedPath({ PATH: "/usr/bin:/bin" }, "/Users/me").split(":")
    expect(parts).toEqual([
      "/usr/bin",
      "/bin",
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/Users/me/.local/bin",
      "/Users/me/.volta/bin",
    ])
  })

  it("never duplicates entries already on PATH", () => {
    const parts = augmentedPath(
      { PATH: "/opt/homebrew/bin:/usr/bin:/Users/me/.local/bin:/usr/bin" },
      "/Users/me"
    ).split(":")
    expect(new Set(parts).size).toBe(parts.length)
    expect(parts.filter((p: string) => p === "/opt/homebrew/bin")).toHaveLength(1)
    expect(parts.indexOf("/opt/homebrew/bin")).toBe(0)
    expect(parts).toContain("/Users/me/.local/bin")
  })

  it("works when PATH is unset", () => {
    expect(augmentedPath({}, "/h").split(":")).toEqual([
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/h/.local/bin",
      "/h/.volta/bin",
    ])
  })
})

describe("resolveServerLaunch", () => {
  it("runs Resources/standalone/server.js when packaged", () => {
    const launch = resolveServerLaunch({
      cwd: "/repo",
      isPackaged: true,
      resourcesPath: "/Applications/Ghost.app/Contents/Resources",
    })
    expect(launch).toEqual({
      kind: "standalone",
      cwd: "/Applications/Ghost.app/Contents/Resources/standalone",
      entry: "/Applications/Ghost.app/Contents/Resources/standalone/server.js",
    })
  })

  it("runs the next CLI from the checkout in dev", () => {
    const cwd = path.join(os.tmpdir(), "ghost-no-build")
    const launch = resolveServerLaunch({
      cwd,
      isPackaged: false,
      resourcesPath: path.join(os.tmpdir(), "ghost-no-resources"),
    })
    expect(launch.kind).toBe("next")
    expect(launch.cwd).toBe(cwd)
    expect(["dev", "start"]).toContain(launch.mode)
    expect(launch.entry).toBe(
      path.join(cwd, "node_modules", "next", "dist", "bin", "next")
    )
  })

  it("uses standalone when resourcesPath already contains server.js", () => {
    const resources = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-res-"))
    fs.mkdirSync(path.join(resources, "standalone"))
    fs.writeFileSync(path.join(resources, "standalone", "server.js"), "")
    try {
      const launch = resolveServerLaunch({
        cwd: "/repo",
        isPackaged: false,
        resourcesPath: resources,
      })
      expect(launch.kind).toBe("standalone")
      expect(launch.entry).toBe(path.join(resources, "standalone", "server.js"))
    } finally {
      fs.rmSync(resources, { recursive: true, force: true })
    }
  })
})

describe("resolveNodeBinary", () => {
  function withTempDir(fn: (dir: string) => void) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-node-"))
    try {
      fn(dir)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
  function fakeNode(dir: string) {
    const file = path.join(dir, "node")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(file, "#!/bin/sh\n")
    fs.chmodSync(file, 0o755)
    return file
  }

  it("prefers Resources/bin/node even when PATH is empty", () => {
    withTempDir((resources) => {
      const bundled = fakeNode(path.join(resources, "bin"))
      expect(
        resolveNodeBinary({
          resourcesPath: resources,
          isPackaged: true,
          env: { PATH: "" },
          homeDir: "/nonexistent",
        })
      ).toBe(bundled)
    })
  })

  it("prefers Resources/bin/node over another node on PATH", () => {
    withTempDir((dir) => {
      const resources = path.join(dir, "Resources")
      const bundled = fakeNode(path.join(resources, "bin"))
      const systemBin = path.join(dir, "system-bin")
      fakeNode(systemBin)
      expect(
        resolveNodeBinary({
          resourcesPath: resources,
          isPackaged: false,
          env: { PATH: systemBin },
          homeDir: "/nonexistent",
        })
      ).toBe(bundled)
    })
  })

  it("lets BOTDECK_NODE override the bundled node", () => {
    withTempDir((resources) => {
      fakeNode(path.join(resources, "bin"))
      expect(
        resolveNodeBinary({
          resourcesPath: resources,
          isPackaged: true,
          env: { BOTDECK_NODE: "/custom/node", PATH: "" },
          homeDir: "/nonexistent",
        })
      ).toBe("/custom/node")
    })
  })

  it("falls back to the current Node outside Electron in dev", () => {
    expect(
      resolveNodeBinary({
        resourcesPath: path.join(os.tmpdir(), "ghost-no-resources"),
        isPackaged: false,
        env: { PATH: "" },
        homeDir: "/nonexistent",
      })
    ).toBe(process.execPath)
  })

  it("searches augmentedPath for node under Electron in dev", () => {
    const versions = process.versions as Record<string, string | undefined>
    versions.electron = "99.0.0"
    try {
      withTempDir((dir) => {
        const systemBin = path.join(dir, "bin")
        const systemNode = fakeNode(systemBin)
        expect(
          resolveNodeBinary({
            resourcesPath: path.join(dir, "no-resources"),
            env: { PATH: systemBin },
            homeDir: "/nonexistent",
          })
        ).toBe(systemNode)
        expect(
          resolveNodeBinary({
            env: { PATH: path.join(dir, "empty") },
            homeDir: "/nonexistent",
          })
        ).toMatch(/(^|\/)node$/)
      })
    } finally {
      delete versions.electron
    }
  })
})

describe("server spawn env", () => {
  const server = fs.readFileSync(path.join(__dirname, "../electron/server.mjs"), "utf8")

  it("never opens the external browser and logs the chosen node", () => {
    expect(server).toContain('XIRYN_NO_BROWSER: "1"')
    expect(server).toContain("node: ${nodeBinary}")
  })
})

describe("prepare-mac-bundle runtime", () => {
  it("pins Node v22 LTS darwin-arm64 with ABI 127", () => {
    expect(BUNDLED_NODE_VERSION).toBe("22.24.0")
    expect(BUNDLED_NODE_ABI).toBe("127")
    expect(bundledNodeUrl()).toBe(
      "https://nodejs.org/dist/v22.24.0/node-v22.24.0-darwin-arm64.tar.gz"
    )
  })

  it("builds the matching better-sqlite3 prebuild URL", () => {
    expect(betterSqlitePrebuildUrl("12.11.1")).toBe(
      "https://github.com/WiseLibs/better-sqlite3/releases/download/v12.11.1/better-sqlite3-v12.11.1-node-v127-darwin-arm64.tar.gz"
    )
  })

  it("scrubs local data and dev files from the standalone output", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-standalone-"))
    try {
      for (const name of ["data", ".ghost", "tests"]) {
        fs.mkdirSync(path.join(dir, name))
        fs.writeFileSync(path.join(dir, name, "secret"), "x")
      }
      for (const name of [".env", ".env.local", ".env.production"]) {
        fs.writeFileSync(path.join(dir, name), "KEY=1")
      }
      fs.writeFileSync(path.join(dir, "server.js"), "")
      scrubStandalone(dir)
      expect(fs.readdirSync(dir)).toEqual(["server.js"])
      expect(SCRUB_PATHS).toEqual(expect.arrayContaining(["data", ".env", ".ghost"]))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("prepare-mac-bundle standalone modules", () => {
  const script = fs.readFileSync(
    path.join(__dirname, "../scripts/prepare-mac-bundle.mjs"),
    "utf8"
  )

  function writePkg(dir: string, name: string, deps: Record<string, string> = {}) {
    const pkgDir = path.join(dir, "node_modules", name)
    fs.mkdirSync(path.join(pkgDir, "dist"), { recursive: true })
    fs.writeFileSync(
      path.join(pkgDir, "package.json"),
      JSON.stringify({ name, dependencies: deps })
    )
    fs.writeFileSync(path.join(pkgDir, "dist", "index.mjs"), "export {}")
  }

  it("lists shiki, @shikijs and the ONNX runtime packages", () => {
    expect(STANDALONE_MODULES).toEqual(
      expect.arrayContaining(["shiki", "@shikijs", "onnxruntime-node", "@huggingface"])
    )
  })

  it("copies shiki, every @shikijs package and their dependencies in full", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-root-"))
    const standalone = path.join(root, "standalone")
    try {
      writePkg(root, "shiki", { "@shikijs/core": "1" })
      writePkg(root, "@shikijs/core", { "hast-util-to-html": "1", "not-installed": "1" })
      writePkg(root, "@shikijs/langs")
      writePkg(root, "hast-util-to-html")
      writePkg(root, "unrelated")
      // Next.js file tracing leaves a package.json-only shiki behind
      fs.mkdirSync(path.join(standalone, "node_modules", "shiki"), { recursive: true })
      fs.writeFileSync(
        path.join(standalone, "node_modules", "shiki", "package.json"),
        "{}"
      )

      const copied = copyStandaloneModules(root, standalone)

      expect(copied.sort()).toEqual(
        ["@shikijs/core", "@shikijs/langs", "hast-util-to-html", "shiki"].sort()
      )
      for (const name of [
        "shiki",
        "@shikijs/core",
        "@shikijs/langs",
        "hast-util-to-html",
      ]) {
        expect(
          fs.existsSync(path.join(standalone, "node_modules", name, "dist", "index.mjs"))
        ).toBe(true)
      }
      expect(fs.existsSync(path.join(standalone, "node_modules", "unrelated"))).toBe(
        false
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("fails when shiki is not installed", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-root-"))
    try {
      expect(() => copyStandaloneModules(root, path.join(root, "standalone"))).toThrow(
        "missing node_modules/shiki"
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("copies the real shiki closure and imports it with node", () => {
    const standalone = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-standalone-"))
    try {
      copyStandaloneModules(path.join(__dirname, ".."), standalone)
      expect(() => verifyBundledShiki(process.execPath, standalone)).not.toThrow()
    } finally {
      fs.rmSync(standalone, { recursive: true, force: true })
    }
  })

  it("fails the shiki self-test when shiki/dist is missing", () => {
    const standalone = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-standalone-"))
    try {
      expect(() => verifyBundledShiki(process.execPath, standalone)).toThrow(
        "shiki/dist/index.mjs missing"
      )
    } finally {
      fs.rmSync(standalone, { recursive: true, force: true })
    }
  })

  it("copies modules before scrubbing and self-tests shiki after better-sqlite3", () => {
    const main = script.slice(script.indexOf("async function main()"))
    expect(main.indexOf("copyStandaloneModules()")).toBeGreaterThan(-1)
    expect(main.indexOf("copyStandaloneModules()")).toBeLessThan(
      main.indexOf("scrubStandalone()")
    )
    expect(script).toMatch(/verifyBundledSqlite\(\)\n\s+verifyBundledShiki\(\)/)
  })
})

describe("packaging config", () => {
  const builder = fs.readFileSync(path.join(__dirname, "../electron-builder.yml"), "utf8")
  const nextConfig = fs.readFileSync(path.join(__dirname, "../next.config.ts"), "utf8")

  it("ships build/runtime/node as Resources/bin/node and never data/", () => {
    expect(builder).toMatch(/- from: build\/runtime\/node\n\s+to: bin\/node/)
    expect(builder).toContain('"!data/**"')
  })

  it("excludes local data and tooling from Next.js file tracing", () => {
    for (const glob of [
      "./data/**",
      "./.ghost/**",
      "./.worktrees/**",
      "./build/**",
      "./tests/**",
      "./docs/**",
    ]) {
      expect(nextConfig).toContain(`"${glob}"`)
    }
  })

  it("does not exclude package dist/ directories from file tracing", () => {
    expect(nextConfig).not.toContain('"./dist/**"')
  })

  it("keeps native and ONNX runtime packages out of the server bundle", () => {
    const externals =
      nextConfig.match(/serverExternalPackages:\s*\[([^\]]*)\]/)?.[1] ?? ""
    for (const pkg of [
      "better-sqlite3",
      "@huggingface/transformers",
      "onnxruntime-node",
    ]) {
      expect(externals).toContain(`"${pkg}"`)
    }
  })
})

describe("electron main packaged-app wiring", () => {
  const main = fs.readFileSync(path.join(__dirname, "../electron/main.mjs"), "utf8")

  it("keeps packaged data in userData and passes packaging info to the server", () => {
    expect(main).toContain('path.join(app.getPath("userData"), "data")')
    expect(main).toContain("isPackaged: app.isPackaged")
    expect(main).toContain("resourcesPath: process.resourcesPath")
  })

  it("labels the tray as Ghost", () => {
    expect(main).toContain('"Show Ghost"')
    expect(main).toContain('"Quit Ghost"')
    expect(main).toContain('setToolTip("Ghost")')
    expect(main).not.toContain('BotDeck"')
  })
})

describe("window zoom", () => {
  const main = fs.readFileSync(path.join(__dirname, "../electron/main.mjs"), "utf8")
  const pet = fs.readFileSync(path.join(__dirname, "../electron/pet-window.mjs"), "utf8")

  it("declares the main window zoom as 110%", () => {
    expect(main).toContain("const MAIN_ZOOM = 1.1\n")
    expect(main.match(/const MAIN_ZOOM\b/g)).toHaveLength(1)
  })

  it("opens the main window with an isolated 110% zoom", () => {
    const start = main.indexOf("async function openMain(")
    expect(start).toBeGreaterThanOrEqual(0)
    const body = main.slice(start, main.indexOf("\n}\n", start))
    expect(body).toContain("zoomFactor: MAIN_ZOOM")
    expect(body).toContain('zoomMode: "isolated"')
  })

  it("keeps the pet window on its own isolated zoom at 100%", () => {
    const start = pet.indexOf("webPreferences: {")
    expect(start).toBeGreaterThanOrEqual(0)
    const prefs = pet.slice(start, pet.indexOf("\n    },", start))
    expect(prefs).toContain('zoomMode: "isolated"')
    for (const [, value] of prefs.matchAll(/zoomFactor:\s*([^,\s}]+)/g)) {
      expect(Number(value)).toBe(1)
    }
  })
})

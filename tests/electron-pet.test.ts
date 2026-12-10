import fs from "node:fs"
import path from "node:path"
import vm from "node:vm"

import { describe, expect, it } from "vitest"

import {
  clampPetPosition,
  clampPetToDisplays,
  computeInitialPetBounds,
  computeVirtualWorkArea,
  PET_WINDOW_SIZE,
  // @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
} from "../electron/pet-window.mjs"
// @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
import { parseUnlockUrl, redactUnlockKey } from "../electron/server.mjs"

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
    expect(clampPetPosition(300, 400, PET_WINDOW_SIZE, primary)).toEqual({ x: 300, y: 400 })
  })

  it("clamps past the top-left edges", () => {
    expect(clampPetPosition(-500, -500, PET_WINDOW_SIZE, primary)).toEqual({ x: 0, y: 25 })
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
    expect(clampPetPosition(100.6, 200.4, PET_WINDOW_SIZE, primary)).toEqual({ x: 101, y: 200 })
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
    expect(computeVirtualWorkArea([{ x: NaN, y: 0, width: 10, height: 10 }])).toEqual(empty)
    expect(computeVirtualWorkArea([main, { x: 5000, y: 0, width: 0, height: 10 }]).maxX).toBe(1440)
  })
})

describe("clampPetToDisplays", () => {
  it("leaves positions inside a display untouched", () => {
    expect(clampPetToDisplays(300, 400, PET_WINDOW_SIZE, trio)).toEqual({ x: 300, y: 400 })
  })

  it("lets the pet walk onto a negative-x left monitor", () => {
    expect(clampPetToDisplays(-900, 600, PET_WINDOW_SIZE, trio)).toEqual({ x: -900, y: 600 })
  })

  it("lets the pet cross onto the right monitor once her center is over it", () => {
    // center x = 1340 + 110 = 1450, inside the right display
    expect(clampPetToDisplays(1340, 400, PET_WINDOW_SIZE, trio)).toEqual({ x: 1440, y: 400 })
    // center still on the main display: no jump yet
    expect(clampPetToDisplays(1200, 400, PET_WINDOW_SIZE, trio)).toEqual({ x: 1200, y: 400 })
  })

  it("clamps the height to the shorter display she is on", () => {
    // y = 800 is valid on the left monitor but too low on the right one
    expect(clampPetToDisplays(-500, 800, PET_WINDOW_SIZE, trio)).toEqual({ x: -500, y: 800 })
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
    expect(clampPetToDisplays(-9000, 300, PET_WINDOW_SIZE, trio)).toEqual({ x: -1920, y: 300 })
    // Far beyond the right edge
    expect(clampPetToDisplays(9000, 300, PET_WINDOW_SIZE, trio)).toEqual({ x: 2720 - 220, y: 300 })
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
    expect(clampPetToDisplays(NaN, Infinity, PET_WINDOW_SIZE, trio)).toEqual({ x: 0, y: 25 })
    expect(clampPetToDisplays(12.4, 7.6, PET_WINDOW_SIZE, [])).toEqual({ x: 12, y: 8 })
    expect(clampPetToDisplays(NaN, NaN, PET_WINDOW_SIZE, undefined)).toEqual({ x: 0, y: 0 })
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
      parseUnlockUrl("no link here", { baseUrl: "http://127.0.0.1:6796/", key: `${KEY}\n` })
    ).toBe(`http://127.0.0.1:6796/unlock?key=${KEY}`)
  })

  it("returns null without a link or a valid key", () => {
    expect(parseUnlockUrl("")).toBeNull()
    expect(parseUnlockUrl(undefined)).toBeNull()
    expect(parseUnlockUrl("", { baseUrl: "http://127.0.0.1:6796", key: "short" })).toBeNull()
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
      invoke: (channel: string, ...args: unknown[]) => calls.push({ kind: "invoke", channel, args }),
      send: (channel: string, ...args: unknown[]) => calls.push({ kind: "send", channel, args }),
      on: (channel: string, listener: (event: unknown, payload: unknown) => void) => listeners.set(channel, listener),
      removeListener: (channel: string) => listeners.delete(channel),
    },
  }
  const source = fs.readFileSync(path.join(__dirname, "../electron/preload.cjs"), "utf8")
  vm.runInNewContext(source, { require: (id: string) => (id === "electron" ? electron : undefined) })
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
    for (const name of ["movePetBy", "setPetPosition", "getPetBounds", "getWorkArea", "togglePet", "onPetCommand"]) {
      expect(typeof bridge[name]).toBe("function")
    }
    const received: unknown[] = []
    const unsubscribe = bridge.onDisplaysChanged((payload: unknown) => received.push(payload)) as () => void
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

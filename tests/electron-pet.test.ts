import { describe, expect, it } from "vitest"

// @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
import { clampPetPosition, computeInitialPetBounds, PET_WINDOW_SIZE } from "../electron/pet-window.mjs"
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

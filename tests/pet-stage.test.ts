import { describe, expect, it } from "vitest"

import {
  clampFloatingPosition,
  DEFAULT_PET_ID,
  resolvePetStageParams,
} from "@/components/pet/pet-stage"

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

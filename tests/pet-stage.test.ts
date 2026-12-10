import { isValidElement, type ReactElement } from "react"
import { describe, expect, it } from "vitest"

import PetPage from "@/app/pet/page"
import {
  clampFloatingPosition,
  DEFAULT_PET_ID,
  PetStage,
  resolvePetStageParams as resolvePetStageParamsFromComponent,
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

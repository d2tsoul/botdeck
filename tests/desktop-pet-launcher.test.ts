import { describe, expect, it } from "vitest"

import {
  getPetDisplayMeta,
  shouldRenderBrowserFloatingPet,
} from "@/components/pet/desktop-pet-launcher"

describe("shouldRenderBrowserFloatingPet", () => {
  it("renders when running in a regular browser and visible is true", () => {
    expect(shouldRenderBrowserFloatingPet(false, true)).toBe(true)
  })

  it("does not render in a regular browser when visible is false", () => {
    expect(shouldRenderBrowserFloatingPet(false, false)).toBe(false)
  })

  it("never renders inside Electron regardless of visibility", () => {
    expect(shouldRenderBrowserFloatingPet(true, true)).toBe(false)
    expect(shouldRenderBrowserFloatingPet(true, false)).toBe(false)
  })
})

describe("getPetDisplayMeta", () => {
  it("returns Verdia display metadata and avatar path", () => {
    const meta = getPetDisplayMeta("verdia")
    expect(meta.id).toBe("verdia")
    expect(meta.name).toBe("Verdia")
    expect(meta.subtitle.length).toBeGreaterThan(0)
    expect(meta.avatarUrl).toBe("/pets/verdia/avatar.png")
  })

  it("returns GPT-chan display metadata and avatar path", () => {
    const meta = getPetDisplayMeta("gpt-chan")
    expect(meta.id).toBe("gpt-chan")
    expect(meta.name).toBe("GPT-chan")
    expect(meta.subtitle.length).toBeGreaterThan(0)
    expect(meta.avatarUrl).toBe("/pets/gpt-chan/avatar.png")
  })

  it("normalizes case and surrounding whitespace", () => {
    expect(getPetDisplayMeta("  GPT-CHAN ")).toEqual(getPetDisplayMeta("gpt-chan"))
    expect(getPetDisplayMeta(" Verdia ")).toEqual(getPetDisplayMeta("verdia"))
  })

  it("falls back to Verdia for unknown or empty pet ids", () => {
    expect(getPetDisplayMeta("")).toEqual(getPetDisplayMeta("verdia"))
    expect(getPetDisplayMeta("unknown-pet")).toEqual(getPetDisplayMeta("verdia"))
    expect(getPetDisplayMeta("../etc/passwd")).toEqual(getPetDisplayMeta("verdia"))
  })
})

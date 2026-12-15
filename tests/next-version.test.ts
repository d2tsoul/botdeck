import { execFileSync } from "node:child_process"
import path from "node:path"

import { describe, expect, it } from "vitest"

// @ts-expect-error -- plain ESM script used by scripts/release.sh, no type declarations
import { nextVersion } from "../scripts/next-version.mjs"

const SCRIPT = path.join(__dirname, "..", "scripts", "next-version.mjs")

describe("nextVersion", () => {
  it("bumps the patch when the tag equals package.json's version", () => {
    expect(nextVersion("0.9.0", "v0.9.0")).toBe("0.9.1")
  })

  it("bumps from the latest tag when it is ahead of package.json", () => {
    expect(nextVersion("0.9.0", "v0.9.4")).toBe("0.9.5")
  })

  it("bumps from package.json when it is ahead of the latest tag", () => {
    expect(nextVersion("1.0.0", "v0.9.4")).toBe("1.0.1")
  })

  it("uses package.json alone when there is no release yet", () => {
    expect(nextVersion("0.9.0", null)).toBe("0.9.1")
    expect(nextVersion("0.9.0", "")).toBe("0.9.1")
    expect(nextVersion("0.9.0", undefined)).toBe("0.9.1")
  })

  it("treats a v-prefixed tag the same as one without the prefix", () => {
    expect(nextVersion("0.9.0", "v0.9.4")).toBe(nextVersion("0.9.0", "0.9.4"))
    expect(nextVersion("0.9.0", "0.9.4")).toBe("0.9.5")
  })

  it("compares version parts numerically, not as strings", () => {
    expect(nextVersion("0.9.0", "v0.10.0")).toBe("0.10.1")
  })

  it("rejects a malformed version", () => {
    expect(() => nextVersion("0.9", null)).toThrow(/Not a semver version/)
    expect(() => nextVersion("0.9.0", "latest")).toThrow(/Not a semver version/)
  })
})

describe("next-version CLI", () => {
  it("prints only the version", () => {
    expect(execFileSync("node", [SCRIPT, "0.9.0", "v0.9.4"], { encoding: "utf8" })).toBe(
      "0.9.5\n"
    )
    expect(execFileSync("node", [SCRIPT, "0.9.0"], { encoding: "utf8" })).toBe("0.9.1\n")
  })
})

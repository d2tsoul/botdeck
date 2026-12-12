import os from "node:os"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  assertAllowedDownloadUrl,
  isApplicationsInstall,
  resolveAppBundlePath,
  // @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
} from "../electron/updater.mjs"
import { REPOSITORY, REPOSITORY_URL, UPDATE_GUIDE_URL } from "@/lib/project"
import { newerVersion, pickDmgAsset } from "@/lib/updates"

describe("newerVersion", () => {
  it("compares patch, minor and major parts numerically", () => {
    expect(newerVersion("0.7.1", "0.7.0")).toBe(true)
    expect(newerVersion("0.8.0", "0.7.9")).toBe(true)
    expect(newerVersion("1.0.0", "0.99.99")).toBe(true)
    expect(newerVersion("0.7.10", "0.7.9")).toBe(true)
  })

  it("is false for equal or older versions", () => {
    expect(newerVersion("0.7.0", "0.7.0")).toBe(false)
    expect(newerVersion("0.6.9", "0.7.0")).toBe(false)
  })

  it("ignores a leading v on either side", () => {
    expect(newerVersion("v0.7.1", "0.7.0")).toBe(true)
    expect(newerVersion("v0.7.0", "0.7.0")).toBe(false)
    expect(newerVersion("0.7.1", "v0.7.0")).toBe(true)
  })
})

describe("pickDmgAsset", () => {
  const asset = (name: string) => ({
    name,
    browser_download_url: `https://github.com/d2tsoul/botdeck/releases/download/v0.7.1/${name}`,
  })

  it("prefers the Ghost arm64 .dmg", () => {
    expect(
      pickDmgAsset([
        asset("Ghost-0.7.1.dmg"),
        asset("Ghost-0.7.1-arm64.dmg.blockmap"),
        asset("Ghost-0.7.1-arm64.dmg"),
      ])
    ).toBe(asset("Ghost-0.7.1-arm64.dmg").browser_download_url)
  })

  it("falls back to the first .dmg", () => {
    expect(pickDmgAsset([asset("latest-mac.yml"), asset("Ghost-0.7.1-x64.dmg")])).toBe(
      asset("Ghost-0.7.1-x64.dmg").browser_download_url
    )
  })

  it("ignores .blockmap and .yml assets and handles missing lists", () => {
    expect(
      pickDmgAsset([asset("Ghost-0.7.1-arm64.dmg.blockmap"), asset("latest-mac.yml")])
    ).toBeNull()
    expect(pickDmgAsset([])).toBeNull()
    expect(pickDmgAsset(undefined)).toBeNull()
  })
})

describe("electron updater paths", () => {
  const home = "/Users/friend"
  const writable = { homeDir: home, isWritable: () => true }

  it("accepts .app bundles in /Applications and ~/Applications", () => {
    expect(isApplicationsInstall("/Applications/Ghost.app", writable)).toBe(true)
    expect(isApplicationsInstall(`${home}/Applications/Ghost.app`, writable)).toBe(true)
  })

  it("rejects non-.app paths, other folders, nested folders and read-only installs", () => {
    expect(isApplicationsInstall("/Applications/Ghost", writable)).toBe(false)
    expect(isApplicationsInstall("/Volumes/Ghost/Ghost.app", writable)).toBe(false)
    expect(isApplicationsInstall("/Applications/Tools/Ghost.app", writable)).toBe(false)
    expect(isApplicationsInstall(null, writable)).toBe(false)
    expect(
      isApplicationsInstall("/Applications/Ghost.app", {
        homeDir: home,
        isWritable: () => false,
      })
    ).toBe(false)
  })

  it("checks real writability by default", () => {
    const dir = path.join(os.tmpdir(), "Ghost.app")
    expect(isApplicationsInstall(dir)).toBe(false)
  })

  it("derives the .app bundle from the executable path", () => {
    expect(resolveAppBundlePath("/Applications/Ghost.app/Contents/MacOS/Ghost")).toBe(
      "/Applications/Ghost.app"
    )
    expect(
      resolveAppBundlePath(`${home}/Applications/Ghost.app/Contents/MacOS/Ghost`)
    ).toBe(`${home}/Applications/Ghost.app`)
  })

  it("returns null in dev", () => {
    expect(
      resolveAppBundlePath(
        "/src/botdeck/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
      )
    ).toBeNull()
    expect(resolveAppBundlePath("/usr/local/bin/node")).toBeNull()
    expect(resolveAppBundlePath("")).toBeNull()
  })

  it("only downloads over https from GitHub release hosts", () => {
    expect(() =>
      assertAllowedDownloadUrl(
        "https://github.com/d2tsoul/botdeck/releases/download/v0.7.1/Ghost-0.7.1-arm64.dmg"
      )
    ).not.toThrow()
    expect(() =>
      assertAllowedDownloadUrl("https://objects.githubusercontent.com/x/Ghost.dmg")
    ).not.toThrow()
    expect(() =>
      assertAllowedDownloadUrl("https://release-assets.githubusercontent.com/x/Ghost.dmg")
    ).not.toThrow()
    expect(() => assertAllowedDownloadUrl("http://github.com/x/Ghost.dmg")).toThrow()
    expect(() => assertAllowedDownloadUrl("https://evil.example/Ghost.dmg")).toThrow()
    expect(() => assertAllowedDownloadUrl("not a url")).toThrow()
  })
})

describe("project repository", () => {
  it("points updates at d2tsoul/botdeck releases", () => {
    expect(REPOSITORY).toBe("d2tsoul/botdeck")
    expect(REPOSITORY_URL).toBe("https://github.com/d2tsoul/botdeck")
    expect(UPDATE_GUIDE_URL).toBe("https://github.com/d2tsoul/botdeck/releases")
  })
})

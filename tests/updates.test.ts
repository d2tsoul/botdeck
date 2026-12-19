import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  assertAllowedDownloadUrl,
  isApplicationsInstall,
  resolveAppBundlePath,
  // @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
} from "../electron/updater.mjs"
import { updateButtonLabel } from "@/components/workspace/sidebar"
import { REPOSITORY, REPOSITORY_URL, UPDATE_GUIDE_URL } from "@/lib/project"
import { newerVersion, pickDmgAsset } from "@/lib/updates"

describe("newerVersion", () => {
  it("compares patch, minor and major parts numerically", () => {
    expect(newerVersion("0.7.1", "0.7.0")).toBe(true)
    expect(newerVersion("0.8.0", "0.7.9")).toBe(true)
    expect(newerVersion("0.9.0", "0.8.0")).toBe(true)
    expect(newerVersion("1.0.0", "0.99.99")).toBe(true)
    expect(newerVersion("0.7.10", "0.7.9")).toBe(true)
  })

  it("is false for equal or older versions", () => {
    expect(newerVersion("0.7.0", "0.7.0")).toBe(false)
    expect(newerVersion("0.6.9", "0.7.0")).toBe(false)
    expect(newerVersion("0.9.0", "0.9.0")).toBe(false)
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

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8")

describe("sidebar Update button", () => {
  const sidebar = read("components/workspace/sidebar.tsx")

  it("styles the expanded button as a prominent primary button that installs the update", () => {
    const start = sidebar.indexOf('data-slot="sidebar-update"')
    expect(start).toBeGreaterThan(-1)
    const button = sidebar.slice(start, sidebar.indexOf("</button>", start))
    expect(button).toContain("bg-primary")
    expect(button).toContain("text-primary-foreground")
    expect(button).toContain("hover:bg-primary/90")
    expect(button).toContain("active:bg-primary/80")
    expect(button).toContain("w-full")
    expect(button).toContain("updateButtonLabel(progress)")
    expect(sidebar).toContain(
      'bridge.installUpdate(update.dmgUrl, update.latestVersion ?? "")'
    )
    expect(sidebar).toContain("update.releaseUrl ?? UPDATE_GUIDE_URL")
  })

  it("shows a primary update button in the collapsed rail too", () => {
    const start = sidebar.indexOf('data-slot="sidebar-update-rail"')
    expect(start).toBeGreaterThan(-1)
    const button = sidebar.slice(start, sidebar.indexOf("</button>", start))
    expect(button).toContain("bg-primary")
    expect(button).toContain("text-primary-foreground")
    expect(button).toContain("hover:bg-primary/90")
    expect(sidebar).toContain(
      "<UpdateButton update={update} installer={updateInstaller} rail />"
    )
  })

  it("re-checks every 5 minutes and when the window regains focus", () => {
    expect(sidebar).toContain("const UPDATE_CHECK_INTERVAL_MS = 5 * 60_000")
    expect(sidebar).toContain('window.addEventListener("focus", onFocus)')
    expect(sidebar).toContain(
      'document.addEventListener("visibilitychange", onVisibility)'
    )
    expect(sidebar).toContain('document.visibilityState === "visible"')
  })

  it("labels idle, downloading and installing states", () => {
    expect(updateButtonLabel(null)).toBe("Update")
    expect(updateButtonLabel({ phase: "downloaded", percent: 100 })).toBe("Update")
    expect(updateButtonLabel({ phase: "downloading", percent: 42 })).toBe("Updating 42%")
    expect(updateButtonLabel({ phase: "installing", percent: 100 })).toBe(
      "Installing\u2026"
    )
    expect(updateButtonLabel({ phase: "relaunching", percent: 100 })).toBe(
      "Installing\u2026"
    )
  })
})

describe("Ghost version", () => {
  it("is 0.9.0 in package.json and package-lock.json", () => {
    expect(JSON.parse(read("package.json")).version).toBe("0.9.0")
    const lock = JSON.parse(read("package-lock.json"))
    expect(lock.version).toBe("0.9.0")
    expect(lock.packages[""].version).toBe("0.9.0")
  })
})

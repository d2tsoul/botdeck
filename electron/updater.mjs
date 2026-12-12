// One-click updates for the unsigned macOS build: download the release .dmg,
// copy Ghost.app out of it next to the running bundle, swap the two atomically
// and let main.mjs relaunch. No Squirrel.Mac, so no code-signing requirement.
// Dev checkouts (or read-only installs) just get the .dmg in ~/Downloads.

import { execFile } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

// Hosts GitHub serves release downloads from (github.com redirects to these)
export const ALLOWED_DOWNLOAD_HOSTS = [
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]

const APP_NAME = "Ghost.app"

function canWrite(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

// True for an .app bundle in /Applications or ~/Applications whose folder we
// can write to (the swap renames inside that folder)
export function isApplicationsInstall(
  appPath,
  { homeDir = os.homedir(), isWritable = canWrite } = {}
) {
  if (typeof appPath !== "string" || !appPath) return false
  const resolved = path.resolve(appPath)
  if (!resolved.endsWith(".app")) return false
  const parent = path.dirname(resolved)
  const roots = ["/Applications", path.join(homeDir, "Applications")]
  if (!roots.includes(parent)) return false
  return Boolean(isWritable(parent))
}

// /Applications/Ghost.app/Contents/MacOS/Ghost -> /Applications/Ghost.app;
// null when not running from an .app bundle (dev: node_modules/electron/...)
export function resolveAppBundlePath(execPath) {
  if (typeof execPath !== "string" || !execPath) return null
  const match = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)
  if (!match) return null
  const bundle = match[1]
  // Electron's own dev binary lives in node_modules/electron/dist/Electron.app
  if (bundle.split(path.sep).includes("node_modules")) return null
  return bundle
}

export function assertAllowedDownloadUrl(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error("Update URL is not a valid URL")
  }
  if (parsed.protocol !== "https:") throw new Error("Update URL must use https://")
  if (!ALLOWED_DOWNLOAD_HOSTS.includes(parsed.hostname)) {
    throw new Error(`Update URL host ${parsed.hostname} is not a GitHub release host`)
  }
  return parsed
}

async function download(url, dest, onProgress) {
  const response = await fetch(url, { redirect: "follow" })
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (HTTP ${response.status})`)
  }
  // Redirects must also land on a GitHub release host
  if (response.url) assertAllowedDownloadUrl(response.url)
  const total = Number(response.headers.get("content-length")) || 0
  const out = fs.createWriteStream(dest)
  const reader = response.body.getReader()
  let received = 0
  let lastPercent = -1
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (!out.write(value)) await new Promise((resolve) => out.once("drain", resolve))
      const percent = total ? Math.min(99, Math.floor((received / total) * 100)) : 0
      if (percent !== lastPercent) {
        lastPercent = percent
        onProgress({ phase: "downloading", percent })
      }
    }
  } finally {
    await new Promise((resolve, reject) => {
      out.once("error", reject)
      out.end(resolve)
    })
  }
  onProgress({ phase: "downloading", percent: 100 })
}

async function install(dmgPath, appPath) {
  const mountPoint = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-update-mount-"))
  const staged = `${appPath}.new`
  const old = `${appPath}.old`
  let attached = false
  try {
    await run("hdiutil", [
      "attach",
      dmgPath,
      "-nobrowse",
      "-readonly",
      "-mountpoint",
      mountPoint,
    ])
    attached = true
    let source = path.join(mountPoint, APP_NAME)
    if (!fs.existsSync(source)) {
      const firstApp = fs.readdirSync(mountPoint).find((name) => name.endsWith(".app"))
      if (!firstApp) throw new Error("The update .dmg contains no app")
      source = path.join(mountPoint, firstApp)
    }
    fs.rmSync(staged, { recursive: true, force: true })
    fs.rmSync(old, { recursive: true, force: true })
    await run("ditto", [source, staged])
    // Unsigned build: drop the download quarantine so Gatekeeper doesn't block it
    await run("xattr", ["-cr", staged]).catch(() => {})
    fs.renameSync(appPath, old)
    try {
      fs.renameSync(staged, appPath)
    } catch (error) {
      fs.renameSync(old, appPath)
      throw error
    }
    fs.rmSync(old, { recursive: true, force: true })
  } catch (error) {
    fs.rmSync(staged, { recursive: true, force: true })
    throw error
  } finally {
    if (attached) {
      await run("hdiutil", ["detach", mountPoint, "-quiet"]).catch(() =>
        run("hdiutil", ["detach", mountPoint, "-force", "-quiet"]).catch(() => {})
      )
    }
    fs.rmSync(mountPoint, { recursive: true, force: true })
  }
}

export async function downloadAndInstallDmg({ url, version, appPath, onProgress } = {}) {
  const progress = typeof onProgress === "function" ? onProgress : () => {}
  assertAllowedDownloadUrl(url)
  const label =
    (typeof version === "string" && version.replace(/[^\w.-]/g, "")) || "update"
  const dmgPath = path.join(os.tmpdir(), `Ghost-${label}.dmg`)
  try {
    await download(url, dmgPath, progress)

    if (isApplicationsInstall(appPath)) {
      progress({ phase: "installing", percent: 100 })
      await install(dmgPath, path.resolve(appPath))
      progress({ phase: "relaunching", percent: 100 })
      return { ok: true, installed: true, relaunch: true }
    }

    const downloadedPath = path.join(
      os.homedir(),
      "Downloads",
      `Ghost-${label}-arm64.dmg`
    )
    fs.mkdirSync(path.dirname(downloadedPath), { recursive: true })
    fs.copyFileSync(dmgPath, downloadedPath)
    progress({ phase: "downloaded", percent: 100 })
    return { ok: true, installed: false, relaunch: false, downloadedPath }
  } finally {
    fs.rmSync(dmgPath, { force: true })
  }
}

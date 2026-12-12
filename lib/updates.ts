import fs from "node:fs"
import path from "node:path"

import { getSetting } from "@/lib/config"
import { REPOSITORY } from "@/lib/project"
import { version } from "@/package.json"

// Whether a newer Xiryn is out, and how many stars the project has. The one
// request Xiryn makes on its own: GitHub's public API, asked when you open
// Xiryn, sending nothing about you. Off with XIRYN_UPDATE_CHECK=off or in
// Settings.

const API = `https://api.github.com/repos/${REPOSITORY}`
// Reloads within this long reuse the last answer, so they can't run into
// GitHub's limit of 60 requests an hour
const REUSE_MS = 60_000

export type UpdateInfo = {
  // The version this copy is running (package.json)
  currentVersion: string
  stars: number | null
  // How many commits main is ahead of this copy, when it's a git clone
  behind: number | null
  latestVersion: string | null
  // The latest release's macOS .dmg download, when it ships one
  dmgUrl: string | null
  // The latest release's GitHub page
  releaseUrl: string | null
  available: boolean
}

export type ReleaseAsset = { name?: string; browser_download_url?: string }

type Release = { tag_name?: string; html_url?: string; assets?: ReleaseAsset[] }

const globalForUpdates = globalThis as unknown as {
  __xirynUpdates?: { at: number; info: UpdateInfo } | null
  __xirynUpdatesRunning?: Promise<void> | null
}

export function updateChecksEnabled() {
  return getSetting("updates.check") !== "off"
}

async function github<T>(route: string): Promise<{ status: number; body: T | null }> {
  const response = await fetch(`${API}${route}`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "xiryn",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  })
  return {
    status: response.status,
    body: response.ok ? ((await response.json()) as T) : null,
  }
}

// The commit this copy is on, read straight from .git (no git needed)
function localCommit() {
  try {
    const gitDir = path.join(/*turbopackIgnore: true*/ process.cwd(), ".git")
    const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim()
    if (!head.startsWith("ref: ")) return /^[0-9a-f]{40}$/.test(head) ? head : null
    const ref = head.slice(5)
    const loose = path.join(gitDir, ...ref.split("/"))
    if (fs.existsSync(loose)) return fs.readFileSync(loose, "utf8").trim()
    const packed = fs.readFileSync(path.join(gitDir, "packed-refs"), "utf8")
    return packed.match(new RegExp(`^([0-9a-f]{40}) ${ref}$`, "m"))?.[1] ?? null
  } catch {
    return null
  }
}

// Whether `candidate` is a higher semver than `current` ("v" prefix allowed)
export function newerVersion(candidate: string, current: string) {
  const parse = (value: string) =>
    value
      .trim()
      .replace(/^v/i, "")
      .split(/[.+-]/)
      .slice(0, 3)
      .map((n) => Number(n) || 0)
  const [a, b] = [parse(candidate), parse(current)]
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return false
}

// The release's Apple Silicon .dmg (Ghost-*-arm64.dmg), else its first .dmg
export function pickDmgAsset(assets: ReleaseAsset[] | null | undefined): string | null {
  const dmgs = (Array.isArray(assets) ? assets : []).filter(
    (asset) =>
      typeof asset?.name === "string" &&
      asset.name.toLowerCase().endsWith(".dmg") &&
      typeof asset.browser_download_url === "string" &&
      asset.browser_download_url.length > 0
  )
  const arm64 =
    dmgs.find((asset) => /^ghost-.*-arm64\.dmg$/i.test(asset.name!)) ??
    dmgs.find((asset) => /arm64\.dmg$/i.test(asset.name!))
  return (arm64 ?? dmgs[0])?.browser_download_url ?? null
}

async function check(): Promise<UpdateInfo> {
  const [repo, release] = await Promise.all([
    github<{ stargazers_count: number }>(""),
    github<Release>("/releases/latest"),
  ])
  // Rate-limited or down: keep what we knew rather than hide an update
  if (!repo.body && !release.body) throw new Error(`GitHub answered ${repo.status}`)
  const latestVersion = release.body?.tag_name?.trim().replace(/^v/i, "") || null

  // A git clone compares commits, so anything pushed counts; other installs
  // compare the released version
  let behind: number | null = null
  const commit = localCommit()
  if (commit) {
    const compare = await github<{ status: string; ahead_by: number }>(
      `/compare/${commit}...main`
    )
    if (compare.body) {
      behind =
        compare.body.status === "ahead" || compare.body.status === "diverged"
          ? compare.body.ahead_by
          : 0
    }
  }

  return {
    currentVersion: version,
    stars: repo.body?.stargazers_count ?? null,
    behind,
    latestVersion,
    dmgUrl: pickDmgAsset(release.body?.assets),
    releaseUrl: release.body?.html_url ?? null,
    available:
      behind !== null
        ? behind > 0
        : Boolean(latestVersion && newerVersion(latestVersion, version)),
  }
}

// What was last learned, without asking GitHub (for rendering the page)
export function getUpdateInfo(): UpdateInfo | null {
  if (!updateChecksEnabled()) return null
  return globalForUpdates.__xirynUpdates?.info ?? null
}

// Asks GitHub now. The page calls this once when it loads; `force` skips the
// short reuse window (an explicit "check again").
export async function latestUpdateInfo({
  force = false,
}: { force?: boolean } = {}): Promise<UpdateInfo | null> {
  if (!updateChecksEnabled()) return null
  const cached = globalForUpdates.__xirynUpdates
  if (!force && cached && Date.now() - cached.at < REUSE_MS) return cached.info
  globalForUpdates.__xirynUpdatesRunning ??= check()
    .then((info) => {
      globalForUpdates.__xirynUpdates = { at: Date.now(), info }
    })
    // Offline or rate-limited: keep what we knew
    .catch(() => {})
    .finally(() => {
      globalForUpdates.__xirynUpdatesRunning = null
    })
  await globalForUpdates.__xirynUpdatesRunning
  return globalForUpdates.__xirynUpdates?.info ?? null
}

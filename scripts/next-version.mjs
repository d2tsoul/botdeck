#!/usr/bin/env node
// Next Ghost release version: one patch above the higher of package.json's
// version and the latest GitHub release tag. Used by scripts/release.sh.
//
//   node scripts/next-version.mjs <pkgVersion> [latestTag]   → prints e.g. 0.9.1
import { pathToFileURL } from "node:url"

function parse(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version).trim())
  if (!match) throw new Error(`Not a semver version: ${JSON.stringify(version)}`)
  return match.slice(1).map(Number)
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i]
  }
  return 0
}

export function nextVersion(pkgVersion, latestTag) {
  let base = parse(pkgVersion)
  if (latestTag != null && String(latestTag).trim() !== "") {
    const tag = parse(latestTag)
    if (compare(tag, base) > 0) base = tag
  }
  const [major, minor, patch] = base
  return `${major}.${minor}.${patch + 1}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [pkgVersion, latestTag] = process.argv.slice(2)
  if (!pkgVersion) {
    console.error("usage: node scripts/next-version.mjs <pkgVersion> [latestTag]")
    process.exit(2)
  }
  try {
    console.log(nextVersion(pkgVersion, latestTag ?? null))
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}

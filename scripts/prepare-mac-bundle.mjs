// Prepares everything electron-builder packs into Ghost.app:
//   1. `npm run build` (Next.js `output: "standalone"`)
//   2. copies the assets standalone output leaves out (.next/static, public,
//      db/migrations) next to .next/standalone/server.js
//   3. scrubs personal/dev files (data/, .env*, .ghost/, tests/, ...) from
//      .next/standalone so they can never ship in the .dmg
//   4. copies whole runtime packages Turbopack externalizes but file tracing
//      only partially copies (shiki + @shikijs/*, ONNX runtime) together with
//      their dependency closure into .next/standalone/node_modules
//   5. downloads a self-contained Node.js (build/runtime/node) plus the
//      matching better-sqlite3 prebuild, so Ghost.app never depends on the
//      host's Node version, and self-tests that pair with `SELECT 1` and
//      that it can import the bundled shiki
//   6. writes a 512×512 app icon to build/icon.png with a tiny pure-Node PNG
//      encoder, so packaging never depends on native image tooling

import { spawnSync } from "node:child_process"
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { deflateSync } from "node:zlib"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const STANDALONE = path.join(ROOT, ".next", "standalone")
const ICON = path.join(ROOT, "build", "icon.png")
const NPM = process.platform === "win32" ? "npm.cmd" : "npm"
const CACHE = path.join(ROOT, "build", "cache")
const RUNTIME_NODE = path.join(ROOT, "build", "runtime", "node")
const BS3_DIR = path.join(STANDALONE, "node_modules", "better-sqlite3")

// Node.js v22 LTS for darwin-arm64; its ABI must match the better-sqlite3 prebuild
export const BUNDLED_NODE_VERSION = "22.24.0"
export const BUNDLED_NODE_ABI = "127"
export const SCRUB_PATHS = [
  "data",
  ".env",
  ".env.local",
  ".ghost",
  ".worktrees",
  ".claude",
  "tests",
  "docs",
  "dist",
  "build",
  "coverage",
]

// Packages (or whole @scopes) copied in full into .next/standalone/node_modules,
// along with their dependencies; the required ones fail the build if missing
export const STANDALONE_MODULES = [
  "shiki",
  "@shikijs",
  "vscode-oniguruma",
  "onnxruntime-node",
  "@huggingface",
]
const REQUIRED_STANDALONE_MODULES = new Set(["shiki", "@shikijs"])

const nodeDistName = (version) => `node-v${version}-darwin-arm64`

export function bundledNodeUrl(version = BUNDLED_NODE_VERSION) {
  return `https://nodejs.org/dist/v${version}/${nodeDistName(version)}.tar.gz`
}

export function betterSqlitePrebuildUrl(version, abi = BUNDLED_NODE_ABI) {
  return `https://github.com/WiseLibs/better-sqlite3/releases/download/v${version}/better-sqlite3-v${version}-node-v${abi}-darwin-arm64.tar.gz`
}

function log(message) {
  console.log(`[prepare-mac-bundle] ${message}`)
}

function build() {
  // Next.js 16.4.3 can exit 1 once after printing its one-time upgrade
  // notice; a second run succeeds, so retry exactly once.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const { status } = spawnSync(NPM, ["run", "build"], { cwd: ROOT, stdio: "inherit" })
    if (status === 0) return
    if (attempt === 1) log(`npm run build exited with ${status}; retrying once`)
    else throw new Error(`npm run build failed with exit code ${status}`)
  }
}

function copyInto(from, to) {
  const src = path.join(ROOT, from)
  if (!existsSync(src)) throw new Error(`missing ${from}`)
  const dest = path.join(STANDALONE, to)
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(path.dirname(dest), { recursive: true })
  cpSync(src, dest, { recursive: true })
  log(`copied ${from} -> .next/standalone/${to}`)
}

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { encoding: "utf8", ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed: ${result.stderr || result.stdout}`)
  }
  return result.stdout.trim()
}

const isScope = (name) => name.startsWith("@") && !name.includes("/")

// Copies STANDALONE_MODULES and their dependency closure (dependencies +
// optionalDependencies) from <root>/node_modules into <standalone>/node_modules,
// replacing any partial copy left there by Next.js output file tracing
export function copyStandaloneModules(root = ROOT, standalone = STANDALONE) {
  const from = path.join(root, "node_modules")
  const to = path.join(standalone, "node_modules")
  const queue = [...STANDALONE_MODULES]
  const seen = new Set()
  const copied = []
  while (queue.length) {
    const name = queue.shift()
    if (seen.has(name)) continue
    seen.add(name)
    const src = path.join(from, name)
    if (!existsSync(src)) {
      if (REQUIRED_STANDALONE_MODULES.has(name))
        throw new Error(`missing node_modules/${name}`)
      continue
    }
    if (isScope(name)) {
      queue.push(...readdirSync(src).map((child) => `${name}/${child}`))
      continue
    }
    const pkgFile = path.join(src, "package.json")
    if (!existsSync(pkgFile)) continue
    const dest = path.join(to, name)
    rmSync(dest, { recursive: true, force: true })
    mkdirSync(path.dirname(dest), { recursive: true })
    cpSync(src, dest, { recursive: true, dereference: true })
    copied.push(name)
    const pkg = JSON.parse(readFileSync(pkgFile, "utf8"))
    queue.push(...Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies }))
  }
  log(`copied ${copied.length} packages into .next/standalone/node_modules`)
  return copied
}

export function scrubStandalone(dir = STANDALONE) {
  const envFiles = readdirSync(dir).filter((name) => name.startsWith(".env"))
  for (const name of new Set([...SCRUB_PATHS, ...envFiles])) {
    rmSync(path.join(dir, name), { recursive: true, force: true })
  }
  if (existsSync(path.join(dir, "data")))
    throw new Error(".next/standalone/data still exists")
  log(`scrubbed ${SCRUB_PATHS.join(", ")} (and any .env*) from .next/standalone`)
}

// Downloads `url` into build/cache/<file> once; later builds reuse it
async function cachedDownload(url) {
  const file = path.join(CACHE, path.basename(new URL(url).pathname))
  if (existsSync(file)) {
    log(`using cached ${path.relative(ROOT, file)}`)
    return file
  }
  log(`downloading ${url}`)
  const res = await fetch(url, { redirect: "follow" })
  if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`)
  mkdirSync(CACHE, { recursive: true })
  const partial = `${file}.partial`
  writeFileSync(partial, Buffer.from(await res.arrayBuffer()))
  cpSync(partial, file)
  rmSync(partial, { force: true })
  return file
}

// Extracts `member` from `archive` into a fresh, empty directory
function extractMember(archive, member) {
  const dir = path.join(CACHE, "extract")
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  run("tar", ["-xzf", archive, "-C", dir, member])
  const extracted = path.join(dir, member)
  if (!existsSync(extracted)) throw new Error(`${member} not found in ${archive}`)
  return { dir, extracted }
}

async function bundleNode() {
  const archive = await cachedDownload(bundledNodeUrl())
  const { dir, extracted } = extractMember(
    archive,
    `${nodeDistName(BUNDLED_NODE_VERSION)}/bin/node`
  )
  mkdirSync(path.dirname(RUNTIME_NODE), { recursive: true })
  rmSync(RUNTIME_NODE, { force: true })
  cpSync(extracted, RUNTIME_NODE)
  chmodSync(RUNTIME_NODE, 0o755)
  rmSync(dir, { recursive: true, force: true })
  const abi = run(RUNTIME_NODE, ["-p", "process.versions.modules"])
  if (abi !== BUNDLED_NODE_ABI) {
    throw new Error(`build/runtime/node reports ABI ${abi}, expected ${BUNDLED_NODE_ABI}`)
  }
  log(`bundled node v${BUNDLED_NODE_VERSION} (ABI ${abi}) -> build/runtime/node`)
}

function betterSqliteVersion() {
  for (const dir of [BS3_DIR, path.join(ROOT, "node_modules", "better-sqlite3")]) {
    const pkg = path.join(dir, "package.json")
    if (existsSync(pkg)) return JSON.parse(readFileSync(pkg, "utf8")).version
  }
  throw new Error("better-sqlite3 is not installed")
}

async function bundleBetterSqlite() {
  const version = betterSqliteVersion()
  const archive = await cachedDownload(betterSqlitePrebuildUrl(version))
  const { dir, extracted } = extractMember(archive, "build/Release/better_sqlite3.node")
  const dest = path.join(BS3_DIR, "build", "Release", "better_sqlite3.node")
  mkdirSync(path.dirname(dest), { recursive: true })
  rmSync(dest, { force: true })
  cpSync(extracted, dest)
  rmSync(dir, { recursive: true, force: true })
  log(`installed better-sqlite3 v${version} prebuild (node ABI ${BUNDLED_NODE_ABI})`)
}

// Fails the build unless the bundled node can load the bundled better-sqlite3
function verifyBundledSqlite() {
  const script = `const Database = require(${JSON.stringify(BS3_DIR)});
const db = new Database(":memory:");
const row = db.prepare("SELECT 1 AS ok").get();
db.close();
if (row.ok !== 1) throw new Error("SELECT 1 returned " + JSON.stringify(row));
console.log("ok");`
  const out = run(RUNTIME_NODE, ["-e", script], { cwd: STANDALONE })
  if (out !== "ok") throw new Error(`better-sqlite3 self-test printed ${out}`)
  log("self-test passed: build/runtime/node loads better-sqlite3 (SELECT 1)")
}

// Fails the build unless `nodeBin` can import the bundled shiki (and thereby
// every @shikijs/* package it needs) and highlight a snippet with it
export function verifyBundledShiki(nodeBin = RUNTIME_NODE, standalone = STANDALONE) {
  const entry = path.join(standalone, "node_modules", "shiki", "dist", "index.mjs")
  if (!existsSync(entry))
    throw new Error(".next/standalone/node_modules/shiki/dist/index.mjs missing")
  const script = `const m = await import(${JSON.stringify(pathToFileURL(entry).href)});
if (typeof m.codeToHtml !== "function") throw new Error("shiki codeToHtml is " + typeof m.codeToHtml);
const html = await m.codeToHtml("const a = 1", { lang: "js", theme: "github-dark" });
if (!html.includes("<pre")) throw new Error("shiki codeToHtml returned " + html.slice(0, 80));
console.log("ok");`
  const out = run(nodeBin, ["--input-type=module", "-e", script], { cwd: standalone })
  if (out !== "ok") throw new Error(`shiki self-test printed ${out}`)
  log(
    `self-test passed: ${path.relative(ROOT, nodeBin) || nodeBin} imports bundled shiki`
  )
}

// Fails the build unless `nodeBin` can import the bundled @huggingface/transformers
// (local Whisper speech-to-text) and it exposes `pipeline` and `env`
export function verifyBundledWhisper(nodeBin = RUNTIME_NODE, standalone = STANDALONE) {
  const pkg = path.join(
    standalone,
    "node_modules",
    "@huggingface",
    "transformers",
    "package.json"
  )
  if (!existsSync(pkg))
    throw new Error(
      ".next/standalone/node_modules/@huggingface/transformers/package.json missing"
    )
  const script = `const m = await import("@huggingface/transformers");
if (typeof m.pipeline !== "function") throw new Error("transformers pipeline is " + typeof m.pipeline);
if (!m.env || typeof m.env !== "object") throw new Error("transformers env is " + typeof m.env);
console.log("ok");`
  const out = run(nodeBin, ["--input-type=module", "-e", script], { cwd: standalone })
  if (out !== "ok") throw new Error(`@huggingface/transformers self-test printed ${out}`)
  log(
    `self-test passed: ${path.relative(ROOT, nodeBin) || nodeBin} imports bundled @huggingface/transformers`
  )
}

async function prepareRuntime() {
  if (process.env.PREPARE_MAC_BUNDLE_SKIP_DOWNLOAD === "1") {
    log("PREPARE_MAC_BUNDLE_SKIP_DOWNLOAD=1: skipping bundled node + better-sqlite3")
    verifyBundledShiki(process.execPath)
    verifyBundledWhisper(process.execPath)
    return
  }
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    throw new Error(
      `the bundled runtime is darwin-arm64; cannot verify it on ${process.platform}-${process.arch}`
    )
  }
  await bundleNode()
  await bundleBetterSqlite()
  verifyBundledSqlite()
  verifyBundledShiki()
  verifyBundledWhisper()
}

// --- PNG encoder -----------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, "ascii"), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

// rgba: Uint8Array of width*height*4 bytes
export function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(
      raw,
      y * (stride + 1) + 1
    )
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

// --- Icon artwork ----------------------------------------------------------

const SIZE = 512
const BG = [0x14, 0x14, 0x16] // #141416
const FG = [0xf2, 0xf2, 0xf3] // #F2F2F3

function insideRoundedSquare(x, y) {
  // macOS icon grid: 412px tile centred in 512, ~22% corner radius
  const min = 50
  const max = 462
  const r = 92
  if (x < min || x > max || y < min || y > max) return false
  const cx = Math.min(Math.max(x, min + r), max - r)
  const cy = Math.min(Math.max(y, min + r), max - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

function insideGhost(x, y) {
  const left = 156
  const right = 356
  const headY = 226
  const radius = (right - left) / 2
  const hem = 356
  // Eyes are cut out of the silhouette
  for (const ex of [218, 294]) {
    if ((x - ex) ** 2 / 15 ** 2 + (y - 222) ** 2 / 24 ** 2 <= 1) return false
  }
  if (y <= headY) return (x - 256) ** 2 + (y - headY) ** 2 <= radius * radius
  if (x < left || x > right) return false
  if (y <= hem) return true
  // Three rounded scallops along the hem
  const w = (right - left) / 3
  const cx = left + (Math.floor((x - left) / w) + 0.5) * w
  return (x - cx) ** 2 + (y - hem) ** 2 <= (w / 2) ** 2
}

export function renderIcon(size = SIZE) {
  const rgba = new Uint8Array(size * size * 4)
  const samples = 4
  const scale = SIZE / size
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let tile = 0
      let mark = 0
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const x = (px + (sx + 0.5) / samples) * scale
          const y = (py + (sy + 0.5) / samples) * scale
          if (!insideRoundedSquare(x, y)) continue
          tile++
          if (insideGhost(x, y)) mark++
        }
      }
      const i = (py * size + px) * 4
      if (!tile) continue
      const t = mark / tile
      for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(BG[c] + (FG[c] - BG[c]) * t)
      rgba[i + 3] = Math.round((255 * tile) / samples ** 2)
    }
  }
  return encodePng(size, size, rgba)
}

function writeIcon() {
  mkdirSync(path.dirname(ICON), { recursive: true })
  writeFileSync(ICON, renderIcon())
  log(`wrote ${path.relative(ROOT, ICON)} (${SIZE}x${SIZE})`)
}

async function main() {
  build()
  if (!existsSync(path.join(STANDALONE, "server.js"))) {
    throw new Error('.next/standalone/server.js missing; is output: "standalone" set?')
  }
  copyInto(".next/static", ".next/static")
  copyInto("public", "public")
  copyInto("db/migrations", "db/migrations")
  copyStandaloneModules()
  scrubStandalone()
  await prepareRuntime()
  writeIcon()
  log("ready for electron-builder")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main()
  } catch (error) {
    console.error(`[prepare-mac-bundle] ${error?.message ?? error}`)
    process.exit(1)
  }
}

// Prepares everything electron-builder packs into Ghost.app:
//   1. `npm run build` (Next.js `output: "standalone"`)
//   2. copies the assets standalone output leaves out (.next/static, public,
//      db/migrations) next to .next/standalone/server.js
//   3. writes a 512×512 app icon to build/icon.png with a tiny pure-Node PNG
//      encoder, so packaging never depends on native image tooling

import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { deflateSync } from "node:zlib"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const STANDALONE = path.join(ROOT, ".next", "standalone")
const ICON = path.join(ROOT, "build", "icon.png")
const NPM = process.platform === "win32" ? "npm.cmd" : "npm"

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

function main() {
  build()
  if (!existsSync(path.join(STANDALONE, "server.js"))) {
    throw new Error('.next/standalone/server.js missing; is output: "standalone" set?')
  }
  copyInto(".next/static", ".next/static")
  copyInto("public", "public")
  copyInto("db/migrations", "db/migrations")
  writeIcon()
  log("ready for electron-builder")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(`[prepare-mac-bundle] ${error?.message ?? error}`)
    process.exit(1)
  }
}

// Rolling local error log for the desktop app (~/Library/Logs/Ghost/ghost.log).
// Only errors and warnings are written, secrets are redacted first, and a
// failing write never throws: logging must not take Ghost down with it.

import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs"
import path from "node:path"

import { redactSecrets } from "./server.mjs"

export const LOG_FILE = "ghost.log"
const SOURCES = new Set(["main", "server", "window"])

// ghost.log, ghost.1.log, ghost.2.log, … (index 0 is the live file)
const fileAt = (dir, index) =>
  path.join(dir, index === 0 ? LOG_FILE : `ghost.${index}.log`)

// `secrets` is a list of literals to mask, or a function returning one (read
// lazily, since the browser key and api.token appear after the first boot)
export function createLogger({
  dir,
  maxBytes = 5 * 1024 * 1024,
  keep = 3,
  secrets,
} = {}) {
  const file = fileAt(dir, 0)

  const currentSecrets = () => {
    try {
      const list = typeof secrets === "function" ? secrets() : secrets
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  }

  const rotate = () => {
    rmSync(fileAt(dir, keep - 1), { force: true })
    for (let i = keep - 2; i >= 0; i--) {
      try {
        renameSync(fileAt(dir, i), fileAt(dir, i + 1))
      } catch {}
    }
  }

  const write = (level, source, message, stack) => {
    try {
      const tag = SOURCES.has(source) ? source : "main"
      let entry = `${new Date().toISOString()} ${level} [${tag}] ${String(message ?? "").trimEnd()}\n`
      if (stack) entry += `${String(stack).trimEnd()}\n`
      entry = redactSecrets(entry, currentSecrets())
      mkdirSync(dir, { recursive: true })
      let size = 0
      try {
        size = statSync(file).size
      } catch {}
      if (size > 0 && size + Buffer.byteLength(entry) > maxBytes) rotate()
      appendFileSync(file, entry)
    } catch {}
  }

  return {
    file,
    error: (source, message, stack) => write("ERROR", source, message, stack),
    warn: (source, message, stack) => write("WARN", source, message, stack),
  }
}

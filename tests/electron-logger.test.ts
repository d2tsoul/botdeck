import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"

// @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
import { createLogger } from "../electron/logger.mjs"
// @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
import { LOG_LINE_RE, readSecrets, redactSecrets } from "../electron/server.mjs"

const dirs: string[] = []
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-log-"))
  dirs.push(dir)
  return dir
}
const readLog = (dir: string, name = "ghost.log") =>
  fs.readFileSync(path.join(dir, name), "utf8")

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe("createLogger", () => {
  it("writes a window error with its stack to ghost.log", () => {
    const dir = tmpDir()
    const log = createLogger({ dir })
    const stack =
      "TypeError: boom\n    at render (app.js:1:2)\n    at commit (react.js:3:4)"
    log.error("window", "TypeError: boom", stack)
    const text = readLog(dir)
    expect(text).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ERROR \[window\] TypeError: boom\n/)
    expect(text).toContain("    at render (app.js:1:2)\n    at commit (react.js:3:4)\n")
  })

  it("tags warnings and each source", () => {
    const dir = tmpDir()
    const log = createLogger({ dir })
    log.warn("server", "slow compile")
    log.error("main", "crashed")
    const lines = readLog(dir).trim().split("\n")
    expect(lines[0]).toMatch(/ WARN \[server\] slow compile$/)
    expect(lines[1]).toMatch(/ ERROR \[main\] crashed$/)
  })

  it("redacts auth headers, API keys, unlock links and secret literals", () => {
    const dir = tmpDir()
    const browserKey = "b".repeat(43)
    const log = createLogger({ dir, secrets: () => [browserKey] })
    log.error(
      "server",
      [
        "Authorization: Bearer abc",
        "key sk-ant-api03-SECRETSECRETSECRET used",
        "open http://127.0.0.1:6796/unlock?key=UNLOCKKEYUNLOCKKEY",
        `cookie ${browserKey}`,
      ].join("\n")
    )
    const text = readLog(dir)
    expect(text).not.toContain("abc")
    expect(text).not.toContain("SECRETSECRET")
    expect(text).not.toContain("UNLOCKKEY")
    expect(text).not.toContain(browserKey)
    expect(text.match(/<redacted>/g)).toHaveLength(4)
  })

  it("rotates at maxBytes and keeps at most 3 files", () => {
    const dir = tmpDir()
    const log = createLogger({ dir, maxBytes: 200 })
    for (let i = 0; i < 40; i++) log.error("main", `error number ${i} ${"x".repeat(40)}`)
    expect(fs.readdirSync(dir).sort()).toEqual([
      "ghost.1.log",
      "ghost.2.log",
      "ghost.log",
    ])
    for (const name of fs.readdirSync(dir)) {
      expect(fs.statSync(path.join(dir, name)).size).toBeLessThanOrEqual(200)
    }
    expect(readLog(dir)).toContain("error number 39")
    expect(readLog(dir, "ghost.1.log")).not.toContain("error number 39")
  })

  it("never throws when the log cannot be written", () => {
    const dir = tmpDir()
    const blocker = path.join(dir, "not-a-dir")
    fs.writeFileSync(blocker, "")
    const log = createLogger({
      dir: blocker,
      secrets: () => {
        throw new Error("unreadable")
      },
    })
    expect(() => log.error("main", "lost")).not.toThrow()
  })
})

describe("redactSecrets", () => {
  it("masks bearer tokens, header variants, sk- keys and literals", () => {
    expect(redactSecrets("Authorization: Bearer abc.def")).toBe(
      "Authorization: <redacted>"
    )
    expect(redactSecrets('{"authorization":"tok123"}')).toBe(
      '{"authorization":"<redacted>"}'
    )
    expect(redactSecrets("OPENAI sk-proj-abcdefgh123")).toBe("OPENAI <redacted>")
    expect(redactSecrets("token=" + "t".repeat(40), ["t".repeat(40)])).toBe(
      "token=<redacted>"
    )
    expect(redactSecrets("x/unlock?key=abc")).toBe("x/unlock?key=<redacted>")
    expect(redactSecrets("plain text stays", ["", "short"])).toBe("plain text stays")
  })

  it("reads the browser key and api.token from the data dir", () => {
    const dir = tmpDir()
    const key = "k".repeat(43)
    fs.writeFileSync(path.join(dir, "browser.key"), `${key}\n`)
    fs.writeFileSync(path.join(dir, "api.token"), "a".repeat(43))
    expect(readSecrets(dir)).toEqual([key, "a".repeat(43)])
    expect(readSecrets(path.join(dir, "missing"))).toEqual([])
  })
})

describe("server output to the log", () => {
  const server = fs.readFileSync(path.join(__dirname, "../electron/server.mjs"), "utf8")

  it("keeps only error-like stdout lines", () => {
    expect(LOG_LINE_RE.test(" ⨯ Error: boom")).toBe(true)
    expect(LOG_LINE_RE.test("Unhandled rejection")).toBe(true)
    expect(LOG_LINE_RE.test(" ⚠ warning: slow")).toBe(true)
    expect(LOG_LINE_RE.test(" GET /api/threads 200 in 12ms")).toBe(false)
  })

  it("redacts both streams and always logs stderr through onLog", () => {
    expect(server).toContain("const redacted = redactSecrets(text, currentSecrets())")
    expect(server).toContain('if (isStderr) return void onLog("error", redacted)')
    expect(server).toContain("forward(process.stdout, false)")
    expect(server).toContain("forward(process.stderr, true)")
  })
})

describe("instrumentation onRequestError", () => {
  it("prints failed requests to stderr", async () => {
    const { onRequestError } = await import("../instrumentation")
    const printed: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => void printed.push(...args)
    try {
      const error = new Error("db locked")
      onRequestError(error, { method: "POST", path: "/api/threads" })
      expect(printed[0]).toBe(`[xiryn] request error POST /api/threads: ${error.stack}`)
    } finally {
      console.error = original
    }
  })
})

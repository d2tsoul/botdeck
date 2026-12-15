import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import vm from "node:vm"

import { describe, expect, it } from "vitest"

import {
  augmentedPath,
  parseUnlockUrl,
  redactUnlockKey,
  resolveNodeBinary,
  resolveServerLaunch,
  // @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
} from "../electron/server.mjs"
import {
  betterSqlitePrebuildUrl,
  BUNDLED_NODE_ABI,
  BUNDLED_NODE_VERSION,
  bundledNodeUrl,
  copyStandaloneModules,
  SCRUB_PATHS,
  scrubStandalone,
  STANDALONE_MODULES,
  verifyBundledShiki,
  // @ts-expect-error -- plain ESM build script, no type declarations
} from "../scripts/prepare-mac-bundle.mjs"

const KEY = "a".repeat(20) + "B_-9".repeat(6)

describe("parseUnlockUrl", () => {
  it("extracts the 127.0.0.1 unlock link from server logs", () => {
    const logs = `ready\n[xiryn] open Xiryn with this link: http://127.0.0.1:6796/unlock?key=${KEY}\n`
    expect(parseUnlockUrl(logs)).toBe(`http://127.0.0.1:6796/unlock?key=${KEY}`)
  })

  it("extracts localhost links on other ports", () => {
    expect(parseUnlockUrl(`go to http://localhost:3000/unlock?key=${KEY} now`)).toBe(
      `http://localhost:3000/unlock?key=${KEY}`
    )
  })

  it("ignores unlock links on non-loopback hosts", () => {
    expect(parseUnlockUrl(`http://evil.example:6796/unlock?key=${KEY}`)).toBeNull()
  })

  it("derives the link from the browser key when logs have none", () => {
    expect(
      parseUnlockUrl("no link here", {
        baseUrl: "http://127.0.0.1:6796/",
        key: `${KEY}\n`,
      })
    ).toBe(`http://127.0.0.1:6796/unlock?key=${KEY}`)
  })

  it("returns null without a link or a valid key", () => {
    expect(parseUnlockUrl("")).toBeNull()
    expect(parseUnlockUrl(undefined)).toBeNull()
    expect(
      parseUnlockUrl("", { baseUrl: "http://127.0.0.1:6796", key: "short" })
    ).toBeNull()
    expect(parseUnlockUrl("", { key: KEY })).toBeNull()
  })
})

describe("redactUnlockKey", () => {
  it("hides the raw key in forwarded server output", () => {
    const out = redactUnlockKey(`link: http://127.0.0.1:6796/unlock?key=${KEY}`)
    expect(out).toBe("link: http://127.0.0.1:6796/unlock?key=<redacted>")
    expect(out).not.toContain(KEY)
  })
})

function loadPreloadBridge() {
  const calls: Array<{ kind: string; channel: string; args: unknown[] }> = []
  const listeners = new Map<string, (event: unknown, payload: unknown) => void>()
  let bridge: Record<string, (...args: unknown[]) => unknown> = {}
  const electron = {
    contextBridge: {
      exposeInMainWorld: (_name: string, api: typeof bridge) => {
        bridge = api
      },
    },
    ipcRenderer: {
      invoke: (channel: string, ...args: unknown[]) =>
        calls.push({ kind: "invoke", channel, args }),
      send: (channel: string, ...args: unknown[]) =>
        calls.push({ kind: "send", channel, args }),
      on: (channel: string, listener: (event: unknown, payload: unknown) => void) =>
        listeners.set(channel, listener),
      removeListener: (channel: string) => listeners.delete(channel),
    },
  }
  const source = fs.readFileSync(path.join(__dirname, "../electron/preload.cjs"), "utf8")
  vm.runInNewContext(source, {
    require: (id: string) => (id === "electron" ? electron : undefined),
  })
  return { bridge, calls, listeners }
}

describe("preload botdeckDesktop bridge", () => {
  it("exposes only isElectron, the updater bridge, logError and revealMedia", () => {
    const { bridge } = loadPreloadBridge()
    expect(Object.keys(bridge).sort()).toEqual(
      [
        "installUpdate",
        "isElectron",
        "logError",
        "onUpdateProgress",
        "revealMedia",
      ].sort()
    )
  })

  it("invokes media:reveal with the media path", () => {
    const { bridge, calls } = loadPreloadBridge()
    bridge.revealMedia("/api/media/generated/cat.png")
    expect(calls).toEqual([
      { kind: "invoke", channel: "media:reveal", args: ["/api/media/generated/cat.png"] },
    ])
  })

  it("sends logError payloads on log:error", () => {
    const { bridge, calls } = loadPreloadBridge()
    const payload = { message: "TypeError: boom", stack: "at x", kind: "error" }
    bridge.logError(payload)
    expect(calls).toEqual([{ kind: "send", channel: "log:error", args: [payload] }])
  })

  it("invokes updater:install and forwards updater:progress payloads", () => {
    const { bridge, calls, listeners } = loadPreloadBridge()
    bridge.installUpdate("https://example.com/Ghost.dmg", "1.2.3")
    expect(calls).toEqual([
      {
        kind: "invoke",
        channel: "updater:install",
        args: ["https://example.com/Ghost.dmg", "1.2.3"],
      },
    ])
    const received: unknown[] = []
    const unsubscribe = bridge.onUpdateProgress((payload: unknown) =>
      received.push(payload)
    ) as () => void
    listeners.get("updater:progress")!({}, { percent: 50 })
    expect(received).toEqual([{ percent: 50 }])
    unsubscribe()
    expect(listeners.has("updater:progress")).toBe(false)
  })
})

describe("electron main window wiring", () => {
  const main = fs.readFileSync(path.join(__dirname, "../electron/main.mjs"), "utf8")

  it("registers only the updater, media reveal and log IPC and creates only the main window", () => {
    const channels = [...main.matchAll(/ipcMain\.(?:handle|on)\("([^"]+)"/g)].map(
      (match) => match[1]
    )
    expect(channels).toEqual(["updater:install", "media:reveal", "log:error"])
    const localImports = [...main.matchAll(/from "\.\/([^"]+)"/g)].map(
      (match) => match[1]
    )
    expect(localImports).toEqual([
      "logger.mjs",
      "permissions.mjs",
      "server.mjs",
      "updater.mjs",
    ])
    expect(main.match(/new BrowserWindow\(/g)).toHaveLength(1)
    expect(main).not.toContain("screen.on(")
  })

  it("prints a smoke status line with only the main window fields", () => {
    expect(main).toContain("JSON.stringify({ ok: true, mainLoaded: true })")
    expect(main.match(/\w+Loaded\b/g)).toEqual(["mainLoaded"])
    expect(main).not.toMatch(/\w+Bounds:/)
  })

  it("loads the tray icon from electron/tray-icon.png next to main.mjs", () => {
    expect(main).toContain('path.join(DIR, "tray-icon.png")')
    expect(main).not.toContain("avatar.png")
    expect(fs.existsSync(path.join(__dirname, "../electron/tray-icon.png"))).toBe(true)
  })

  it("keeps only Show Ghost, a separator and Quit Ghost in the tray menu", () => {
    const start = main.indexOf("Menu.buildFromTemplate([")
    const menu = main.slice(start, main.indexOf("])", start))
    expect(menu.match(/label:/g)).toHaveLength(2)
    expect(menu.match(/type: "separator"/g)).toHaveLength(1)
    expect(menu).not.toMatch(/Floating|Character|Roaming/)
  })

  it("keeps the standard app menus and adds Help → Open logs folder", () => {
    const start = main.indexOf("function appMenuTemplate()")
    const menu = main.slice(start, main.indexOf("\n}\n", start))
    for (const role of ["appMenu", "editMenu", "viewMenu", "windowMenu", "help"]) {
      expect(menu).toContain(`role: "${role}"`)
    }
    expect(menu).toContain('label: "Open logs folder"')
    expect(menu).toContain('shell.openPath(app.getPath("logs"))')
    expect(main).toContain(
      "Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate()))"
    )
  })

  it("logs uncaught main errors and validates window error payloads", () => {
    expect(main).toContain('process.on("uncaughtException"')
    expect(main).toContain('process.on("unhandledRejection"')
    expect(main).toContain('if (typeof message !== "string") return null')
    expect(main).toContain("20 * 1024")
  })
})

describe("media:reveal in main", () => {
  const main = fs.readFileSync(path.join(__dirname, "../electron/main.mjs"), "utf8")
  // Runs main's own resolveMediaFile against a temporary DATA_DIR
  function loadResolver(dataDir: string) {
    const source = main.slice(
      main.indexOf("const MEDIA_ROOTS"),
      main.indexOf("const alive = ")
    )
    const context = { fs, path, DATA_DIR: dataDir, resolve: null as unknown }
    vm.runInNewContext(`${source}\nresolve = resolveMediaFile`, context)
    return context.resolve as (input: unknown) => string | null
  }

  function setup() {
    const dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "reveal-")))
    for (const root of ["uploads", "generated"]) fs.mkdirSync(path.join(dataDir, root))
    fs.writeFileSync(path.join(dataDir, "generated", "cat.png"), "png")
    fs.writeFileSync(path.join(dataDir, "uploads", "dog_1.JPG"), "jpg")
    fs.writeFileSync(path.join(dataDir, "secret.png"), "nope")
    fs.writeFileSync(path.join(dataDir, "generated", "notes.txt"), "txt")
    fs.symlinkSync(
      path.join(dataDir, "secret.png"),
      path.join(dataDir, "generated", "link.png")
    )
    return { dataDir, resolve: loadResolver(dataDir) }
  }

  it("resolves uploads and generated pictures under DATA_DIR", () => {
    const { dataDir, resolve } = setup()
    expect(resolve("/api/media/generated/cat.png")).toBe(
      path.join(dataDir, "generated", "cat.png")
    )
    expect(resolve("/api/media/uploads/dog_1.JPG")).toBe(
      path.join(dataDir, "uploads", "dog_1.JPG")
    )
  })

  it("rejects every other input", () => {
    const { resolve } = setup()
    for (const input of [
      undefined,
      42,
      { path: "/api/media/generated/cat.png" },
      "",
      "/api/media/generated/missing.png",
      "/api/media/other/cat.png",
      "/api/media/generated/../secret.png",
      "/api/media/generated/..%2Fsecret.png",
      "/api/media/generated/link.png",
      "/api/media/generated/notes.txt",
      "/api/media/generated/cat.png/x",
      "api/media/generated/cat.png",
      "http://127.0.0.1:6796/api/media/generated/cat.png",
      "/api/media/generated/cat.png?x=1",
    ]) {
      expect(resolve(input)).toBeNull()
    }
  })

  it("only reveals a resolved file with shell.showItemInFolder", () => {
    const start = main.indexOf('ipcMain.handle("media:reveal"')
    const handler = main.slice(start, main.indexOf("})", start))
    expect(handler).toContain("const file = resolveMediaFile(mediaPath)")
    expect(handler).toContain("if (!file) return false")
    expect(handler).toContain("shell.showItemInFolder(file)")
  })
})

describe("augmentedPath", () => {
  it("adds Homebrew, /usr/local, ~/.local/bin and ~/.volta/bin to a minimal Finder PATH", () => {
    const parts = augmentedPath({ PATH: "/usr/bin:/bin" }, "/Users/me").split(":")
    expect(parts).toEqual([
      "/usr/bin",
      "/bin",
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/Users/me/.local/bin",
      "/Users/me/.volta/bin",
    ])
  })

  it("never duplicates entries already on PATH", () => {
    const parts = augmentedPath(
      { PATH: "/opt/homebrew/bin:/usr/bin:/Users/me/.local/bin:/usr/bin" },
      "/Users/me"
    ).split(":")
    expect(new Set(parts).size).toBe(parts.length)
    expect(parts.filter((p: string) => p === "/opt/homebrew/bin")).toHaveLength(1)
    expect(parts.indexOf("/opt/homebrew/bin")).toBe(0)
    expect(parts).toContain("/Users/me/.local/bin")
  })

  it("works when PATH is unset", () => {
    expect(augmentedPath({}, "/h").split(":")).toEqual([
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/h/.local/bin",
      "/h/.volta/bin",
    ])
  })
})

describe("resolveServerLaunch", () => {
  it("runs Resources/standalone/server.js when packaged", () => {
    const launch = resolveServerLaunch({
      cwd: "/repo",
      isPackaged: true,
      resourcesPath: "/Applications/Ghost.app/Contents/Resources",
    })
    expect(launch).toEqual({
      kind: "standalone",
      cwd: "/Applications/Ghost.app/Contents/Resources/standalone",
      entry: "/Applications/Ghost.app/Contents/Resources/standalone/server.js",
    })
  })

  it("runs the next CLI from the checkout in dev", () => {
    const cwd = path.join(os.tmpdir(), "ghost-no-build")
    const launch = resolveServerLaunch({
      cwd,
      isPackaged: false,
      resourcesPath: path.join(os.tmpdir(), "ghost-no-resources"),
    })
    expect(launch.kind).toBe("next")
    expect(launch.cwd).toBe(cwd)
    expect(["dev", "start"]).toContain(launch.mode)
    expect(launch.entry).toBe(
      path.join(cwd, "node_modules", "next", "dist", "bin", "next")
    )
  })

  it("uses standalone when resourcesPath already contains server.js", () => {
    const resources = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-res-"))
    fs.mkdirSync(path.join(resources, "standalone"))
    fs.writeFileSync(path.join(resources, "standalone", "server.js"), "")
    try {
      const launch = resolveServerLaunch({
        cwd: "/repo",
        isPackaged: false,
        resourcesPath: resources,
      })
      expect(launch.kind).toBe("standalone")
      expect(launch.entry).toBe(path.join(resources, "standalone", "server.js"))
    } finally {
      fs.rmSync(resources, { recursive: true, force: true })
    }
  })
})

describe("resolveNodeBinary", () => {
  function withTempDir(fn: (dir: string) => void) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-node-"))
    try {
      fn(dir)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
  function fakeNode(dir: string) {
    const file = path.join(dir, "node")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(file, "#!/bin/sh\n")
    fs.chmodSync(file, 0o755)
    return file
  }

  it("prefers Resources/bin/node even when PATH is empty", () => {
    withTempDir((resources) => {
      const bundled = fakeNode(path.join(resources, "bin"))
      expect(
        resolveNodeBinary({
          resourcesPath: resources,
          isPackaged: true,
          env: { PATH: "" },
          homeDir: "/nonexistent",
        })
      ).toBe(bundled)
    })
  })

  it("prefers Resources/bin/node over another node on PATH", () => {
    withTempDir((dir) => {
      const resources = path.join(dir, "Resources")
      const bundled = fakeNode(path.join(resources, "bin"))
      const systemBin = path.join(dir, "system-bin")
      fakeNode(systemBin)
      expect(
        resolveNodeBinary({
          resourcesPath: resources,
          isPackaged: false,
          env: { PATH: systemBin },
          homeDir: "/nonexistent",
        })
      ).toBe(bundled)
    })
  })

  it("lets BOTDECK_NODE override the bundled node", () => {
    withTempDir((resources) => {
      fakeNode(path.join(resources, "bin"))
      expect(
        resolveNodeBinary({
          resourcesPath: resources,
          isPackaged: true,
          env: { BOTDECK_NODE: "/custom/node", PATH: "" },
          homeDir: "/nonexistent",
        })
      ).toBe("/custom/node")
    })
  })

  it("falls back to the current Node outside Electron in dev", () => {
    expect(
      resolveNodeBinary({
        resourcesPath: path.join(os.tmpdir(), "ghost-no-resources"),
        isPackaged: false,
        env: { PATH: "" },
        homeDir: "/nonexistent",
      })
    ).toBe(process.execPath)
  })

  it("searches augmentedPath for node under Electron in dev", () => {
    const versions = process.versions as Record<string, string | undefined>
    versions.electron = "99.0.0"
    try {
      withTempDir((dir) => {
        const systemBin = path.join(dir, "bin")
        const systemNode = fakeNode(systemBin)
        expect(
          resolveNodeBinary({
            resourcesPath: path.join(dir, "no-resources"),
            env: { PATH: systemBin },
            homeDir: "/nonexistent",
          })
        ).toBe(systemNode)
        expect(
          resolveNodeBinary({
            env: { PATH: path.join(dir, "empty") },
            homeDir: "/nonexistent",
          })
        ).toMatch(/(^|\/)node$/)
      })
    } finally {
      delete versions.electron
    }
  })
})

describe("server spawn env", () => {
  const server = fs.readFileSync(path.join(__dirname, "../electron/server.mjs"), "utf8")

  it("never opens the external browser and logs the chosen node", () => {
    expect(server).toContain('XIRYN_NO_BROWSER: "1"')
    expect(server).toContain("node: ${nodeBinary}")
  })
})

describe("prepare-mac-bundle runtime", () => {
  it("pins Node v22 LTS darwin-arm64 with ABI 127", () => {
    expect(BUNDLED_NODE_VERSION).toBe("22.24.0")
    expect(BUNDLED_NODE_ABI).toBe("127")
    expect(bundledNodeUrl()).toBe(
      "https://nodejs.org/dist/v22.24.0/node-v22.24.0-darwin-arm64.tar.gz"
    )
  })

  it("builds the matching better-sqlite3 prebuild URL", () => {
    expect(betterSqlitePrebuildUrl("12.11.1")).toBe(
      "https://github.com/WiseLibs/better-sqlite3/releases/download/v12.11.1/better-sqlite3-v12.11.1-node-v127-darwin-arm64.tar.gz"
    )
  })

  it("scrubs local data and dev files from the standalone output", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-standalone-"))
    try {
      for (const name of ["data", ".ghost", "tests"]) {
        fs.mkdirSync(path.join(dir, name))
        fs.writeFileSync(path.join(dir, name, "secret"), "x")
      }
      for (const name of [".env", ".env.local", ".env.production"]) {
        fs.writeFileSync(path.join(dir, name), "KEY=1")
      }
      fs.writeFileSync(path.join(dir, "server.js"), "")
      scrubStandalone(dir)
      expect(fs.readdirSync(dir)).toEqual(["server.js"])
      expect(SCRUB_PATHS).toEqual(expect.arrayContaining(["data", ".env", ".ghost"]))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("prepare-mac-bundle standalone modules", () => {
  const script = fs.readFileSync(
    path.join(__dirname, "../scripts/prepare-mac-bundle.mjs"),
    "utf8"
  )

  function writePkg(dir: string, name: string, deps: Record<string, string> = {}) {
    const pkgDir = path.join(dir, "node_modules", name)
    fs.mkdirSync(path.join(pkgDir, "dist"), { recursive: true })
    fs.writeFileSync(
      path.join(pkgDir, "package.json"),
      JSON.stringify({ name, dependencies: deps })
    )
    fs.writeFileSync(path.join(pkgDir, "dist", "index.mjs"), "export {}")
  }

  it("lists shiki, @shikijs and the ONNX runtime packages", () => {
    expect(STANDALONE_MODULES).toEqual(
      expect.arrayContaining(["shiki", "@shikijs", "onnxruntime-node", "@huggingface"])
    )
  })

  it("copies shiki, every @shikijs package and their dependencies in full", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-root-"))
    const standalone = path.join(root, "standalone")
    try {
      writePkg(root, "shiki", { "@shikijs/core": "1" })
      writePkg(root, "@shikijs/core", { "hast-util-to-html": "1", "not-installed": "1" })
      writePkg(root, "@shikijs/langs")
      writePkg(root, "hast-util-to-html")
      writePkg(root, "unrelated")
      // Next.js file tracing leaves a package.json-only shiki behind
      fs.mkdirSync(path.join(standalone, "node_modules", "shiki"), { recursive: true })
      fs.writeFileSync(
        path.join(standalone, "node_modules", "shiki", "package.json"),
        "{}"
      )

      const copied = copyStandaloneModules(root, standalone)

      expect(copied.sort()).toEqual(
        ["@shikijs/core", "@shikijs/langs", "hast-util-to-html", "shiki"].sort()
      )
      for (const name of [
        "shiki",
        "@shikijs/core",
        "@shikijs/langs",
        "hast-util-to-html",
      ]) {
        expect(
          fs.existsSync(path.join(standalone, "node_modules", name, "dist", "index.mjs"))
        ).toBe(true)
      }
      expect(fs.existsSync(path.join(standalone, "node_modules", "unrelated"))).toBe(
        false
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("fails when shiki is not installed", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-root-"))
    try {
      expect(() => copyStandaloneModules(root, path.join(root, "standalone"))).toThrow(
        "missing node_modules/shiki"
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  // Copies real node_modules from disk, which can exceed 5s on a cold cache
  it(
    "copies the real shiki closure and imports it with node",
    { timeout: 30_000 },
    () => {
      const standalone = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-standalone-"))
      try {
        copyStandaloneModules(path.join(__dirname, ".."), standalone)
        expect(() => verifyBundledShiki(process.execPath, standalone)).not.toThrow()
      } finally {
        fs.rmSync(standalone, { recursive: true, force: true })
      }
    }
  )

  it("fails the shiki self-test when shiki/dist is missing", () => {
    const standalone = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-standalone-"))
    try {
      expect(() => verifyBundledShiki(process.execPath, standalone)).toThrow(
        "shiki/dist/index.mjs missing"
      )
    } finally {
      fs.rmSync(standalone, { recursive: true, force: true })
    }
  })

  it("copies modules before scrubbing and self-tests shiki after better-sqlite3", () => {
    const main = script.slice(script.indexOf("async function main()"))
    expect(main.indexOf("copyStandaloneModules()")).toBeGreaterThan(-1)
    expect(main.indexOf("copyStandaloneModules()")).toBeLessThan(
      main.indexOf("scrubStandalone()")
    )
    expect(script).toMatch(/verifyBundledSqlite\(\)\n\s+verifyBundledShiki\(\)/)
  })
})

describe("packaging config", () => {
  const builder = fs.readFileSync(path.join(__dirname, "../electron-builder.yml"), "utf8")
  const nextConfig = fs.readFileSync(path.join(__dirname, "../next.config.ts"), "utf8")

  it("ships build/runtime/node as Resources/bin/node and never data/", () => {
    expect(builder).toMatch(/- from: build\/runtime\/node\n\s+to: bin\/node/)
    expect(builder).toContain('"!data/**"')
  })

  it("excludes local data and tooling from Next.js file tracing", () => {
    for (const glob of [
      "./data/**",
      "./.ghost/**",
      "./.worktrees/**",
      "./build/**",
      "./tests/**",
      "./docs/**",
    ]) {
      expect(nextConfig).toContain(`"${glob}"`)
    }
  })

  it("does not exclude package dist/ directories from file tracing", () => {
    expect(nextConfig).not.toContain('"./dist/**"')
  })

  it("keeps native and ONNX runtime packages out of the server bundle", () => {
    const externals =
      nextConfig.match(/serverExternalPackages:\s*\[([^\]]*)\]/)?.[1] ?? ""
    for (const pkg of [
      "better-sqlite3",
      "@huggingface/transformers",
      "onnxruntime-node",
    ]) {
      expect(externals).toContain(`"${pkg}"`)
    }
  })
})

describe("electron main packaged-app wiring", () => {
  const main = fs.readFileSync(path.join(__dirname, "../electron/main.mjs"), "utf8")

  it("keeps packaged data in userData and passes packaging info to the server", () => {
    expect(main).toContain('path.join(app.getPath("userData"), "data")')
    expect(main).toContain("isPackaged: app.isPackaged")
    expect(main).toContain("resourcesPath: process.resourcesPath")
  })

  it("labels the tray as Ghost", () => {
    expect(main).toContain('"Show Ghost"')
    expect(main).toContain('"Quit Ghost"')
    expect(main).toContain('setToolTip("Ghost")')
    expect(main).not.toContain('BotDeck"')
  })
})

describe("window zoom", () => {
  const main = fs.readFileSync(path.join(__dirname, "../electron/main.mjs"), "utf8")

  it("declares the main window zoom as 110%", () => {
    expect(main).toContain("const MAIN_ZOOM = 1.1\n")
    expect(main.match(/const MAIN_ZOOM\b/g)).toHaveLength(1)
  })

  it("opens the main window with an isolated 110% zoom", () => {
    const start = main.indexOf("async function openMain(")
    expect(start).toBeGreaterThanOrEqual(0)
    const body = main.slice(start, main.indexOf("\n}\n", start))
    expect(body).toContain("zoomFactor: MAIN_ZOOM")
    expect(body).toContain('zoomMode: "isolated"')
  })
})

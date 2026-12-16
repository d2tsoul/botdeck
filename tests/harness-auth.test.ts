import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const spawnMock = vi.hoisted(() => vi.fn())

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>()
  return {
    ...actual,
    spawn: spawnMock,
  }
})

const { POST: loginHarness } = await import("@/app/api/harnesses/login/route")
const { GET: statusHarnesses } = await import("@/app/api/harnesses/status/route")
const { harnessAuthStatus } = await import("@/lib/harnesses/detect")
const { clearHarnessBinaryCache, isHarnessSimulatedSignedOut } =
  await import("@/lib/harnesses/runner")
const { formatPlanLabel, installCommandForPlatform, readySubtitle } =
  await import("@/components/settings/coding-agents")
const { HARNESS_INSTALL_INFO } = await import("@/lib/harnesses/models")

const originalPath = process.env.PATH
const originalMissing = process.env.GHOST_SIMULATE_MISSING_HARNESSES
const originalSignedOut = process.env.GHOST_SIMULATE_SIGNED_OUT_HARNESSES
const originalWalkthrough = process.env.XIRYN_WALKTHROUGH

let tempDir: string | undefined

function writeStub(name: "claude" | "agy", scriptBody: string) {
  if (!tempDir) {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-auth-"))
  }
  const file = path.join(tempDir, name)
  fs.writeFileSync(file, `#!/bin/sh\n${scriptBody}\n`, { mode: 0o755 })
  process.env.PATH = `${tempDir}${path.delimiter}${originalPath ?? ""}`
  clearHarnessBinaryCache()
  return file
}

beforeEach(() => {
  spawnMock.mockReset()
  delete process.env.GHOST_SIMULATE_MISSING_HARNESSES
  delete process.env.GHOST_SIMULATE_SIGNED_OUT_HARNESSES
  delete process.env.XIRYN_WALKTHROUGH
  clearHarnessBinaryCache()
})

afterEach(() => {
  process.env.PATH = originalPath
  if (originalMissing === undefined) delete process.env.GHOST_SIMULATE_MISSING_HARNESSES
  else process.env.GHOST_SIMULATE_MISSING_HARNESSES = originalMissing
  if (originalSignedOut === undefined)
    delete process.env.GHOST_SIMULATE_SIGNED_OUT_HARNESSES
  else process.env.GHOST_SIMULATE_SIGNED_OUT_HARNESSES = originalSignedOut
  if (originalWalkthrough === undefined) delete process.env.XIRYN_WALKTHROUGH
  else process.env.XIRYN_WALKTHROUGH = originalWalkthrough
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  tempDir = undefined
  clearHarnessBinaryCache()
})

describe.skipIf(process.platform === "win32")("harnessAuthStatus", () => {
  it("reads loggedIn: true and subscriptionType from claude auth status --json", async () => {
    writeStub(
      "claude",
      `if [ "$1" = "auth" ] && [ "$2" = "status" ] && [ "$3" = "--json" ]; then
        printf '%s\\n' '{"loggedIn":true,"subscriptionType":"max","email":"alice@example.com","accessToken":"secret-tok"}'
        exit 0
      fi
      echo "2.1.12"`
    )
    const status = await harnessAuthStatus("claude", { home: tempDir })
    expect(status).toEqual({ signedIn: true, plan: "max" })
    expect(Object.keys(status).sort()).toEqual(["plan", "signedIn"])
  })

  it("returns signedIn: false and plan: null when claude reports loggedIn: false", async () => {
    writeStub("claude", `printf '%s\\n' '{"loggedIn":false,"subscriptionType":"max"}'`)
    await expect(harnessAuthStatus("claude", { home: tempDir })).resolves.toEqual({
      signedIn: false,
      plan: null,
    })
  })

  it("returns signedIn: false and plan: null on bad JSON from claude", async () => {
    writeStub("claude", `echo "not json {"`)
    await expect(harnessAuthStatus("claude", { home: tempDir })).resolves.toEqual({
      signedIn: false,
      plan: null,
    })
  })

  it("returns signedIn: false and plan: null when claude times out", async () => {
    writeStub("claude", `sleep 5`)
    await expect(
      harnessAuthStatus("claude", { home: tempDir, timeoutMs: 150 })
    ).resolves.toEqual({
      signedIn: false,
      plan: null,
    })
  })

  it("treats agy login --status exit 0 as signed in and exit 1 as signed out", async () => {
    writeStub(
      "agy",
      `if [ "$1" = "login" ] && [ "$2" = "--status" ]; then exit 0; fi
      echo "1.5.29"`
    )
    await expect(harnessAuthStatus("agy", { home: tempDir })).resolves.toEqual({
      signedIn: true,
      plan: null,
    })

    writeStub(
      "agy",
      `if [ "$1" = "login" ] && [ "$2" = "--status" ]; then exit 1; fi
      echo "1.5.29"`
    )
    await expect(harnessAuthStatus("agy", { home: tempDir })).resolves.toEqual({
      signedIn: false,
      plan: null,
    })
  })

  it("returns signedIn: false and plan: null when the binary is missing", async () => {
    process.env.GHOST_SIMULATE_MISSING_HARNESSES = "claude,agy"
    await expect(harnessAuthStatus("claude")).resolves.toEqual({
      signedIn: false,
      plan: null,
    })
    await expect(harnessAuthStatus("agy")).resolves.toEqual({
      signedIn: false,
      plan: null,
    })
  })

  it("honors GHOST_SIMULATE_SIGNED_OUT_HARNESSES", async () => {
    writeStub("claude", `printf '%s\\n' '{"loggedIn":true,"subscriptionType":"pro"}'`)
    writeStub("agy", `exit 0`)

    process.env.GHOST_SIMULATE_SIGNED_OUT_HARNESSES = " Claude , agy "
    expect(isHarnessSimulatedSignedOut("claude")).toBe(true)
    expect(isHarnessSimulatedSignedOut("agy")).toBe(true)
    await expect(harnessAuthStatus("claude", { home: tempDir })).resolves.toEqual({
      signedIn: false,
      plan: null,
    })
    await expect(harnessAuthStatus("agy", { home: tempDir })).resolves.toEqual({
      signedIn: false,
      plan: null,
    })

    process.env.GHOST_SIMULATE_SIGNED_OUT_HARNESSES = "claude"
    expect(isHarnessSimulatedSignedOut("claude")).toBe(true)
    expect(isHarnessSimulatedSignedOut("agy")).toBe(false)
    await expect(harnessAuthStatus("claude", { home: tempDir })).resolves.toEqual({
      signedIn: false,
      plan: null,
    })
    await expect(harnessAuthStatus("agy", { home: tempDir })).resolves.toEqual({
      signedIn: true,
      plan: null,
    })
  })
})

describe.skipIf(process.platform === "win32")("GET /api/harnesses/status", () => {
  it("returns only { id, installed, version, signedIn, plan } and never leaks email or token fields", async () => {
    writeStub(
      "claude",
      `if [ "$1" = "--version" ]; then echo "2.1.12 (Claude Code)"; exit 0; fi
      printf '%s\\n' '{"loggedIn":true,"subscriptionType":"max","email":"secret@example.com","token":"sk-ant-secret","accessToken":"tok-123"}'`
    )
    writeStub(
      "agy",
      `if [ "$1" = "--version" ]; then echo "1.5.29"; exit 0; fi
      if [ "$1" = "login" ] && [ "$2" = "--status" ]; then echo "email=secret@google.com token=ya29.secret"; exit 0; fi`
    )

    const res = await statusHarnesses(
      new Request("http://127.0.0.1/api/harnesses/status")
    )
    expect(res.status).toBe(200)
    const raw = await res.text()
    expect(raw).not.toContain("email")
    expect(raw).not.toContain("secret@")
    expect(raw).not.toContain("token")
    expect(raw).not.toContain("accessToken")
    expect(raw).not.toContain("sk-ant")
    expect(raw).not.toContain("ya29.")
    expect(raw).not.toContain("binaryPath")

    const body = JSON.parse(raw) as { harnesses: Record<string, unknown>[] }
    expect(body.harnesses).toEqual([
      { id: "claude", installed: true, version: "2.1.12", signedIn: true, plan: "max" },
      { id: "agy", installed: true, version: "1.5.29", signedIn: true, plan: null },
    ])
    for (const item of body.harnesses) {
      expect(Object.keys(item).sort()).toEqual([
        "id",
        "installed",
        "plan",
        "signedIn",
        "version",
      ])
    }
  })

  it("honors simulateHarnesses only when XIRYN_WALKTHROUGH=1", async () => {
    writeStub(
      "claude",
      `if [ "$1" = "--version" ]; then echo "2.1.12"; exit 0; fi
      printf '%s\\n' '{"loggedIn":true,"subscriptionType":"max"}'`
    )
    writeStub(
      "agy",
      `if [ "$1" = "--version" ]; then echo "1.5.29"; exit 0; fi
      exit 0`
    )

    // Outside walkthrough, query param is ignored
    const ignored = await statusHarnesses(
      new Request("http://127.0.0.1/api/harnesses/status?simulateHarnesses=missing")
    )
    const ignoredBody = (await ignored.json()) as {
      harnesses: Array<{ installed: boolean; signedIn: boolean }>
    }
    expect(ignoredBody.harnesses.every((h) => h.installed && h.signedIn)).toBe(true)

    // Inside walkthrough, missing and signed-out simulations work
    process.env.XIRYN_WALKTHROUGH = "1"
    const missing = await statusHarnesses(
      new Request("http://127.0.0.1/api/harnesses/status?simulateHarnesses=missing")
    )
    const missingBody = (await missing.json()) as {
      harnesses: Array<{ installed: boolean; signedIn: boolean }>
    }
    expect(missingBody.harnesses).toEqual([
      { id: "claude", installed: false, version: null, signedIn: false, plan: null },
      { id: "agy", installed: false, version: null, signedIn: false, plan: null },
    ])

    const signedOut = await statusHarnesses(
      new Request("http://127.0.0.1/api/harnesses/status?simulateHarnesses=signed-out")
    )
    const signedOutBody = (await signedOut.json()) as {
      harnesses: Array<{ id: string; installed: boolean; signedIn: boolean }>
    }
    expect(signedOutBody.harnesses.every((h) => h.installed && !h.signedIn)).toBe(true)
  })
})

describe("POST /api/harnesses/login", () => {
  const post = (body: string) =>
    loginHarness(
      new Request("http://127.0.0.1/api/harnesses/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      })
    )

  it("returns 400 for unknown harness, missing or invalid Claude method, and bad JSON", async () => {
    for (const body of [
      JSON.stringify({ harness: "rm -rf /" }),
      JSON.stringify({ harness: "claude" }),
      JSON.stringify({ harness: "claude", method: "x; ls" }),
      "not json",
    ]) {
      const res = await post(body)
      expect(res.status).toBe(400)
    }
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it("returns 409 when the CLI is not installed", async () => {
    process.env.GHOST_SIMULATE_MISSING_HARNESSES = "claude,agy"
    const res = await post(JSON.stringify({ harness: "claude", method: "claudeai" }))
    expect(res.status).toBe(409)
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it.skipIf(process.platform === "win32")(
    "spawns only the exact allowlisted argv, detached and unref'd, with installEnv()",
    async () => {
      const claudeBin = writeStub("claude", "exit 0")
      const agyBin = writeStub("agy", "exit 0")
      const unref = vi.fn()
      const on = vi.fn()
      spawnMock.mockReturnValue({ unref, on })

      const cases: Array<{
        body: Record<string, unknown>
        expectedBin: string
        expectedArgv: string[]
      }> = [
        {
          body: { harness: "claude", method: "claudeai" },
          expectedBin: claudeBin,
          expectedArgv: ["auth", "login", "--claudeai"],
        },
        {
          body: { harness: "claude", method: "console" },
          expectedBin: claudeBin,
          expectedArgv: ["auth", "login", "--console"],
        },
        {
          body: { harness: "claude", method: "sso" },
          expectedBin: claudeBin,
          expectedArgv: ["auth", "login", "--sso"],
        },
        {
          body: { harness: "agy", method: "ignored; rm -rf /" },
          expectedBin: agyBin,
          expectedArgv: ["login"],
        },
      ]

      for (const testCase of cases) {
        spawnMock.mockClear()
        unref.mockClear()
        const res = await post(JSON.stringify(testCase.body))
        expect(res.status).toBe(200)
        expect(spawnMock).toHaveBeenCalledTimes(1)
        const [bin, argv, opts] = spawnMock.mock.calls[0]
        expect(bin).toBe(testCase.expectedBin)
        expect(argv).toEqual(testCase.expectedArgv)
        expect(opts).toMatchObject({
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        })
        expect(opts.env).toBeDefined()
        expect(typeof opts.env.PATH).toBe("string")
        expect(unref).toHaveBeenCalledTimes(1)
      }
    }
  )
})

describe("coding-agents formatting helpers", () => {
  it("formats plan labels and Ready subtitles", () => {
    expect(formatPlanLabel("max")).toBe("Max")
    expect(formatPlanLabel("Pro")).toBe("Pro")
    expect(formatPlanLabel("")).toBeNull()
    expect(formatPlanLabel(null)).toBeNull()

    expect(
      readySubtitle({
        id: "claude",
        installed: true,
        version: "2.1.12",
        signedIn: true,
        plan: "max",
      })
    ).toBe("2.1.12 · Signed in · Max")
    expect(
      readySubtitle({
        id: "agy",
        installed: true,
        version: "1.5.29",
        signedIn: true,
        plan: "ignored",
      })
    ).toBe("1.5.29 · Signed in")
  })

  it("picks platform-appropriate install commands", () => {
    expect(installCommandForPlatform("claude", "MacIntel")).toBe(
      HARNESS_INSTALL_INFO.claude.commandMacLinux
    )
    expect(installCommandForPlatform("claude", "Win32")).toBe(
      HARNESS_INSTALL_INFO.claude.commandWindows
    )
    expect(installCommandForPlatform("agy", "Win64")).toBe(
      HARNESS_INSTALL_INFO.agy.commandWindows
    )
  })
})

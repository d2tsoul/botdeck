import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { pickStarterModel } from "@/components/workspace/empty-workspace"
import {
  copyStandaloneModules,
  verifyBundledWhisper,
  // @ts-expect-error -- plain ESM build script, no type declarations
} from "../scripts/prepare-mac-bundle.mjs"

const ROOT = path.join(__dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8")

describe("EmptyWorkspace onboarding", () => {
  const source = read("components/workspace/empty-workspace.tsx")

  it("keeps the quiet empty-state slot and heading", () => {
    expect(source).toContain('data-slot="empty-workspace"')
    expect(source).toContain('data-variant="A · Quiet"')
    expect(source).toContain("Create your first bot")
    expect(source).toContain("bg-[#1A1A1D]")
  })

  it("offers one-click Start chatting and a New bot dialog", () => {
    expect(source).toContain("Start chatting")
    expect(source).toContain("New bot")
    expect(source).toContain("openAgentDialog()")
    expect(source).toMatch(
      /createAgent\(\{\s*name: "Ghost",\s*role: "Personal assistant"/
    )
    expect(source).toContain("router.push(`/a/${agent.id}/${threadId}`)")
    expect(source).toContain("<Spinner")
  })

  it("shows monochrome readiness for Claude Code, Antigravity and Whisper", () => {
    expect(source).toContain('label="Claude Code"')
    expect(source).toContain('label="Antigravity"')
    expect(source).toContain('label="Local Voice (Whisper)" value="Built-in"')
    expect(source).toContain('"Install in chat"')
    expect(source).toContain('ready ? "bg-white" : "bg-white/25"')
    expect(source).not.toMatch(
      /(?:bg|text|ring|border|shadow)-(?:blue|cyan|sky|indigo|emerald|green|lime)-/
    )
  })
})

describe("pickStarterModel", () => {
  it("prefers Claude when installed", () => {
    expect(pickStarterModel({ claude: true, agy: true })).toBe(
      "harness:claude/claude-opus-5-5"
    )
    expect(pickStarterModel({ claude: true, agy: false })).toBe(
      "harness:claude/claude-opus-5-5"
    )
  })

  it("uses Antigravity when it is the only installed CLI", () => {
    expect(pickStarterModel({ claude: false, agy: true })).toBe(
      "harness:agy/gemini-4-neon-medium"
    )
  })

  it("falls back to Claude when nothing is installed so the chat offers to install it", () => {
    expect(pickStarterModel({ claude: false, agy: false })).toBe(
      "harness:claude/claude-opus-5-5"
    )
  })
})

describe("scripts/install-mac.sh", () => {
  const file = path.join(ROOT, "scripts/install-mac.sh")
  const script = fs.readFileSync(file, "utf8")

  it("passes bash -n and is executable", () => {
    const result = spawnSync("bash", ["-n", file], { encoding: "utf8" })
    expect(result.stderr).toBe("")
    expect(result.status).toBe(0)
    expect(fs.statSync(file).mode & 0o111).not.toBe(0)
  })

  it("is a strict bash script that only runs on macOS", () => {
    expect(script.startsWith("#!/usr/bin/env bash\n")).toBe(true)
    expect(script).toContain("set -euo pipefail")
    expect(script).toMatch(/uname -s.*!= "Darwin"/)
  })

  it("downloads the latest DMG from d2tsoul/botdeck releases", () => {
    expect(script).toContain('REPO="d2tsoul/botdeck"')
    expect(script).toContain("https://api.github.com/repos/${REPO}/releases/latest")
    expect(script).toContain("-arm64\\.dmg$")
  })

  it("mounts, copies to Applications, clears quarantine, cleans up and opens Ghost", () => {
    expect(script).toContain("hdiutil attach")
    expect(script).toContain("-nobrowse -readonly")
    expect(script).toContain('ditto "$SOURCE_APP" "$TARGET_APP"')
    expect(script).toContain('APPS_DIR="$HOME/Applications"')
    expect(script).toContain('xattr -cr "$TARGET_APP"')
    expect(script).toContain("trap cleanup EXIT")
    expect(script).toMatch(/cleanup\(\) \{[\s\S]*hdiutil detach/)
    expect(script).toContain('open -a "$TARGET_APP"')
  })
})

describe("verifyBundledWhisper", () => {
  const bundle = read("scripts/prepare-mac-bundle.mjs")

  it("runs right after the shiki self-test", () => {
    expect(typeof verifyBundledWhisper).toBe("function")
    expect(bundle).toMatch(
      /verifyBundledSqlite\(\)\n\s+verifyBundledShiki\(\)\n\s+verifyBundledWhisper\(\)/
    )
  })

  it("rejects a standalone dir without @huggingface/transformers", () => {
    const standalone = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-standalone-"))
    try {
      expect(() => verifyBundledWhisper(process.execPath, standalone)).toThrow(
        "@huggingface/transformers/package.json missing"
      )
    } finally {
      fs.rmSync(standalone, { recursive: true, force: true })
    }
  })

  it("imports the real copied @huggingface/transformers with node", () => {
    const standalone = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-standalone-"))
    try {
      copyStandaloneModules(ROOT, standalone)
      expect(() => verifyBundledWhisper(process.execPath, standalone)).not.toThrow()
    } finally {
      fs.rmSync(standalone, { recursive: true, force: true })
    }
  }, 60_000)
})

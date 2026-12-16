#!/usr/bin/env node
// Local stand-in for the `claude` CLI used by `scripts/walkthrough.mjs`:
// - answers `auth status --json` (checking `<stateDir>/signed-out`)
// - answers `--version` and `--help`
// - runs a slow main turn (waiting on `<stateDir>/release-main`) so a steer
//   sent mid-turn triggers a forked `--resume ... --fork-session` side reply.

import fs from "node:fs"
import path from "node:path"
import readline from "node:readline"
import { fileURLToPath, pathToFileURL } from "node:url"

export const STUB_CLAUDE_SESSION_ID = "0b1c2d3e-4f50-4617-8899-aabbccddeeff"
export const STUB_CLAUDE_START_TEXT = "Starting the long background build now..."
export const STUB_CLAUDE_SIDE_REPLY_TEXT =
  "Quick update: the build is still running, and I answered your question right away."
export const STUB_CLAUDE_FINAL_TEXT = "Main build finished cleanly."

const SCRIPT_PATH = fileURLToPath(import.meta.url)

// Writes an executable `claude` wrapper into `binDir` that delegates to this
// module with `--state-dir <binDir>`, so auth-status flag files work even when
// `harnessAuthStatus()` strips custom env vars via `installEnv()`.
export function installStubClaudeBin(binDir) {
  const wrapper = path.join(
    binDir,
    process.platform === "win32" ? "claude.cmd" : "claude"
  )
  if (process.platform === "win32") {
    fs.writeFileSync(
      wrapper,
      `@echo off\r\n"${process.execPath}" "${SCRIPT_PATH}" --state-dir "${binDir}" %*\r\n`
    )
  } else {
    const escapedNode = process.execPath.replace(/'/g, "'\\''")
    const escapedScript = SCRIPT_PATH.replace(/'/g, "'\\''")
    const escapedDir = binDir.replace(/'/g, "'\\''")
    fs.writeFileSync(
      wrapper,
      `#!/bin/sh\nexec '${escapedNode}' '${escapedScript}' --state-dir '${escapedDir}' "$@"\n`,
      { mode: 0o755 }
    )
  }
  return {
    binDir,
    wrapper,
    signedOutFlag: path.join(binDir, "signed-out"),
    releaseMainFlag: path.join(binDir, "release-main"),
  }
}

function out(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`)
}

function runCli(rawArgs) {
  let stateDir = null
  const args = []
  for (let i = 0; i < rawArgs.length; i++) {
    if (rawArgs[i] === "--state-dir" && rawArgs[i + 1]) {
      stateDir = rawArgs[++i]
      continue
    }
    args.push(rawArgs[i])
  }

  if (args.includes("--version")) {
    process.stdout.write("2.1.0 (walkthrough-stub)\n")
    process.exit(0)
  }

  if (args.includes("--help")) {
    process.stdout.write(
      [
        "Options:",
        '  --permission-mode <mode>  Permission mode (choices: "acceptEdits", "auto", "default", "plan")',
        "  --resume [value]          Resume a conversation",
        "  --fork-session            Create a new session ID when resuming",
        "",
      ].join("\n")
    )
    process.exit(0)
  }

  if (args[0] === "auth" && args[1] === "status") {
    const signedOut = Boolean(
      stateDir && fs.existsSync(path.join(stateDir, "signed-out"))
    )
    process.stdout.write(
      `${JSON.stringify(
        signedOut ? { loggedIn: false } : { loggedIn: true, subscriptionType: "max" }
      )}\n`
    )
    process.exit(0)
  }

  const isFork = args.includes("--fork-session")
  const rl = readline.createInterface({ input: process.stdin })

  if (isFork) {
    let answered = false
    rl.on("line", () => {
      if (answered) return
      answered = true
      const forkSession = "1b1c2d3e-4f50-4617-8899-aabbccddeeff"
      out({ type: "system", subtype: "init", session_id: forkSession })
      out({
        type: "assistant",
        message: { content: [{ type: "text", text: STUB_CLAUDE_SIDE_REPLY_TEXT }] },
      })
      out({
        type: "result",
        subtype: "success",
        result: STUB_CLAUDE_SIDE_REPLY_TEXT,
        session_id: forkSession,
      })
    })
    rl.on("close", () => process.exit(0))
    return
  }

  // Main turn: emits initial text, waits in a simulated long tool call while
  // buffering any stdin steers, then echoes them and finishes.
  let started = false
  let finished = false
  let stdinClosed = false
  const buffered = []

  const waitUntilReleased = () =>
    new Promise((resolve) => {
      const deadline = Date.now() + 30_000
      const check = () => {
        if (
          Date.now() >= deadline ||
          (stateDir && fs.existsSync(path.join(stateDir, "release-main")))
        ) {
          resolve()
          return
        }
        setTimeout(check, 50)
      }
      check()
    })

  rl.on("line", (line) => {
    if (!started) {
      started = true
      out({ type: "system", subtype: "init", session_id: STUB_CLAUDE_SESSION_ID })
      try {
        out(JSON.parse(line))
      } catch {}
      out({
        type: "assistant",
        message: { content: [{ type: "text", text: STUB_CLAUDE_START_TEXT }] },
      })
      void waitUntilReleased().then(() => {
        for (const pending of buffered.splice(0)) {
          try {
            out(JSON.parse(pending))
          } catch {}
        }
        out({
          type: "assistant",
          message: { content: [{ type: "text", text: STUB_CLAUDE_FINAL_TEXT }] },
        })
        out({
          type: "result",
          subtype: "success",
          result: STUB_CLAUDE_FINAL_TEXT,
          session_id: STUB_CLAUDE_SESSION_ID,
        })
        finished = true
        if (stdinClosed) process.exit(0)
      })
      return
    }
    if (!finished) {
      buffered.push(line)
      return
    }
    try {
      out(JSON.parse(line))
    } catch {}
  })

  rl.on("close", () => {
    stdinClosed = true
    if (finished) process.exit(0)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2))
}

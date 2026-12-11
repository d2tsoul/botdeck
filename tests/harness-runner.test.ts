import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import {
  buildHarnessArgs,
  DEFAULT_HARNESS_MODELS,
  harnessSpecString,
  parseHarnessSpec,
  parseHarnessStreamLine,
  runHarnessTurn,
} from "@/lib/harnesses/runner"

const SESSION = "0b1c2d3e-4f50-4617-8899-aabbccddeeff"

describe("parseHarnessSpec", () => {
  it("recognizes bare harness specs", () => {
    expect(parseHarnessSpec("harness:claude")).toEqual({ harness: "claude" })
    expect(parseHarnessSpec("harness:agy")).toEqual({ harness: "agy" })
  })

  it("reads a model after the slash", () => {
    expect(parseHarnessSpec("harness:claude/opus")).toEqual({
      harness: "claude",
      model: "opus",
    })
    expect(parseHarnessSpec("harness:agy/gemini-3-pro")).toEqual({
      harness: "agy",
      model: "gemini-3-pro",
    })
  })

  it("is case- and whitespace-tolerant and ignores an empty model", () => {
    expect(parseHarnessSpec("  HARNESS:Claude  ")).toEqual({ harness: "claude" })
    expect(parseHarnessSpec("harness:claude/")).toEqual({ harness: "claude" })
  })

  it("returns null for everything else", () => {
    for (const spec of [
      null,
      undefined,
      "",
      "openai/gpt-6-luna",
      "harness:",
      "harness:codex",
      "claude",
    ]) {
      expect(parseHarnessSpec(spec)).toBeNull()
    }
  })

  it("round-trips through harnessSpecString", () => {
    expect(harnessSpecString({ harness: "agy", model: "x" })).toBe("harness:agy/x")
    expect(harnessSpecString({ harness: "claude" })).toBe("harness:claude")
  })
})

describe("buildHarnessArgs", () => {
  it("builds a fresh claude turn on claude-opus-5-5 at medium effort", () => {
    expect(DEFAULT_HARNESS_MODELS.claude).toBe("claude-opus-5-5")
    expect(
      buildHarnessArgs({ harness: "claude", prompt: "hi", systemPrompt: "Be brief." })
    ).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--model",
      "claude-opus-5-5",
      "--effort",
      "medium",
      "--append-system-prompt",
      "Be brief.",
      "--",
      "hi",
    ])
  })

  it("resumes a claude session on a chosen model", () => {
    expect(
      buildHarnessArgs({
        harness: "claude",
        prompt: "next",
        externalSessionId: SESSION,
        model: "opus",
      })
    ).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--resume",
      SESSION,
      "--model",
      "opus",
      "--effort",
      "medium",
      "--",
      "next",
    ])
  })

  it("builds a fresh agy turn with the prompt as the value of -p", () => {
    expect(DEFAULT_HARNESS_MODELS.agy).toBe("gemini-4-neon-medium")
    expect(buildHarnessArgs({ harness: "agy", prompt: "hi" })).toEqual([
      "--output-format",
      "stream-json",
      "--mode",
      "auto",
      "--dangerously-skip-permissions",
      "--model",
      "gemini-4-neon-medium",
      "-p",
      "hi",
    ])
  })

  it("resumes an agy session on a chosen model and leads with the system prompt", () => {
    expect(
      buildHarnessArgs({
        harness: "agy",
        prompt: "next",
        systemPrompt: "Memory here.",
        externalSessionId: SESSION,
        model: "gemini-3-pro",
      })
    ).toEqual([
      "--output-format",
      "stream-json",
      "--mode",
      "auto",
      "--dangerously-skip-permissions",
      "--resume",
      SESSION,
      "--model",
      "gemini-3-pro",
      "-p",
      "<system>\nMemory here.\n</system>\n\nnext",
    ])
  })

  it("keeps a prompt that looks like a flag out of flag position", () => {
    const claude = buildHarnessArgs({ harness: "claude", prompt: "--dangerously-skip" })
    expect(claude.slice(-2)).toEqual(["--", "--dangerously-skip"])
    const agy = buildHarnessArgs({ harness: "agy", prompt: "--output-format" })
    expect(agy.slice(-2)).toEqual(["-p", "--output-format"])
  })
})

describe("parseHarnessStreamLine", () => {
  it("parses claude's init, assistant and result lines", () => {
    const init = JSON.stringify({
      type: "system",
      subtype: "init",
      session_id: SESSION,
      tools: ["Bash"],
      model: "claude-opus-5-5",
    })
    expect(parseHarnessStreamLine("claude", init)).toEqual([
      { type: "session", sessionId: SESSION },
    ])

    const assistant = JSON.stringify({
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "Hello" },
          { type: "tool_use", id: "t1", name: "Bash", input: {} },
          { type: "text", text: " there" },
        ],
      },
      session_id: SESSION,
    })
    expect(parseHarnessStreamLine("claude", assistant)).toEqual([
      { type: "text", delta: "Hello there" },
    ])

    const result = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "Hello there",
      session_id: SESSION,
    })
    expect(parseHarnessStreamLine("claude", result)).toEqual([
      { type: "result", text: "Hello there", sessionId: SESSION },
    ])
  })

  it("reports claude errors", () => {
    const line = JSON.stringify({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      session_id: SESSION,
    })
    expect(parseHarnessStreamLine("claude", line)).toEqual([
      { type: "error", message: "claude ended with error_during_execution" },
    ])
  })

  it("ignores claude tool-only and user lines", () => {
    const toolOnly = JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "t", name: "Read", input: {} }] },
    })
    const user = JSON.stringify({ type: "user", message: { content: [] } })
    expect(parseHarnessStreamLine("claude", toolOnly)).toEqual([])
    expect(parseHarnessStreamLine("claude", user)).toEqual([])
  })

  // Real agy 1.5.29 NDJSON
  const CONV = "547cc79c-ce3e-4a6d-9298-20591712e223"
  const agy = (event: object) => parseHarnessStreamLine("agy", JSON.stringify(event))

  it("parses agy 1.5.29 init, step_update and result lines", () => {
    expect(
      agy({ event: "init", conversation_id: CONV, init: { cwd: "/tmp", tools: ["x"] } })
    ).toEqual([{ type: "session", sessionId: CONV }])
    expect(
      agy({
        event: "step_update",
        step_update: {
          conversation_id: CONV,
          step_index: 0,
          state: "DONE",
          step_type: "user_input",
        },
      })
    ).toEqual([])
    expect(
      agy({
        event: "step_update",
        step_update: {
          conversation_id: CONV,
          step_index: 1,
          state: "ACTIVE",
          step_type: "agent_response",
          text_delta: "hi",
        },
      })
    ).toEqual([{ type: "text", delta: "hi" }])
    expect(
      agy({
        event: "result",
        result: {
          conversation_id: CONV,
          status: "SUCCESS",
          response: "hi\n",
          num_turns: 1,
        },
      })
    ).toEqual([{ type: "result", text: "hi\n", sessionId: CONV }])
  })

  it("reports agy errors", () => {
    expect(
      agy({
        event: "result",
        result: { conversation_id: CONV, status: "ERROR", error: { message: "quota" } },
      })
    ).toEqual([{ type: "error", message: "quota" }])
    expect(agy({ event: "result", result: { status: "CANCELLED" } })).toEqual([
      { type: "error", message: "agy ended with cancelled" },
    ])
    expect(agy({ event: "error", error: { message: "boom" } })).toEqual([
      { type: "error", message: "boom" },
    ])
  })

  it("captures generate_image (Nano Banana) output paths, once each", () => {
    const image = "/Users/me/.gemini/antigravity/brain/abc/cat_1.png"
    expect(
      agy({
        event: "step_update",
        step_update: {
          conversation_id: CONV,
          state: "DONE",
          step_type: "tool_call",
          tool_call: { name: "generate_image", args: { prompt: "a cat" } },
          tool_output: `Generated image saved to ${image}`,
          artifacts: [{ path: image }],
        },
      })
    ).toEqual([{ type: "image", path: image }])
  })

  it("ignores image paths from other tools and from the reply text", () => {
    expect(
      agy({
        event: "step_update",
        step_update: {
          step_type: "tool_call",
          tool_call: { name: "view_file", args: { path: "/tmp/photo.png" } },
        },
      })
    ).toEqual([])
    expect(
      agy({
        event: "step_update",
        step_update: { step_type: "agent_response", text_delta: "see /tmp/a.png" },
      })
    ).toEqual([{ type: "text", delta: "see /tmp/a.png" }])
  })

  it("skips blank, non-JSON and malformed lines", () => {
    for (const line of ["", "   ", "Loading…", "{not json", "[1,2]"]) {
      expect(parseHarnessStreamLine("claude", line)).toEqual([])
    }
  })
})

describe.skipIf(process.platform === "win32")("runHarnessTurn", () => {
  let dir: string | undefined

  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })

  // A stand-in `claude` that prints a canned NDJSON stream
  function fakeBinary(lines: string[], exitCode = 0) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-runner-"))
    const file = path.join(dir, "claude")
    const body = lines.map((line) => `printf '%s\\n' '${line}'`).join("\n")
    fs.writeFileSync(file, `#!/bin/sh\n${body}\nexit ${exitCode}\n`, { mode: 0o755 })
    return file
  }

  it("streams text and the session id, then resolves", async () => {
    const binaryPath = fakeBinary([
      JSON.stringify({ type: "system", subtype: "init", session_id: SESSION }),
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text", text: "One" }] },
      }),
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text", text: "Two" }] },
      }),
      JSON.stringify({
        type: "result",
        subtype: "success",
        result: "Two",
        session_id: SESSION,
      }),
    ])
    const deltas: string[] = []
    const sessions: string[] = []
    const result = await runHarnessTurn({
      harness: "claude",
      prompt: "hi",
      binaryPath,
      onText: (delta) => deltas.push(delta),
      onSessionId: (id) => sessions.push(id),
    })
    expect(deltas).toEqual(["One", "\n\nTwo"])
    expect(sessions).toEqual([SESSION])
    expect(result).toEqual({
      text: "One\n\nTwo",
      sessionId: SESSION,
      exitCode: 0,
      error: null,
      images: [],
    })
  })

  it("reports a failing exit", async () => {
    const binaryPath = fakeBinary([], 2)
    const result = await runHarnessTurn({ harness: "claude", prompt: "hi", binaryPath })
    expect(result.exitCode).toBe(2)
    expect(result.error).toBe("claude exited with code 2")
  })

  it("does not start when already aborted", async () => {
    const controller = new AbortController()
    controller.abort()
    const result = await runHarnessTurn({
      harness: "claude",
      prompt: "hi",
      binaryPath: "/nonexistent/claude",
      signal: controller.signal,
    })
    expect(result.exitCode).toBe(130)
  })
})

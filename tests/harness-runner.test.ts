import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import {
  buildHarnessArgs,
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
  it("builds a fresh claude turn", () => {
    expect(
      buildHarnessArgs({ harness: "claude", prompt: "hi", systemPrompt: "Be brief." })
    ).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--append-system-prompt",
      "Be brief.",
      "--",
      "hi",
    ])
  })

  it("resumes a claude session on a model", () => {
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
      "--",
      "next",
    ])
  })

  it("builds a fresh agy turn without claude-only flags", () => {
    expect(
      buildHarnessArgs({ harness: "agy", prompt: "hi", systemPrompt: "ignored" })
    ).toEqual(["-p", "--output-format", "stream-json", "--", "hi"])
  })

  it("resumes an agy session on a model", () => {
    expect(
      buildHarnessArgs({
        harness: "agy",
        prompt: "next",
        externalSessionId: SESSION,
        model: "gemini-3-pro",
      })
    ).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--resume",
      SESSION,
      "--model",
      "gemini-3-pro",
      "--",
      "next",
    ])
  })

  it("keeps a prompt that looks like a flag after --", () => {
    const args = buildHarnessArgs({ harness: "claude", prompt: "--dangerously-skip" })
    expect(args.slice(-2)).toEqual(["--", "--dangerously-skip"])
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

  it("parses agy's init, message deltas and result lines", () => {
    expect(
      parseHarnessStreamLine(
        "agy",
        JSON.stringify({ type: "init", session_id: SESSION, model: "gemini-3-pro" })
      )
    ).toEqual([{ type: "session", sessionId: SESSION }])
    expect(
      parseHarnessStreamLine(
        "agy",
        JSON.stringify({ type: "message", role: "assistant", content: "Hi", delta: true })
      )
    ).toEqual([{ type: "text", delta: "Hi" }])
    expect(
      parseHarnessStreamLine(
        "agy",
        JSON.stringify({ type: "message", role: "user", content: "prompt" })
      )
    ).toEqual([])
    expect(
      parseHarnessStreamLine(
        "agy",
        JSON.stringify({ type: "result", status: "success", stats: { total_tokens: 4 } })
      )
    ).toEqual([{ type: "result", text: "", sessionId: null }])
  })

  it("reports agy errors", () => {
    expect(
      parseHarnessStreamLine(
        "agy",
        JSON.stringify({ type: "result", status: "error", error: { message: "quota" } })
      )
    ).toEqual([{ type: "error", message: "quota" }])
    expect(
      parseHarnessStreamLine(
        "agy",
        JSON.stringify({ type: "error", severity: "error", message: "boom" })
      )
    ).toEqual([{ type: "error", message: "boom" }])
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

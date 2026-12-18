import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import type { XirynMessage } from "@/lib/agent/tools"
import { DeltaBuffer } from "@/lib/harnesses/delta-buffer"
import {
  clearHarnessAuthCache,
  harnessAuthStatus,
  isHarnessAuthError,
} from "@/lib/harnesses/detect"
import {
  agyStreamInputLine,
  buildHarnessArgs,
  clearHarnessBinaryCache,
  parseHarnessStreamLine,
  runHarnessTurn,
} from "@/lib/harnesses/runner"
import { advanceRevealLength } from "@/lib/streaming-reveal"
import { mergeStableMessages } from "@/components/thread/thread-view"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
  fakeAgy: null as string | null,
}))

vi.mock("@/db", () => ({
  get db() {
    current.conn ??= openTestDb()
    return current.conn.db
  },
  get sqlite() {
    current.conn ??= openTestDb()
    return current.conn.sqlite
  },
  DATA_DIR: os.tmpdir(),
  DB_PATH: ":memory:",
}))

vi.mock("@/lib/harnesses/runner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/harnesses/runner")>()
  return {
    ...actual,
    findHarnessBinary: (harness: "claude" | "agy") =>
      harness === "agy" && current.fakeAgy
        ? current.fakeAgy
        : actual.findHarnessBinary(harness),
    runHarnessTurn: (input: Parameters<typeof actual.runHarnessTurn>[0]) =>
      actual.runHarnessTurn(
        input.harness === "agy" && current.fakeAgy && !input.binaryPath
          ? { ...input, binaryPath: current.fakeAgy }
          : input
      ),
  }
})

const { getWarmHarnessCount, loadMessages, startTurn, stopRunAndWait } =
  await import("@/lib/agent/runtime")

const userMessage = (id: string, text: string): XirynMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
})

describe.skipIf(process.platform === "win32")("harnessAuthStatus caching", () => {
  let dir: string | undefined

  beforeEach(() => {
    clearHarnessBinaryCache()
    clearHarnessAuthCache()
  })

  afterEach(() => {
    clearHarnessBinaryCache()
    clearHarnessAuthCache()
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })

  it("caches positive auth status, skips caching signed-out, and honors fresh: true", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "auth-cache-"))
    const countFile = path.join(dir, "count.txt")
    const binary = path.join(dir, "claude")
    fs.writeFileSync(
      binary,
      `#!/bin/sh
echo 1 >> ${JSON.stringify(countFile)}
printf '%s\\n' '{"loggedIn":true,"subscriptionType":"max"}'
`,
      { mode: 0o755 }
    )

    const first = await harnessAuthStatus("claude", { home: dir, binaryPath: binary })
    const second = await harnessAuthStatus("claude", { home: dir, binaryPath: binary })
    expect(first).toEqual({ signedIn: true, plan: "max" })
    expect(second).toEqual({ signedIn: true, plan: "max" })
    expect(fs.readFileSync(countFile, "utf8").trim().split("\n")).toHaveLength(1)

    // `fresh: true` bypasses cache and re-probes
    await harnessAuthStatus("claude", { home: dir, binaryPath: binary, fresh: true })
    expect(fs.readFileSync(countFile, "utf8").trim().split("\n")).toHaveLength(2)

    // Clearing cache forces a fresh probe
    clearHarnessAuthCache("claude")
    await harnessAuthStatus("claude", { home: dir, binaryPath: binary })
    expect(fs.readFileSync(countFile, "utf8").trim().split("\n")).toHaveLength(3)
  })

  it("detects auth failure error messages", () => {
    expect(isHarnessAuthError("You are not logged in. Run claude auth login.")).toBe(true)
    expect(isHarnessAuthError("Authentication expired")).toBe(true)
    expect(isHarnessAuthError("Command exited with code 1")).toBe(false)
    expect(isHarnessAuthError(null)).toBe(false)
  })
})

describe.skipIf(process.platform === "win32")(
  "Claude live partial token streaming and dedup",
  () => {
    let dir: string | undefined

    afterEach(() => {
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
      dir = undefined
    })

    it("parses stream_event text deltas, tool starts, and step ends", () => {
      expect(
        parseHarnessStreamLine(
          "claude",
          JSON.stringify({
            type: "stream_event",
            event: {
              type: "content_block_delta",
              index: 0,
              delta: { type: "text_delta", text: "Hel" },
            },
          })
        )
      ).toEqual([{ type: "text-delta", delta: "Hel" }])

      expect(
        parseHarnessStreamLine(
          "claude",
          JSON.stringify({
            type: "stream_event",
            event: {
              type: "content_block_start",
              index: 1,
              content_block: { type: "tool_use", id: "t1", name: "Bash" },
            },
          })
        )
      ).toEqual([{ type: "tool-start", name: "Bash" }])

      expect(
        parseHarnessStreamLine(
          "claude",
          JSON.stringify({
            type: "stream_event",
            event: { type: "content_block_stop", index: 0 },
          })
        )
      ).toEqual([{ type: "step-end" }])
    })

    it("streams partial tokens live without duplicating the final assistant summary line", async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-partial-"))
      const fakeClaude = path.join(dir, "claude")
      fs.writeFileSync(
        fakeClaude,
        `#!${process.execPath}
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
rl.once("line", () => {
  out({ type: "system", subtype: "init", session_id: "11111111-1111-4111-8111-111111111111" })
  out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello" } } })
  out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: " world" } } })
  out({ type: "assistant", message: { content: [{ type: "text", text: "Hello world" }] } })
  out({ type: "stream_event", event: { type: "content_block_stop", index: 0 } })
  out({ type: "stream_event", event: { type: "content_block_start", index: 1, content_block: { type: "tool_use", name: "Read" } } })
  out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read" }] } })
  out({ type: "stream_event", event: { type: "content_block_delta", index: 2, delta: { type: "text_delta", text: "Done." } } })
  out({ type: "assistant", message: { content: [{ type: "text", text: "Done." }] } })
  out({ type: "result", subtype: "success", result: "Done." })
})
rl.on("close", () => process.exit(0))
`,
        { mode: 0o755 }
      )

      const deltas: string[] = []
      const tools: string[] = []
      const result = await runHarnessTurn({
        harness: "claude",
        binaryPath: fakeClaude,
        prompt: "hi",
        inputIdleMs: 20,
        onText: (d) => deltas.push(d),
        onTool: (name) => tools.push(name),
      })

      expect(result.error).toBeNull()
      expect(deltas).toEqual(["Hello", " world", "\n\nDone."])
      expect(result.text).toBe("Hello world\n\nDone.")
      expect(tools).toEqual(["Read"])
    })
  }
)

describe.skipIf(process.platform === "win32")(
  "warm persistent Antigravity (agy) multi-turn reuse",
  () => {
    let dir: string
    let threadId: string
    const idleBefore = process.env.XIRYN_WARM_HARNESS_IDLE_MS

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "warm-agy-"))
      process.env.XIRYN_WARM_HARNESS_IDLE_MS = "10000"
      clearHarnessBinaryCache()
      clearHarnessAuthCache()
      current.conn = openTestDb()
      const agent = current.conn.db
        .insert(schema.agents)
        .values({
          name: "Agy Bot",
          role: "Assistant",
          model: "harness:agy",
        })
        .returning()
        .get()
      threadId = current.conn.db
        .insert(schema.threads)
        .values({ agentId: agent.id })
        .returning()
        .get().id
    })

    afterEach(async () => {
      await stopRunAndWait(threadId, 2_000)
      current.fakeAgy = null
      clearHarnessBinaryCache()
      clearHarnessAuthCache()
      current.conn?.sqlite.close()
      current.conn = null
      fs.rmSync(dir, { recursive: true, force: true })
      if (idleBefore === undefined) delete process.env.XIRYN_WARM_HARNESS_IDLE_MS
      else process.env.XIRYN_WARM_HARNESS_IDLE_MS = idleBefore
    })

    it("builds persistent stream-json args and input lines for agy", () => {
      const args = buildHarnessArgs({
        harness: "agy",
        prompt: "ignored-in-stream-mode",
        streamInput: true,
        model: "gemini-4-neon-high",
      })
      expect(args).toEqual([
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--mode",
        "auto",
        "--dangerously-skip-permissions",
        "--model",
        "gemini-4-neon-high",
      ])
      expect(
        JSON.parse(
          agyStreamInputLine(
            "hello",
            [{ path: "/tmp/a.png", mediaType: "image/png" }],
            "Be brief."
          )
        )
      ).toEqual({
        event: "user",
        message: {
          content: "<system>\nBe brief.\n</system>\n\nhello\nAttached image: /tmp/a.png",
        },
      })
    })

    it("reuses one warm agy process across turns and omits redundant <system> on turn 2", async () => {
      const logFile = path.join(dir, "agy-turns.log")
      const fakeAgy = path.join(dir, "agy")
      // Includes `--input-format` so agySupportsStreamInput detects persistent mode
      fs.writeFileSync(
        fakeAgy,
        `#!${process.execPath}
// Supports --input-format stream-json
const fs = require("node:fs")
if (process.argv.includes("login") && process.argv.includes("--status")) {
  process.exit(0)
}
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
const convId = "agy-warm-session-1"
out({ event: "init", conversation_id: convId })
let turn = 0
rl.on("line", (line) => {
  turn += 1
  const msg = JSON.parse(line)
  const content = msg.message?.content ?? ""
  fs.appendFileSync(
    ${JSON.stringify(logFile)},
    JSON.stringify({ pid: process.pid, turn, hasSystem: content.includes("<system>"), content }) + "\\n"
  )
  const reply = "Agy reply #" + turn
  out({ event: "step_update", step_update: { step_type: "agent_response", text_delta: reply } })
  out({ event: "result", result: { conversation_id: convId, status: "SUCCESS", response: reply } })
})
rl.on("close", () => process.exit(0))
`,
        { mode: 0o755 }
      )
      current.fakeAgy = fakeAgy

      const run1 = await startTurn({ threadId, message: userMessage("u1", "first") })
      await run1.ended
      expect(getWarmHarnessCount()).toBeGreaterThanOrEqual(1)

      const run2 = await startTurn({ threadId, message: userMessage("u2", "second") })
      await run2.ended

      const saved = loadMessages(threadId)
      expect(saved.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"])
      expect(saved[1].parts).toEqual([{ type: "text", text: "Agy reply #1" }])
      expect(saved[3].parts).toEqual([{ type: "text", text: "Agy reply #2" }])

      const log = fs
        .readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
      expect(log).toHaveLength(2)
      expect(log[0].turn).toBe(1)
      expect(log[0].hasSystem).toBe(true)
      // Same warm PID, no redundant <system> block on turn 2!
      expect(log[1].pid).toBe(log[0].pid)
      expect(log[1].turn).toBe(2)
      expect(log[1].hasSystem).toBe(false)
      expect(log[1].content).toBe("second")
    })
  }
)

describe("DeltaBuffer", () => {
  it("flushes first delta immediately and coalesces subsequent rapid deltas", async () => {
    const flushed: { id: string; delta: string }[] = []
    const buf = new DeltaBuffer((item) => flushed.push(item), {
      flushIntervalMs: 30,
      maxBytes: 1024,
    })

    buf.push("t1", "A")
    expect(flushed).toEqual([{ id: "t1", delta: "A" }])

    buf.push("t1", "B")
    buf.push("t1", "C")
    buf.push("t1", "D")
    // Still buffered until interval elapses
    expect(flushed).toHaveLength(1)

    await new Promise((resolve) => setTimeout(resolve, 45))
    expect(flushed).toEqual([
      { id: "t1", delta: "A" },
      { id: "t1", delta: "BCD" },
    ])

    // Flushing synchronously before a new text part preserves strict ordering
    buf.push("t1", "E")
    buf.push("t2", "F")
    buf.dispose()
    expect(flushed).toEqual([
      { id: "t1", delta: "A" },
      { id: "t1", delta: "BCD" },
      { id: "t1", delta: "E" },
      { id: "t2", delta: "F" },
    ])
  })
})

describe("advanceRevealLength", () => {
  it("smoothly catches up without overshooting", () => {
    const target = "Hello world from Ghost streaming reveal!"
    let len = 0
    let steps = 0
    while (len < target.length && steps < 50) {
      const next = advanceRevealLength(len, target, 16.67)
      expect(next).toBeGreaterThan(len)
      expect(next).toBeLessThanOrEqual(target.length)
      len = next
      steps++
    }
    expect(len).toBe(target.length)
    expect(steps).toBeGreaterThan(1)
  })
})

describe("mergeStableMessages", () => {
  it("preserves object identity for unchanged historical messages", () => {
    const m1: XirynMessage = {
      id: "m1",
      role: "user",
      parts: [{ type: "text", text: "hi" }],
    }
    const m2: XirynMessage = {
      id: "m2",
      role: "assistant",
      parts: [{ type: "text", text: "hello" }],
    }
    const savedM1: XirynMessage = {
      id: "m1",
      role: "user",
      parts: [{ type: "text", text: "hi" }],
    }
    const savedM2: XirynMessage = {
      id: "m2",
      role: "assistant",
      parts: [{ type: "text", text: "hello updated" }],
    }
    const merged = mergeStableMessages([m1, m2], [savedM1, savedM2])
    expect(merged[0]).toBe(m1)
    expect(merged[1]).toBe(savedM2)

    // When nothing changed at all, returns the exact same array reference
    const identical = mergeStableMessages([m1, m2], [savedM1, { ...m2 }])
    expect(identical).toEqual([m1, m2])
    expect(identical[0]).toBe(m1)
    expect(identical[1]).toBe(m2)
  })
})

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import { CLAUDE_PERMISSION_MODES, type ClaudePermissionMode } from "@/db/schema"
import { POST as installHarness } from "@/app/api/harnesses/install/route"
import { detectInstalledHarnesses, installHarnessCli } from "@/lib/harnesses/detect"
import {
  COMPOSER_HARNESS_MODELS,
  EFFORT_LEVELS,
  EFFORT_OPTIONS,
  HARNESS_INSTALL_INFO,
  isEffortLevel,
  labelForModelSpec,
  resolveAgyModelForEffort,
  type EffortLevel,
} from "@/lib/harnesses/models"
import {
  buildHarnessArgs,
  claudeSupportsPermissionMode,
  parsePermissionModes,
  clearHarnessBinaryCache,
  cleanHarnessImageReply,
  findHarnessBinary,
  DEFAULT_HARNESS_MODELS,
  harnessSpecString,
  parseHarnessSpec,
  localImageRefs,
  parseHarnessStreamLine,
  runHarnessTurn,
  sanitizeLocalImageMarkdown,
  stripFileUrl,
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
      "--input-format",
      "stream-json",
      "--replay-user-messages",
      "--model",
      "claude-opus-5-5",
      "--effort",
      "medium",
      "--append-system-prompt",
      "Be brief.",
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
      "--input-format",
      "stream-json",
      "--replay-user-messages",
      "--resume",
      SESSION,
      "--model",
      "opus",
      "--effort",
      "medium",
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
    // claude gets its prompt over stdin, never in its arguments
    const claude = buildHarnessArgs({ harness: "claude", prompt: "--dangerously-skip" })
    expect(claude).not.toContain("--dangerously-skip")
    expect(claude).not.toContain("--")
    const agy = buildHarnessArgs({ harness: "agy", prompt: "--output-format" })
    expect(agy.slice(-2)).toEqual(["-p", "--output-format"])
  })

  it("lists each attached picture's absolute path after the agy prompt", () => {
    const args = buildHarnessArgs({
      harness: "agy",
      prompt: "hi",
      images: [{ path: "/abs/a.png", mediaType: "image/png" }],
    })
    expect(args.at(-1)).toBe("hi\nAttached image: /abs/a.png")
    expect(args.at(-1)?.endsWith("hi\nAttached image: /abs/a.png")).toBe(true)
  })

  it("keeps pictures out of claude's arguments (they go in on stdin)", () => {
    const args = buildHarnessArgs({
      harness: "claude",
      prompt: "hi",
      images: [{ path: "/abs/a.png", mediaType: "image/png" }],
    })
    expect(args.join(" ")).not.toContain("/abs/a.png")
  })

  it("passes --fork-session right after --resume for claude side replies, never for agy", () => {
    const forked = buildHarnessArgs({
      harness: "claude",
      prompt: "quick question",
      externalSessionId: SESSION,
      forkSession: true,
    })
    const resumeIdx = forked.indexOf("--resume")
    expect(resumeIdx).toBeGreaterThan(-1)
    expect(forked[resumeIdx + 1]).toBe(SESSION)
    expect(forked[resumeIdx + 2]).toBe("--fork-session")

    expect(
      buildHarnessArgs({ harness: "claude", prompt: "hi", forkSession: true })
    ).not.toContain("--fork-session")
    expect(
      buildHarnessArgs({
        harness: "agy",
        prompt: "hi",
        externalSessionId: SESSION,
        forkSession: true,
      })
    ).not.toContain("--fork-session")
  })

  it("places memory system prompt after --append-system-prompt for claude", () => {
    const memorySystem = [
      "You are Nova, Helper.",
      "# Memory\n## Your memory (private to you, shared across all your threads)\n- [m1] Prefers answers in Russian",
    ].join("\n\n")
    const args = buildHarnessArgs({
      harness: "claude",
      prompt: "Hello",
      systemPrompt: memorySystem,
    })
    const flagIdx = args.indexOf("--append-system-prompt")
    expect(flagIdx).toBeGreaterThan(-1)
    expect(args[flagIdx + 1]).toContain("Prefers answers in Russian")
    expect(args[flagIdx + 1]).toBe(memorySystem)
  })

  it("places memory system prompt inside the leading <system> block of -p for agy", () => {
    const memorySystem = [
      "You are Nova, Helper.",
      "# Memory\n## Your memory (private to you, shared across all your threads)\n- [m1] Prefers answers in Russian",
    ].join("\n\n")
    const args = buildHarnessArgs({
      harness: "agy",
      prompt: "Hello",
      systemPrompt: memorySystem,
    })
    const pIdx = args.indexOf("-p")
    expect(pIdx).toBeGreaterThan(-1)
    const promptValue = args[pIdx + 1]
    expect(promptValue).toMatch(
      /^<system>\n[\s\S]*Prefers answers in Russian[\s\S]*\n<\/system>\n\nHello$/
    )
  })
})

describe("buildHarnessArgs permission mode", () => {
  const base = ["-p", "--output-format", "stream-json", "--verbose"]
  const input = ["--input-format", "stream-json", "--replay-user-messages"]
  const tail = [
    "--resume",
    SESSION,
    "--model",
    "claude-opus-5-5",
    "--effort",
    "medium",
    "--append-system-prompt",
    "Be brief.",
  ]
  const claudeArgs = (permissionMode?: ClaudePermissionMode | null) =>
    buildHarnessArgs({
      harness: "claude",
      prompt: "hi",
      systemPrompt: "Be brief.",
      externalSessionId: SESSION,
      permissionMode,
    })

  it("passes auto and acceptEdits right after the input format, before --resume", () => {
    expect(claudeArgs("auto")).toEqual([
      ...base,
      ...input,
      "--permission-mode",
      "auto",
      ...tail,
    ])
    expect(claudeArgs("acceptEdits")).toEqual([
      ...base,
      ...input,
      "--permission-mode",
      "acceptEdits",
      ...tail,
    ])
  })

  it("adds no flag for Ask (default) or no mode", () => {
    for (const mode of ["default", null, undefined] as const)
      expect(claudeArgs(mode)).toEqual([...base, ...input, ...tail])
  })

  it("never asks claude to bypass permissions, whatever the input", () => {
    const modes = [
      ...CLAUDE_PERMISSION_MODES,
      "bypassPermissions",
      "dontAsk",
      "plan",
      "",
    ] as ClaudePermissionMode[]
    for (const permissionMode of modes) {
      const args = buildHarnessArgs({ harness: "claude", prompt: "hi", permissionMode })
      expect(args).not.toContain("bypassPermissions")
      expect(args).not.toContain("dontAsk")
      expect(args).not.toContain("--dangerously-skip-permissions")
    }
    // An unknown string is Ask: no flag at all
    expect(
      buildHarnessArgs({
        harness: "claude",
        prompt: "hi",
        permissionMode: "bypassPermissions" as ClaudePermissionMode,
      })
    ).not.toContain("--permission-mode")
  })

  it("leaves agy args unchanged", () => {
    for (const permissionMode of CLAUDE_PERMISSION_MODES)
      expect(buildHarnessArgs({ harness: "agy", prompt: "hi", permissionMode })).toEqual(
        buildHarnessArgs({ harness: "agy", prompt: "hi" })
      )
  })
})

const HELP_WITH_AUTO = `Options:
  --model <model>                       Model for the current session
  --permission-mode <mode>              Permission mode to use for the session
                                        (choices: "acceptEdits", "auto",
                                        "bypassPermissions", "default", "plan")
  --resume [value]                      Resume a conversation
`
const HELP_WITHOUT_AUTO = `Options:
  --permission-mode <mode>  Permission mode to use for the session (choices: "acceptEdits", "bypassPermissions", "default", "plan")
  --resume [value]          Resume a conversation (choices: "auto")
`

describe("parsePermissionModes", () => {
  it("reads the choices on the --permission-mode line, wrapped or not", () => {
    expect(parsePermissionModes(HELP_WITH_AUTO)).toEqual([
      "acceptEdits",
      "auto",
      "bypassPermissions",
      "default",
      "plan",
    ])
    const modes = parsePermissionModes(HELP_WITHOUT_AUTO)
    expect(modes).toEqual(["acceptEdits", "bypassPermissions", "default", "plan"])
    expect(modes).not.toContain("auto")
  })

  it("finds nothing without the option or its choices", () => {
    expect(parsePermissionModes("Options:\n  --model <model>  Model\n")).toEqual([])
    expect(
      parsePermissionModes(
        `  --permission-mode <mode>  Permission mode\n  --x <y>  X (choices: "auto")\n`
      )
    ).toEqual([])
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
      { type: "tool", name: "Bash" },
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

  it("emits tool events for claude tool-only lines in order and ignores empty user lines", () => {
    const toolOnly = JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "t", name: "Read", input: {} }] },
    })
    const multiTool = JSON.stringify({
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", id: "t1", name: "Read", input: {} },
          { type: "tool_use", id: "t2", name: "Bash", input: {} },
        ],
      },
    })
    const user = JSON.stringify({ type: "user", message: { content: [] } })
    expect(parseHarnessStreamLine("claude", toolOnly)).toEqual([
      { type: "tool", name: "Read" },
    ])
    expect(parseHarnessStreamLine("claude", multiTool)).toEqual([
      { type: "tool", name: "Read" },
      { type: "tool", name: "Bash" },
    ])
    expect(parseHarnessStreamLine("claude", user)).toEqual([])
  })

  it("maps claude's echoed stdin user messages to user-echo, never tool results", () => {
    const line = (content: unknown) =>
      parseHarnessStreamLine(
        "claude",
        JSON.stringify({ type: "user", message: { role: "user", content } })
      )
    expect(line("steer me")).toEqual([{ type: "user-echo", text: "steer me" }])
    expect(
      line([
        { type: "text", text: "steer " },
        { type: "text", text: "me" },
      ])
    ).toEqual([{ type: "user-echo", text: "steer me" }])
    expect(line([{ type: "tool_result", tool_use_id: "t", content: "ok" }])).toEqual([])
    expect(
      line([
        { type: "text", text: "x" },
        { type: "tool_result", tool_use_id: "t", content: "ok" },
      ])
    ).toEqual([])
    const agyUser = JSON.stringify({ type: "user", message: { content: "steer me" } })
    expect(parseHarnessStreamLine("agy", agyUser)).toEqual([])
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

  it("emits image-start when agy 1.5.29 invokes its image-generator subagent", () => {
    const step = {
      step_index: 2,
      state: "ACTIVE",
      step_type: "subagent",
      tool_name: "invoke_subagent",
      subagent_info: {
        subagents: [
          {
            type_name: "image-generator",
            role: "Icon Generator",
            initial_prompt: "a banana",
          },
        ],
      },
    }
    expect(agy({ event: "step_update", step_update: step })).toEqual([
      { type: "image-start", prompt: "a banana" },
    ])
    expect(
      agy({ event: "step_update", step_update: { ...step, state: "DONE" } })
    ).toEqual([])
    expect(
      agy({
        event: "step_update",
        step_update: {
          state: "ACTIVE",
          step_type: "tool_call",
          tool_name: "generate_image",
        },
      })
    ).toEqual([{ type: "image-start" }])
    expect(
      agy({
        event: "step_update",
        step_update: { state: "ACTIVE", step_type: "tool_call", tool_name: "view_file" },
      })
    ).toEqual([])
  })

  it("skips blank, non-JSON and malformed lines", () => {
    for (const line of ["", "   ", "Loading…", "{not json", "[1,2]"]) {
      expect(parseHarnessStreamLine("claude", line)).toEqual([])
    }
  })
})

describe("local image markdown", () => {
  const FILE =
    "/Users/me/.gemini/antigravity-cli/brain/abc/ripe_yellow_banana_1797027894560.jpg"
  const REPLY = [
    "Here is your banana:",
    "",
    `![Ripe yellow banana](${FILE})`,
    "",
    `Saved at [ripe_yellow_banana_1797027894560.jpg](file://${FILE}).`,
  ].join("\n")

  it("strips file:// prefixes", () => {
    expect(stripFileUrl(`file://${FILE}`)).toBe(FILE)
    expect(stripFileUrl("file:///tmp/my%20cat.png")).toBe("/tmp/my cat.png")
    expect(stripFileUrl("/tmp/a.png")).toBe("/tmp/a.png")
  })

  it("finds markdown image and file:// targets, bare paths only when asked", () => {
    expect(localImageRefs(REPLY)).toEqual([FILE])
    expect(localImageRefs("see /tmp/a.png")).toEqual([])
    expect(localImageRefs("see /tmp/a.png", true)).toEqual(["/tmp/a.png"])
    expect(localImageRefs("![x](https://example.com/a.png) ![y](/api/x.txt)")).toEqual([])
  })

  it("removes captured image tags and file:// links, keeping the prose", () => {
    expect(sanitizeLocalImageMarkdown(REPLY, new Set([FILE]))).toBe(
      "Here is your banana:"
    )
    expect(sanitizeLocalImageMarkdown(`Done: file://${FILE}`, new Set([FILE]))).toBe(
      "Done:"
    )
  })

  it("strips captured file links, 'Saved at' sentences and filename lines", () => {
    const captured = new Set([FILE])
    const name = "ripe_yellow_banana_1797027894560.jpg"
    const clean = (text: string) => sanitizeLocalImageMarkdown(text, captured)
    expect(clean(`![alt](${FILE})`)).toBe("")
    expect(clean(`[${name}](file://${FILE})`)).toBe("")
    expect(clean(`Saved at [${name}](file://${FILE}).`)).toBe("")
    expect(clean(`Here is your banana! Saved at ${name}.`)).toBe("Here is your banana!")
    expect(
      clean(`Image saved to \`${name}\`.\nLet me know if you want a different style.`)
    ).toBe("Let me know if you want a different style.")
    expect(
      clean(
        `Here is your banana!\n\n${name}\n\nLet me know if you want a different style.`
      )
    ).toBe("Here is your banana!\n\nLet me know if you want a different style.")
    expect(clean(`"${name}".`)).toBe("")
    expect(clean("Saved to your desktop as requested.")).toBe(
      "Saved to your desktop as requested."
    )
    expect(clean("The other.jpg file is untouched.")).toBe(
      "The other.jpg file is untouched."
    )
  })

  it("keeps only the cleaned post-image reply once an image tool started", () => {
    const captured = new Set([FILE])
    const filler =
      "Growing a fresh banana image for you now — I'll share it as soon as it's ready."
    expect(cleanHarnessImageReply(filler, "", captured)).toBe("")
    expect(
      cleanHarnessImageReply(
        filler,
        `Here is your banana!\n\nSaved at [x](file://${FILE}).`,
        captured
      )
    ).toBe("Here is your banana!")
    expect(cleanHarnessImageReply("Just text.", null, new Set())).toBe("Just text.")
  })

  it("leaves text alone when nothing was captured or nothing matches", () => {
    expect(sanitizeLocalImageMarkdown(REPLY, new Set())).toBe(REPLY)
    expect(sanitizeLocalImageMarkdown(REPLY, new Set(["/tmp/other.png"]))).toBe(REPLY)
    const web = "![cat](https://example.com/cat.png) and [docs](https://x.dev)"
    expect(sanitizeLocalImageMarkdown(web, new Set([FILE]))).toBe(web)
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
      usage: null,
    })
  })

  it("calls onTool for each claude tool_use block without altering text", async () => {
    const binaryPath = fakeBinary([
      JSON.stringify({ type: "system", subtype: "init", session_id: SESSION }),
      JSON.stringify({
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "Checking" },
            { type: "tool_use", id: "t1", name: "Read", input: {} },
            { type: "tool_use", id: "t2", name: "Bash", input: {} },
          ],
        },
      }),
      JSON.stringify({
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: "t3", name: "Edit", input: {} }],
        },
      }),
      JSON.stringify({
        type: "result",
        subtype: "success",
        result: "Checking",
        session_id: SESSION,
      }),
    ])
    const deltas: string[] = []
    const tools: string[] = []
    const result = await runHarnessTurn({
      harness: "claude",
      prompt: "hi",
      binaryPath,
      onText: (delta) => deltas.push(delta),
      onTool: (name) => tools.push(name),
    })
    expect(deltas).toEqual(["Checking"])
    expect(tools).toEqual(["Read", "Bash", "Edit"])
    expect(result.text).toBe("Checking")
  })

  it("sums the usage of every result in one run, keeping the last context", async () => {
    const result = (usage: object, cost: number, contextWindow: number) =>
      JSON.stringify({
        type: "result",
        subtype: "success",
        result: "ok",
        session_id: SESSION,
        usage,
        total_cost_usd: cost,
        modelUsage: { "claude-opus-5-5": { contextWindow } },
      })
    const binaryPath = fakeBinary([
      result(
        {
          input_tokens: 10,
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 20,
          output_tokens: 5,
        },
        0.25,
        200_000
      ),
      result(
        {
          input_tokens: 1,
          cache_read_input_tokens: 300,
          cache_creation_input_tokens: 2,
          output_tokens: 7,
        },
        0.5,
        1_000_000
      ),
    ])
    const { usage } = await runHarnessTurn({
      harness: "claude",
      prompt: "hi",
      binaryPath,
      inputIdleMs: 10,
    })
    expect(usage).toEqual({
      inputTokens: 11,
      outputTokens: 12,
      cacheReadTokens: 400,
      cacheCreationTokens: 22,
      costUsd: 0.75,
      contextTokens: 303,
      contextWindow: 1_000_000,
    })
  })

  it("captures agy image-generator output from the reply (real 1.5.29 stream)", async () => {
    const images = fs.mkdtempSync(path.join(os.tmpdir(), "harness-images-"))
    try {
      const file = path.join(images, "ripe_yellow_banana_1797027894560.jpg")
      fs.writeFileSync(file, "jpg")
      const response = `Here is your banana:\n\n![Ripe yellow banana](${file})\n\nSaved at [banana.jpg](file://${file}).`
      const binaryPath = fakeBinary([
        JSON.stringify({ event: "init", session_id: SESSION }),
        JSON.stringify({
          event: "step_update",
          step_update: {
            step_index: 2,
            state: "ACTIVE",
            step_type: "subagent",
            tool_name: "invoke_subagent",
            subagent_info: {
              subagents: [{ type_name: "image-generator", initial_prompt: "a banana" }],
            },
          },
        }),
        JSON.stringify({ event: "result", result: { status: "SUCCESS", response } }),
      ])
      const starts: (string | undefined)[] = []
      const captured: string[] = []
      const result = await runHarnessTurn({
        harness: "agy",
        prompt: "make image of banana",
        binaryPath,
        onImageStart: (prompt) => starts.push(prompt),
        onImage: (image) => captured.push(image),
      })
      expect(starts).toEqual(["a banana"])
      expect(captured).toEqual([file])
      expect(result.images).toEqual([file])
      expect(result.text).toBe(response)
    } finally {
      fs.rmSync(images, { recursive: true, force: true })
    }
  })

  it("ignores reply image links to files that don't exist", async () => {
    const response = "![x](/nonexistent/dir/x.png)"
    const binaryPath = fakeBinary([
      JSON.stringify({ event: "result", result: { status: "SUCCESS", response } }),
    ])
    const result = await runHarnessTurn({ harness: "agy", prompt: "hi", binaryPath })
    expect(result.images).toEqual([])
  })

  // A stand-in `claude` whose `--help` prints `help` and which otherwise
  // records its args and answers "ok"
  function fakeClaude(help: string) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-runner-"))
    const file = path.join(dir, "claude")
    const helpFile = path.join(dir, "help.txt")
    fs.writeFileSync(helpFile, help)
    const result = JSON.stringify({ type: "result", subtype: "success", result: "ok" })
    fs.writeFileSync(
      file,
      [
        "#!/bin/sh",
        `if [ "$1" = "--help" ]; then cat '${helpFile}'; exit 0; fi`,
        `printf '%s\\n' "$@" > '${dir}/args.txt'`,
        `printf '%s\\n' '${result}'`,
      ].join("\n"),
      { mode: 0o755 }
    )
    return { binaryPath: file, args: () => fs.readFileSync(`${dir}/args.txt`, "utf8") }
  }

  it("drops the permission flag and reports a fallback when claude lacks the mode", async () => {
    const { binaryPath, args } = fakeClaude(HELP_WITHOUT_AUTO)
    await expect(claudeSupportsPermissionMode(binaryPath, "auto")).resolves.toBe(false)
    const result = await runHarnessTurn({
      harness: "claude",
      prompt: "hi",
      binaryPath,
      permissionMode: "auto",
    })
    expect(result).toMatchObject({ text: "ok", error: null, permissionFallback: true })
    expect(args()).not.toContain("--permission-mode")
  })

  it("passes the permission mode when claude lists it", async () => {
    const { binaryPath, args } = fakeClaude(HELP_WITH_AUTO)
    const result = await runHarnessTurn({
      harness: "claude",
      prompt: "hi",
      binaryPath,
      permissionMode: "auto",
    })
    expect(result.text).toBe("ok")
    expect(result.permissionFallback).toBeUndefined()
    expect(args()).toContain("--permission-mode\nauto\n")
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

  it.skipIf(process.platform === "win32")(
    "fires onSettled before the promise resolves when entering the idle window, and still writes pushes during the window",
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-settled-"))
      try {
        const file = path.join(dir, "claude")
        const stdinLog = path.join(dir, "stdin.log")
        fs.writeFileSync(
          file,
          `#!${process.execPath}
const fs = require("node:fs")
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
let n = 0
rl.on("line", (line) => {
  n++
  const msg = JSON.parse(line)
  const content = msg.message?.content ?? ""
  fs.appendFileSync(${JSON.stringify(stdinLog)}, JSON.stringify(content) + "\\n")
  if (n === 1) {
    out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION)} })
    out({ type: "assistant", message: { content: [{ type: "text", text: "first reply" }] } })
    out({ type: "result", subtype: "success", result: "first reply", session_id: ${JSON.stringify(SESSION)} })
    return
  }
  out({ type: "user", message: { role: "user", content } })
  out({ type: "assistant", message: { content: [{ type: "text", text: "second reply" }] } })
  out({ type: "result", subtype: "success", result: "second reply", session_id: ${JSON.stringify(SESSION)} })
})
rl.on("close", () => process.exit(0))
`,
          { mode: 0o755 }
        )

        let push: ((steer: { id: string; text: string }) => boolean) | undefined
        let controls: { endInput: () => void; kill: () => void } | undefined
        let resolved = false
        let settledCount = 0
        const settledGates: (() => void)[] = []
        const waitSettled = (target: number) =>
          new Promise<void>((resolve) => {
            if (settledCount >= target) resolve()
            else settledGates.push(() => settledCount >= target && resolve())
          })

        const turnPromise = runHarnessTurn({
          harness: "claude",
          prompt: "hello",
          binaryPath: file,
          inputIdleMs: 10_000,
          onSteerReady: (ready) => (push = ready),
          onProcessReady: (c) => (controls = c),
          onSettled: () => {
            settledCount++
            for (const notify of settledGates.splice(0)) notify()
          },
        }).then((res) => {
          resolved = true
          return res
        })

        await waitSettled(1)
        expect(resolved).toBe(false)
        expect(settledCount).toBe(1)

        // A push during the idle window is still written to stdin
        expect(push?.({ id: "s1", text: "follow up" })).toBe(true)
        await waitSettled(2)
        expect(resolved).toBe(false)
        expect(settledCount).toBe(2)

        controls?.endInput()
        const result = await turnPromise
        expect(result.exitCode).toBe(0)
        expect(result.text).toBe("first reply\n\nsecond reply")
        const logged = fs
          .readFileSync(stdinLog, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l))
        expect(logged).toEqual(["hello", "[steer:s1]\nfollow up"])
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
  )

  it.skipIf(process.platform === "win32")(
    "never fires onSettled while steers are unread or while nextMessage returns a message",
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-settled-guard-"))
      try {
        const file = path.join(dir, "claude")
        fs.writeFileSync(
          file,
          `#!${process.execPath}
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
let n = 0
rl.on("line", (line) => {
  n++
  const msg = JSON.parse(line)
  const content = msg.message?.content ?? ""
  if (n === 1) {
    out({ type: "assistant", message: { content: [{ type: "text", text: "turn 1" }] } })
    out({ type: "result", subtype: "success", result: "turn 1", session_id: ${JSON.stringify(SESSION)} })
    return
  }
  out({ type: "user", message: { role: "user", content } })
  out({ type: "assistant", message: { content: [{ type: "text", text: "turn 2" }] } })
  out({ type: "result", subtype: "success", result: "turn 2", session_id: ${JSON.stringify(SESSION)} })
})
rl.on("close", () => process.exit(0))
`,
          { mode: 0o755 }
        )

        let queuedNext: string | null = "from nextMessage"
        const settledEvents: string[] = []
        let controls: { endInput: () => void; kill: () => void } | undefined

        const turnPromise = runHarnessTurn({
          harness: "claude",
          prompt: "first",
          binaryPath: file,
          inputIdleMs: 10_000,
          nextMessage: () => {
            const next = queuedNext
            queuedNext = null
            return next
          },
          onProcessReady: (c) => (controls = c),
          onResult: (text) => settledEvents.push(`result:${text}`),
          onSettled: () => {
            settledEvents.push("settled")
            controls?.endInput()
          },
        })

        const result = await turnPromise
        expect(result.exitCode).toBe(0)
        // First result was consumed by nextMessage(), so onSettled only fired after turn 2
        expect(settledEvents).toEqual(["result:turn 1", "result:turn 2", "settled"])
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
  )
})

// The `--model` / `--effort` value buildHarnessArgs passes
function flag(args: string[], name: string) {
  return args[args.indexOf(name) + 1]
}

describe("model & effort catalog", () => {
  it("lists effort levels and their options", () => {
    expect(EFFORT_LEVELS).toEqual(["low", "medium", "high", "xhigh", "max"])
    expect(EFFORT_OPTIONS.map((o) => o.id)).toEqual([...EFFORT_LEVELS])
    expect(EFFORT_OPTIONS.map((o) => o.label)).toEqual([
      "Low",
      "Medium",
      "High",
      "Extra high",
      "Max",
    ])
    expect(isEffortLevel("max")).toBe(true)
    expect(isEffortLevel("xhigh")).toBe(true)
    expect(isEffortLevel("extreme")).toBe(false)
    expect(isEffortLevel(3)).toBe(false)
  })

  it("lists curated models whose specs parse to their harness", () => {
    expect(COMPOSER_HARNESS_MODELS).toHaveLength(7)
    for (const model of COMPOSER_HARNESS_MODELS) {
      expect(parseHarnessSpec(model.spec)?.harness).toBe(model.harness)
    }
  })

  it("puts Claude Fable 5.2 first, ahead of Opus, Sonnet and Haiku 5.5", () => {
    expect(COMPOSER_HARNESS_MODELS[0]).toEqual({
      spec: "harness:claude/claude-fable-5-2",
      label: "Claude Fable 5.2",
      shortLabel: "Fable 5.2",
      harness: "claude",
      group: "Claude Code",
    })
    expect(COMPOSER_HARNESS_MODELS.slice(1, 4).map((m) => m.spec)).toEqual([
      "harness:claude/claude-opus-5-5",
      "harness:claude/claude-sonnet-5-5",
      "harness:claude/claude-haiku-5-5",
    ])
  })

  it("maps xhigh onto agy suffixes each model accepts", () => {
    expect(resolveAgyModelForEffort("gemini-4-neon-medium", "xhigh")).toBe(
      "gemini-4-neon-xhigh"
    )
    expect(resolveAgyModelForEffort("gemini-4-hydrogen-low", "xhigh")).toBe(
      "gemini-4-hydrogen-xhigh"
    )
    expect(resolveAgyModelForEffort("gemini-4-carbon-medium", "xhigh")).toBe(
      "gemini-4-carbon-high"
    )
    expect(resolveAgyModelForEffort("claude-opus-5-5-low", "xhigh")).toBe(
      "claude-opus-5-5-high"
    )
    expect(resolveAgyModelForEffort("claude-sonnet-5-5", "xhigh")).toBe(
      "claude-sonnet-5-5-high"
    )
  })

  it("maps agy effort onto each model's suffixes", () => {
    expect(resolveAgyModelForEffort("gemini-4-neon-medium", "max")).toBe(
      "gemini-4-neon-xhigh"
    )
    expect(resolveAgyModelForEffort("gemini-4-hydrogen-xhigh", "low")).toBe(
      "gemini-4-hydrogen-low"
    )
    expect(resolveAgyModelForEffort("gemini-4-carbon-medium", "max")).toBe(
      "gemini-4-carbon-high"
    )
    expect(resolveAgyModelForEffort("claude-opus-5-5-low", "max")).toBe(
      "claude-opus-5-5-high"
    )
    expect(resolveAgyModelForEffort("claude-sonnet-5-5", "medium")).toBe(
      "claude-sonnet-5-5-medium"
    )
    expect(resolveAgyModelForEffort("gemini-4-neon-medium", null)).toBe(
      "gemini-4-neon-medium"
    )
    expect(resolveAgyModelForEffort("gemini-pro-orchestrator-neon", "max")).toBe(
      "gemini-pro-orchestrator-neon"
    )
  })

  it("labels model specs", () => {
    expect(labelForModelSpec("harness:claude/claude-fable-5-2")).toBe("Fable 5.2")
    expect(labelForModelSpec("harness:claude/claude-opus-5-5")).toBe("Opus 5.5")
    expect(labelForModelSpec("harness:agy/gemini-4-neon-medium")).toBe("Gemini 4 Neon")
    expect(labelForModelSpec("harness:claude")).toBe("Claude Code")
    expect(labelForModelSpec("openai/gpt-6-luna")).toBe("gpt-6-luna")
    expect(labelForModelSpec(null)).toBe("")
  })

  it("has install info for both CLIs", () => {
    expect(HARNESS_INSTALL_INFO.claude.commandMacLinux).toBe(
      "curl -fsSL https://claude.ai/install.sh | bash"
    )
    expect(HARNESS_INSTALL_INFO.agy.binary).toBe("agy")
  })
})

describe("buildHarnessArgs effort", () => {
  it("passes each effort level to claude", () => {
    for (const effort of EFFORT_LEVELS) {
      const args = buildHarnessArgs({ harness: "claude", prompt: "hi", effort })
      expect(flag(args, "--effort")).toBe(effort)
    }
    expect(flag(buildHarnessArgs({ harness: "claude", prompt: "hi" }), "--effort")).toBe(
      "medium"
    )
  })

  it("runs claude-fable-5-2 at every effort level unchanged, keeping Opus as default", () => {
    expect(EFFORT_LEVELS).toHaveLength(5)
    for (const effort of EFFORT_LEVELS) {
      const args = buildHarnessArgs({
        harness: "claude",
        prompt: "hi",
        model: "claude-fable-5-2",
        effort,
      })
      expect(flag(args, "--model")).toBe("claude-fable-5-2")
      expect(flag(args, "--effort")).toBe(effort)
    }
    expect(DEFAULT_HARNESS_MODELS.claude).toBe("claude-opus-5-5")
    expect(flag(buildHarnessArgs({ harness: "claude", prompt: "hi" }), "--model")).toBe(
      "claude-opus-5-5"
    )
  })

  it("maps effort onto agy model suffixes", () => {
    const model = (m: string | null, effort: EffortLevel) =>
      flag(
        buildHarnessArgs({ harness: "agy", prompt: "hi", model: m, effort }),
        "--model"
      )
    expect(model(null, "low")).toBe("gemini-4-neon-low")
    expect(model(null, "medium")).toBe("gemini-4-neon-medium")
    expect(model(null, "high")).toBe("gemini-4-neon-high")
    expect(model(null, "xhigh")).toBe("gemini-4-neon-xhigh")
    expect(model(null, "max")).toBe("gemini-4-neon-xhigh")
    expect(model("gemini-4-carbon-medium", "xhigh")).toBe("gemini-4-carbon-high")
    expect(model("gemini-4-carbon-medium", "max")).toBe("gemini-4-carbon-high")
    expect(model("gemini-3-pro", "max")).toBe("gemini-3-pro")
  })
})

describe("GHOST_SIMULATE_MISSING_HARNESSES", () => {
  const original = process.env.GHOST_SIMULATE_MISSING_HARNESSES
  const originalPath = process.env.PATH
  let dir: string | undefined

  afterEach(() => {
    if (original === undefined) delete process.env.GHOST_SIMULATE_MISSING_HARNESSES
    else process.env.GHOST_SIMULATE_MISSING_HARNESSES = original
    process.env.PATH = originalPath
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
    dir = undefined
    clearHarnessBinaryCache()
  })

  it.skipIf(process.platform === "win32")(
    "hides listed harnesses in runner and detect, and the cache clears",
    async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-sim-"))
      for (const id of ["claude", "agy"]) {
        fs.writeFileSync(path.join(dir, id), "#!/bin/sh\necho 1.2.3\n", { mode: 0o755 })
      }
      process.env.PATH = `${dir}${path.delimiter}${originalPath ?? ""}`
      delete process.env.GHOST_SIMULATE_MISSING_HARNESSES
      clearHarnessBinaryCache()
      expect(findHarnessBinary("agy")).toBe(path.join(dir, "agy"))

      process.env.GHOST_SIMULATE_MISSING_HARNESSES = " Claude , agy"
      expect(findHarnessBinary("agy")).toBeNull()
      expect(findHarnessBinary("claude")).toBeNull()
      const detected = await detectInstalledHarnesses(dir)
      expect(detected.every((h) => !h.installed && h.binaryPath === null)).toBe(true)

      process.env.GHOST_SIMULATE_MISSING_HARNESSES = "agy"
      expect(findHarnessBinary("claude")).toBe(path.join(dir, "claude"))
      expect(findHarnessBinary("agy")).toBeNull()

      // The cache keeps a found path until cleared
      delete process.env.GHOST_SIMULATE_MISSING_HARNESSES
      fs.rmSync(path.join(dir, "claude"))
      expect(findHarnessBinary("claude")).toBe(path.join(dir, "claude"))
      clearHarnessBinaryCache()
      expect(findHarnessBinary("claude")).not.toBe(path.join(dir, "claude"))
    }
  )
})

describe("POST /api/harnesses/install", () => {
  const post = (body: string) =>
    installHarness(
      new Request("http://localhost/api/harnesses/install", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      })
    )

  it("rejects unknown harness ids with 400", async () => {
    for (const body of [
      JSON.stringify({ harness: "rm -rf /" }),
      JSON.stringify({ harness: "codex" }),
      JSON.stringify({}),
      "not json",
    ]) {
      expect((await post(body)).status).toBe(400)
    }
  })

  it("installHarnessCli refuses ids outside the allowlist", async () => {
    await expect(installHarnessCli("codex" as never)).rejects.toThrow(/Unsupported/)
  })
})

describe("claude compact_boundary parsing and normal-turn handling", () => {
  it("parses compact_boundary into its own event while still emitting session", () => {
    const manualLine = JSON.stringify({
      type: "system",
      subtype: "compact_boundary",
      session_id: SESSION,
      compact_metadata: {
        trigger: "manual",
        pre_tokens: 148_200,
        post_tokens: 19_450,
      },
    })
    expect(parseHarnessStreamLine("claude", manualLine)).toEqual([
      { type: "session", sessionId: SESSION },
      {
        type: "compact-boundary",
        trigger: "manual",
        preTokens: 148_200,
        postTokens: 19_450,
      },
    ])

    const autoNoMeta = JSON.stringify({
      type: "system",
      subtype: "compact_boundary",
      compact_metadata: { trigger: "auto", pre_tokens: "bad", post_tokens: null },
    })
    expect(parseHarnessStreamLine("claude", autoNoMeta)).toEqual([
      {
        type: "compact-boundary",
        trigger: "auto",
        preTokens: null,
        postTokens: null,
      },
    ])
  })

  it.skipIf(process.platform === "win32")(
    "handles an automatic compact_boundary during a normal turn without failing",
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-auto-compact-"))
      try {
        const fakeClaude = path.join(dir, "claude")
        fs.writeFileSync(
          fakeClaude,
          `#!${process.execPath}
const rl = require("node:readline").createInterface({ input: process.stdin })
const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n")
rl.once("line", () => {
  out({ type: "system", subtype: "init", session_id: ${JSON.stringify(SESSION)} })
  out({
    type: "system",
    subtype: "compact_boundary",
    session_id: ${JSON.stringify(SESSION)},
    compact_metadata: { trigger: "auto", pre_tokens: 165000, post_tokens: 24000 },
  })
  out({ type: "assistant", message: { content: [{ type: "text", text: "Continued smoothly." }] } })
  out({ type: "result", subtype: "success", result: "Continued smoothly.", session_id: ${JSON.stringify(SESSION)} })
  process.exit(0)
})
`,
          { mode: 0o755 }
        )

        const boundaries: Array<{
          trigger: string | null
          preTokens: number | null
          postTokens: number | null
        }> = []
        const result = await runHarnessTurn({
          harness: "claude",
          prompt: "keep going",
          binaryPath: fakeClaude,
          onCompactBoundary: (boundary) => boundaries.push(boundary),
        })

        expect(result.error).toBeNull()
        expect(result.exitCode).toBe(0)
        expect(result.sessionId).toBe(SESSION)
        expect(result.text).toBe("Continued smoothly.")
        expect(boundaries).toEqual([
          { trigger: "auto", preTokens: 165_000, postTokens: 24_000 },
        ])
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
  )
})

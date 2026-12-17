import { describe, expect, it } from "vitest"

import { splitAtSteers, workingStep } from "@/components/thread/transcript"
import type { XirynMessage } from "@/lib/agent/tools"

const user = (id: string, text: string): XirynMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
})

const assistant = (id: string, parts: XirynMessage["parts"]): XirynMessage => ({
  id,
  role: "assistant",
  parts,
})

describe("workingStep", () => {
  it("returns the tool step for a running tool part", () => {
    const messages = [
      user("u1", "check files"),
      assistant("a1", [
        {
          type: "tool-shell",
          toolCallId: "t1",
          state: "input-available",
          input: { command: "ls" },
        } as XirynMessage["parts"][number],
      ]),
    ]
    expect(workingStep(messages, splitAtSteers(messages), 0)).toEqual({
      kind: "tool",
      name: "shell",
    })
  })

  it("returns null for a finished tool part (output-available or output-error)", () => {
    for (const state of ["output-available", "output-error"] as const) {
      const messages = [
        user("u1", "check files"),
        assistant("a1", [
          {
            type: "tool-shell",
            toolCallId: "t1",
            state,
            input: { command: "ls" },
            ...(state === "output-available"
              ? { output: { exitCode: 0 } }
              : { errorText: "failed" }),
          } as XirynMessage["parts"][number],
        ]),
      ]
      expect(workingStep(messages, splitAtSteers(messages), 0)).toBeNull()
    }
  })

  it("returns reasoning while reasoning is streaming and null when done", () => {
    const streaming = [
      user("u1", "think"),
      assistant("a1", [{ type: "reasoning", text: "hmm", state: "streaming" }]),
    ]
    expect(workingStep(streaming, splitAtSteers(streaming), 0)).toEqual({
      kind: "reasoning",
    })

    const done = [
      user("u1", "think"),
      assistant("a1", [{ type: "reasoning", text: "hmm", state: "done" }]),
    ]
    expect(workingStep(done, splitAtSteers(done), 0)).toBeNull()
  })

  it("returns text while text is streaming and null when done", () => {
    const streaming = [
      user("u1", "write"),
      assistant("a1", [{ type: "text", text: "Hello", state: "streaming" }]),
    ]
    expect(workingStep(streaming, splitAtSteers(streaming), 0)).toEqual({
      kind: "text",
    })

    const done = [
      user("u1", "write"),
      assistant("a1", [{ type: "text", text: "Hello", state: "done" }]),
    ]
    expect(workingStep(done, splitAtSteers(done), 0)).toBeNull()
  })

  it("returns new-message for a trailing data-steer part", () => {
    const messages = [
      user("u1", "start"),
      assistant("a1", [
        { type: "text", text: "Working on it", state: "done" },
        { type: "data-steer", id: "s1", data: { text: "also check this" } },
      ]),
    ]
    expect(workingStep(messages, splitAtSteers(messages), 0)).toEqual({
      kind: "new-message",
    })
  })

  it("switches to the following part's step once a new part follows data-steer", () => {
    const messages = [
      user("u1", "start"),
      assistant("a1", [
        { type: "text", text: "Working on it", state: "done" },
        { type: "data-steer", id: "s1", data: { text: "also check this" } },
        { type: "text", text: "Got it, checking now", state: "streaming" },
      ]),
    ]
    expect(workingStep(messages, splitAtSteers(messages), 0)).toEqual({
      kind: "text",
    })
  })

  it("returns new-message when pendingCount > 0 and the assistant reply has visible output", () => {
    const messages = [
      user("u1", "start"),
      assistant("a1", [{ type: "text", text: "Working on it", state: "done" }]),
    ]
    expect(workingStep(messages, splitAtSteers(messages), 1)).toEqual({
      kind: "new-message",
    })
  })

  it("returns null when pendingCount > 0 but the reply has no visible output yet", () => {
    const emptyAssistant = [user("u1", "first"), assistant("a1", [])]
    expect(workingStep(emptyAssistant, splitAtSteers(emptyAssistant), 1)).toBeNull()

    const noAssistantYet = [user("u1", "first"), user("u2", "second")]
    expect(workingStep(noAssistantYet, splitAtSteers(noAssistantYet), 1)).toBeNull()
  })
})

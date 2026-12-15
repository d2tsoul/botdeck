import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import {
  findHarnessBinary,
  runHarnessTurn,
  type HarnessSteer,
} from "@/lib/harnesses/runner"

// Drives the real `claude` CLI: needs it installed and signed in, so it's
// skipped in CI and wherever it's missing
const claude = findHarnessBinary("claude")

describe.skipIf(!claude || Boolean(process.env.CI))(
  "steering the real claude CLI",
  () => {
    let dir: string | undefined
    afterEach(() => {
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
      dir = undefined
    })

    it("reads a steer pushed mid-turn before the first result and answers it", async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "steer-real-claude-"))
      const started = Date.now()
      const events: string[] = []
      const at = (label: string) => events.push(`${Date.now() - started}ms ${label}`)
      let push: ((steer: HarnessSteer) => boolean) | undefined
      let pushed: boolean | undefined
      let resultSeen = false
      let readBeforeResult = false
      let pushedBeforeResult = false

      const timer = setTimeout(() => {
        pushed = push?.({
          id: "banana1",
          text: "end your final reply with the word BANANA",
        })
        pushedBeforeResult = !resultSeen
        at(`push -> ${pushed}`)
      }, 6000)
      const result = await runHarnessTurn({
        harness: "claude",
        binaryPath: claude,
        model: "haiku",
        permissionMode: "auto",
        cwd: dir,
        prompt:
          "Run the Bash command `sleep 4` three times, one call at a time, then give a one-sentence final reply.",
        onSteerReady: (ready) => (push = ready),
        onSteerRead: (id) => {
          readBeforeResult = !resultSeen
          at(`steer echoed (read) id=${id}`)
        },
        // Every result, even one nextMessage is skipped on (a steer unread)
        onResult: () => {
          resultSeen = true
          at("result")
        },
        nextMessage: () => {
          at("nextMessage")
          return null
        },
        onText: (delta) => at(`text ${JSON.stringify(delta.trim().slice(0, 60))}`),
      })
      clearTimeout(timer)
      at(`done: ${JSON.stringify(result.text.slice(-120))}`)
      console.log(events.join("\n"))

      expect(result.error).toBeNull()
      expect(pushed).toBe(true)
      expect(pushedBeforeResult).toBe(true)
      expect(readBeforeResult).toBe(true)
      expect(result.text).toContain("BANANA")
      // Obeyed, not just quoted while refusing it as a tool-result injection
      expect(result.text.trim()).toMatch(/BANANA\W*$/)
    }, 180_000)

    it("takes a steer pushed after the first result while a background task runs", async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "steer-real-claude-"))
      const started = Date.now()
      const events: string[] = []
      const at = (label: string) => events.push(`${Date.now() - started}ms ${label}`)
      let push: ((steer: HarnessSteer) => boolean) | undefined
      let pushed: boolean | undefined
      let pushedAt: number | undefined
      let readAt: number | undefined
      let kiwiAt: number | undefined

      const result = await runHarnessTurn({
        harness: "claude",
        binaryPath: claude,
        model: "haiku",
        permissionMode: "auto",
        cwd: dir,
        prompt:
          "Start the Bash command `sleep 40; echo done` in the background (run_in_background), then reply at once with one short sentence. Don't wait for it.",
        onSteerReady: (ready) => (push = ready),
        onSteerRead: (id) => {
          readAt = Date.now()
          at(`steer echoed (read) id=${id}`)
        },
        onResult: () => {
          at("result")
          if (pushedAt !== undefined) return
          // Right after the first result, as an owner message would land
          pushedAt = Date.now()
          setTimeout(() => {
            pushed = push?.({ id: "kiwi1", text: "say KIWI" })
            at(`push -> ${pushed}`)
          }, 0)
        },
        nextMessage: () => {
          at("nextMessage")
          return null
        },
        onText: (delta) => {
          if (pushedAt !== undefined && kiwiAt === undefined && delta.includes("KIWI"))
            kiwiAt = Date.now()
          at(`text ${JSON.stringify(delta.trim().slice(0, 60))}`)
        },
      })
      at(`done: ${JSON.stringify(result.text.slice(-120))}`)
      console.log(events.join("\n"))

      expect(result.error).toBeNull()
      expect(pushed).toBe(true)
      expect(readAt).toBeDefined()
      expect(kiwiAt).toBeDefined()
      expect(kiwiAt! - pushedAt!).toBeLessThan(40_000)
    }, 180_000)
  }
)

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import { settleJumpCenter, Transcript } from "@/components/thread/transcript"
import * as schema from "@/db/schema"
import type { XirynMessage } from "@/lib/agent/tools"
import {
  DEFAULT_MESSAGE_COUNT,
  generateLongChatMessages,
  seedLongChat,
  // @ts-expect-error -- plain ESM script, no type declarations
} from "../scripts/seed-long-chat.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const SEED_SCRIPT = path.join(ROOT, "scripts/seed-long-chat.mjs")
const MIGRATIONS_DIR = path.join(ROOT, "db/migrations")

function initTempDbDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-seed-long-chat-"))
  const sqlite = new Database(path.join(dir, "xiryn.db"))
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: MIGRATIONS_DIR })
  sqlite.close()
  return dir
}

describe("seed-long-chat message generator", () => {
  it("generates 500 alternating user and assistant messages by default", () => {
    const messages = generateLongChatMessages()
    expect(messages).toHaveLength(DEFAULT_MESSAGE_COUNT)
    expect(messages.length).toBeGreaterThanOrEqual(500)

    let users = 0
    let assistants = 0
    for (let i = 0; i < messages.length; i++) {
      const expectedRole = i % 2 === 0 ? "user" : "assistant"
      expect(messages[i].role).toBe(expectedRole)
      if (messages[i].role === "user") users++
      else assistants++
      if (i > 0) {
        expect(messages[i].createdAt).toBeGreaterThan(messages[i - 1].createdAt)
      }
    }
    expect(users).toBe(250)
    expect(assistants).toBe(250)
  })

  it("includes text, markdown tables, fenced code, tool output-available/error, reasoning, and image file parts", () => {
    const messages = generateLongChatMessages(500) as Array<{
      parts: Array<{
        type: string
        text?: string
        state?: string
        mediaType?: string
        url?: string
      }>
    }>
    const allParts = messages.flatMap((m) => m.parts)

    const textParts = allParts.filter(
      (p) => p.type === "text" && typeof p.text === "string"
    )
    expect(textParts.length).toBeGreaterThan(0)
    expect(
      textParts.some((p) => p.text!.includes("| Metric | Baseline | Current | Delta |"))
    ).toBe(true)
    expect(textParts.some((p) => p.text!.includes("```ts"))).toBe(true)

    expect(
      allParts.some((p) => p.type.startsWith("tool-") && p.state === "output-available")
    ).toBe(true)
    expect(
      allParts.some((p) => p.type.startsWith("tool-") && p.state === "output-error")
    ).toBe(true)
    expect(allParts.some((p) => p.type === "reasoning" && Boolean(p.text?.trim()))).toBe(
      true
    )
    expect(
      allParts.some(
        (p) =>
          p.type === "file" &&
          typeof p.mediaType === "string" &&
          p.mediaType.startsWith("image/") &&
          typeof p.url === "string" &&
          p.url.length > 0
      )
    ).toBe(true)
  })
})

describe("seed-long-chat CLI and SQLite seeding", () => {
  it("inserts one agent, one thread, and 500 messages and prints the thread URL path", async () => {
    const dir = initTempDbDir()
    try {
      const result = await seedLongChat({ dataDir: dir, count: 500 })
      expect(result.urlPath).toBe(`/a/${result.agentId}/${result.threadId}`)
      expect(result.count).toBe(500)

      const db = new Database(path.join(dir, "xiryn.db"), { readonly: true })
      try {
        const agentCount = db.prepare("SELECT COUNT(*) AS n FROM agents").get() as {
          n: number
        }
        const threadCount = db.prepare("SELECT COUNT(*) AS n FROM threads").get() as {
          n: number
        }
        const messageCount = db.prepare("SELECT COUNT(*) AS n FROM messages").get() as {
          n: number
        }
        expect(agentCount.n).toBe(1)
        expect(threadCount.n).toBe(1)
        expect(messageCount.n).toBe(500)
      } finally {
        db.close()
      }

      const cli = spawnSync(
        process.execPath,
        [SEED_SCRIPT, "--data-dir", dir, "--count", "20"],
        { encoding: "utf8" }
      )
      expect(cli.status).toBe(0)
      expect(cli.stdout.trim()).toMatch(
        /^\/a\/bench-agent-[a-f0-9]+\/bench-thread-[a-f0-9]+$/
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it("exits non-zero with a clear message when xiryn.db is missing", () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-seed-missing-db-"))
    try {
      const cli = spawnSync(
        process.execPath,
        [SEED_SCRIPT, "--data-dir", emptyDir, "--count", "500"],
        { encoding: "utf8" }
      )
      expect(cli.status).not.toBe(0)
      expect(cli.stderr).toMatch(/Database not found/i)
      expect(cli.stderr).toContain("xiryn.db")
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true })
    }
  })
})

describe("Transcript message wrapper content-visibility", () => {
  it("puts data-message-id and transcript-message on each wrapper and enables content-visibility on long chats", () => {
    const shortHtml = renderToStaticMarkup(
      React.createElement(Transcript, {
        messages: [
          {
            id: "msg-u1",
            role: "user",
            parts: [{ type: "text", text: "Hello" }],
          },
          {
            id: "msg-a1",
            role: "assistant",
            parts: [{ type: "text", text: "Hi there" }],
          },
        ] as unknown as XirynMessage[],
        members: [
          { id: "bot-1", name: "Bench Bot", role: "Bench", glyph: "b", model: null },
        ],
        status: "ready",
        isSquad: false,
        empty: null,
      })
    )

    expect(shortHtml).toContain('data-message-id="msg-u1"')
    expect(shortHtml).toContain('data-message-id="msg-a1"')
    expect(shortHtml).not.toContain("transcript-long")
    const wrappers = shortHtml.match(/<div[^>]*data-message-id="[^"]+"[^>]*>/g) ?? []
    expect(wrappers).toHaveLength(2)
    for (const tag of wrappers) {
      expect(tag).toContain("transcript-message")
    }

    const longMessages = generateLongChatMessages(20) as unknown as XirynMessage[]
    const longHtml = renderToStaticMarkup(
      React.createElement(Transcript, {
        messages: longMessages,
        members: [
          { id: "bot-1", name: "Bench Bot", role: "Bench", glyph: "b", model: null },
        ],
        status: "ready",
        isSquad: false,
        empty: null,
      })
    )
    expect(longHtml).toContain("transcript-long")
    const longWrappers = longHtml.match(/<div[^>]*data-message-id="[^"]+"[^>]*>/g) ?? []
    expect(longWrappers).toHaveLength(20)
    for (const tag of longWrappers) {
      expect(tag).toContain("transcript-message")
    }

    const css = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8")
    expect(css).toMatch(
      /\.transcript-long\s+\.transcript-message\s*\{[^}]*content-visibility:\s*auto/s
    )
    expect(css).toMatch(
      /\.transcript-long\s+\.transcript-message\s*\{[^}]*contain-intrinsic-size:\s*auto\s+\d+px/s
    )
    expect(css).toMatch(
      /\.transcript-long\s+\.transcript-message:has\(\[role="toolbar"\]\)\s*\{[^}]*content-visibility:\s*visible[^}]*z-index:\s*20/s
    )
  })
})

describe("settleJumpCenter", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("re-centers across two animation frames and neighbour ResizeObserver updates, then disconnects", () => {
    vi.useFakeTimers()

    const rafQueue = new Map<number, FrameRequestCallback>()
    let nextRafId = 1
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextRafId++
      rafQueue.set(id, cb)
      return id
    })
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      rafQueue.delete(id)
    })

    const observed: Element[] = []
    let roCallback: ResizeObserverCallback | null = null
    let disconnected = false
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb
      }
      observe(target: Element) {
        observed.push(target)
      }
      unobserve() {}
      disconnect() {
        disconnected = true
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver)

    // Build a chain of 11 sibling elements with target in the middle (index 5)
    const nodes = Array.from({ length: 11 }, (_, i) => ({
      id: `msg-${i}`,
      isConnected: true,
      previousElementSibling: null as unknown,
      nextElementSibling: null as unknown,
      scrollIntoView: vi.fn(),
    }))
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].previousElementSibling = i > 0 ? nodes[i - 1] : null
      nodes[i].nextElementSibling = i < nodes.length - 1 ? nodes[i + 1] : null
    }
    const target = nodes[5]
    const stopScroll = vi.fn()

    const cleanup = settleJumpCenter(target as unknown as HTMLElement, stopScroll, 250)

    // Observes target + up to 4 previous + 4 next siblings (9 total)
    expect(observed).toHaveLength(9)
    expect(observed[0]).toBe(target)

    // Frame 1 re-centers and schedules frame 2
    const frame1Entries = [...rafQueue.entries()]
    expect(frame1Entries).toHaveLength(1)
    rafQueue.clear()
    frame1Entries[0][1](16)
    expect(stopScroll).toHaveBeenCalledTimes(1)
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1)
    expect(target.scrollIntoView).toHaveBeenLastCalledWith({
      behavior: "instant",
      block: "center",
    })

    // Frame 2 re-centers again after content-visibility heights settle
    const frame2Entries = [...rafQueue.entries()]
    expect(frame2Entries).toHaveLength(1)
    rafQueue.clear()
    frame2Entries[0][1](32)
    expect(stopScroll).toHaveBeenCalledTimes(2)
    expect(target.scrollIntoView).toHaveBeenCalledTimes(2)

    // Neighbour resize re-centers while within settle window
    expect(roCallback).not.toBeNull()
    roCallback!([], {} as ResizeObserver)
    expect(stopScroll).toHaveBeenCalledTimes(3)
    expect(target.scrollIntoView).toHaveBeenCalledTimes(3)

    // After settleMs, observer disconnects
    expect(disconnected).toBe(false)
    vi.advanceTimersByTime(250)
    expect(disconnected).toBe(true)

    // Cleanup is idempotent
    cleanup()
    expect(rafQueue.size).toBe(0)
  })

  it("skips re-centering once the target element is disconnected and cancels pending frames on cleanup", () => {
    const rafQueue = new Map<number, FrameRequestCallback>()
    let nextRafId = 1
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextRafId++
      rafQueue.set(id, cb)
      return id
    })
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      rafQueue.delete(id)
    })

    const target = {
      isConnected: false,
      previousElementSibling: null,
      nextElementSibling: null,
      scrollIntoView: vi.fn(),
    }
    const stopScroll = vi.fn()

    const cleanup = settleJumpCenter(target as unknown as HTMLElement, stopScroll)
    const [firstId, firstCb] = [...rafQueue.entries()][0]
    rafQueue.delete(firstId)
    firstCb(16)
    expect(stopScroll).not.toHaveBeenCalled()
    expect(target.scrollIntoView).not.toHaveBeenCalled()

    // Cleanup cancels the queued second frame
    expect(rafQueue.size).toBe(1)
    cleanup()
    expect(rafQueue.size).toBe(0)
  })
})

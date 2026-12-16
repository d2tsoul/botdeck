import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"
import { parseHarnessStreamLine } from "@/lib/harnesses/runner"
import {
  harnessTurnValues,
  parseClaudeUsage,
  sumHarnessUsage,
  type HarnessUsage,
} from "@/lib/harnesses/usage"

const root = path.resolve(import.meta.dirname, "..")

function openDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.join(root, "db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openDb>,
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  DATA_DIR: os.tmpdir(),
  DB_PATH: ":memory:",
}))

const { computeThreadContext, scaleBreakdown, CONTEXT_LIMIT } =
  await import("@/lib/agent/context")

beforeEach(() => {
  current.conn = openDb()
})
afterEach(() => {
  current.conn?.sqlite.close()
  current.conn = null
})

const MODEL = "claude-opus-5-5[1m]"

// The `result` line Claude Code printed at the end of a long, tool-heavy turn
const RECORDED_RESULT = {
  type: "result",
  subtype: "success",
  is_error: false,
  duration_ms: 241_337,
  num_turns: 38,
  result: "Done: the tests pass.",
  session_id: "4f7c1d2e-9a3b-4c5d-8e6f-0a1b2c3d4e5f",
  total_cost_usd: 0.4016,
  usage: {
    input_tokens: 14,
    cache_creation_input_tokens: 29_195,
    cache_read_input_tokens: 251_605,
    output_tokens: 5_886,
    service_tier: "standard",
    iterations: [
      {
        input_tokens: 6,
        cache_read_input_tokens: 20_000,
        cache_creation_input_tokens: 4_100,
        output_tokens: 2_000,
      },
      {
        input_tokens: 8,
        cache_read_input_tokens: 29_000,
        cache_creation_input_tokens: 3_498,
        output_tokens: 3_886,
      },
    ],
  },
  modelUsage: {
    "claude-haiku-5-5": { inputTokens: 900, outputTokens: 40, contextWindow: 200_000 },
    [MODEL]: {
      inputTokens: 14,
      outputTokens: 5_886,
      cacheReadInputTokens: 251_605,
      cacheCreationInputTokens: 29_195,
      costUSD: 0.4016,
      contextWindow: 1_000_000,
    },
  },
}

const line = (event: object) => JSON.stringify(event)

// A copy of `value` without `keys`
function omit<T extends object>(value: T, ...keys: string[]): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !keys.includes(key))
  ) as Partial<T>
}

function usageOf(event: object, model: string = MODEL): HarnessUsage | undefined {
  const [parsed] = parseHarnessStreamLine("claude", line(event), model)
  return parsed && "usage" in parsed ? parsed.usage : undefined
}

function seedThread() {
  const { db } = current.conn!
  const [agent] = db
    .insert(schema.agents)
    .values({ name: "Coder", role: "Engineer", model: `harness:claude/${MODEL}` })
    .returning()
    .all()
  const [thread] = db
    .insert(schema.threads)
    .values({ agentId: agent.id, title: "Work" })
    .returning()
    .all()
  db.insert(schema.messages)
    .values([
      {
        id: "m_user",
        threadId: thread.id,
        role: "user",
        parts: [{ type: "text", text: "Please fix the failing tests. ".repeat(20) }],
      },
      {
        id: "m_reply",
        threadId: thread.id,
        role: "assistant",
        parts: [{ type: "text", text: "Done: the tests pass." }],
      },
    ])
    .run()
  return { agentId: agent.id, threadId: thread.id }
}

describe("parseHarnessStreamLine reads Claude Code's usage", () => {
  it("adds usage to the recorded result and saves the brief's numbers", () => {
    const events = parseHarnessStreamLine("claude", line(RECORDED_RESULT), MODEL)
    expect(events).toEqual([
      {
        type: "result",
        text: "Done: the tests pass.",
        sessionId: RECORDED_RESULT.session_id,
        usage: {
          inputTokens: 14,
          outputTokens: 5_886,
          cacheReadTokens: 251_605,
          cacheCreationTokens: 29_195,
          costUsd: 0.4016,
          contextTokens: 32_506,
          contextWindow: 1_000_000,
        },
      },
    ])
    const values = harnessTurnValues(usageOf(RECORDED_RESULT))
    expect(values).toMatchObject({
      inputTokens: 280_814,
      cachedTokens: 251_605,
      outputTokens: 5_886,
      costMicros: 401_600,
      contextTokens: 32_506,
      contextWindow: 1_000_000,
    })
  })

  it("leaves a result without usage unchanged", () => {
    const bare = omit(RECORDED_RESULT, "usage", "total_cost_usd", "modelUsage")
    expect(parseHarnessStreamLine("claude", line(bare))).toEqual([
      { type: "result", text: "Done: the tests pass.", sessionId: bare.session_id },
    ])
  })

  it("keeps usage on a claude error result", () => {
    const events = parseHarnessStreamLine(
      "claude",
      line({ ...RECORDED_RESULT, subtype: "error_max_turns", is_error: true }),
      MODEL
    )
    expect(events).toEqual([
      {
        type: "error",
        message: "Done: the tests pass.",
        usage: expect.objectContaining({ contextTokens: 32_506, costUsd: 0.4016 }),
      },
    ])
  })

  it("never adds usage to agy events", () => {
    const agyResult = { ...RECORDED_RESULT, status: "success", subtype: undefined }
    expect(parseHarnessStreamLine("agy", line(agyResult))).toEqual([
      {
        type: "result",
        text: "Done: the tests pass.",
        sessionId: RECORDED_RESULT.session_id,
      },
    ])
  })

  it("falls back to the top-level usage when there are no iterations", () => {
    const flat = omit(RECORDED_RESULT.usage, "iterations")
    expect(usageOf({ ...RECORDED_RESULT, usage: flat })?.contextTokens).toBe(280_814)
    expect(
      usageOf({ ...RECORDED_RESULT, usage: { ...flat, iterations: [] } })?.contextTokens
    ).toBe(280_814)
  })

  it("takes the first context window when the model has no entry", () => {
    expect(usageOf(RECORDED_RESULT, "opus")?.contextWindow).toBe(200_000)
  })

  it("has no context window without modelUsage", () => {
    expect(usageOf(omit(RECORDED_RESULT, "modelUsage"))?.contextWindow).toBeNull()
  })
})

describe("sumHarnessUsage", () => {
  it("adds tokens and cost and keeps the last result's context", () => {
    const first = parseClaudeUsage(
      {
        usage: {
          input_tokens: 10,
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 20,
          output_tokens: 5,
        },
        total_cost_usd: 0.1,
        modelUsage: { a: { contextWindow: 200_000 } },
      },
      "a"
    )!
    const second = parseClaudeUsage({ usage: { input_tokens: 3, output_tokens: 4 } })!
    expect(sumHarnessUsage(sumHarnessUsage(null, first), second)).toEqual({
      inputTokens: 13,
      outputTokens: 9,
      cacheReadTokens: 100,
      cacheCreationTokens: 20,
      costUsd: 0.1,
      contextTokens: 3,
      contextWindow: null,
    })
  })

  it("saves zeros when a turn reported nothing", () => {
    expect(harnessTurnValues(null)).toMatchObject({
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      costMicros: 0,
      contextTokens: null,
      contextWindow: null,
    })
  })
})

describe("computeThreadContext with a reported context", () => {
  function insertTurn(
    threadId: string,
    agentId: string,
    usage: HarnessUsage | null,
    at: number
  ) {
    const values = omit(harnessTurnValues(usage), "costUsd")
    current
      .conn!.db.insert(schema.turns)
      .values({
        threadId,
        agentId,
        model: `harness:claude/${MODEL}`,
        status: "completed",
        createdAt: new Date(at),
        ...values,
      })
      .run()
  }

  it("uses the newest reported turn: real total and window, estimated breakdown", () => {
    const { agentId, threadId } = seedThread()
    const estimate = computeThreadContext(threadId, current.conn!.db)!
    expect(estimate.source).toBe("estimated")
    expect(estimate.estimatedBreakdown).toBeUndefined()

    const older = { ...usageOf(RECORDED_RESULT)!, contextTokens: 9, contextWindow: 7 }
    insertTurn(threadId, agentId, older, 1_000)
    insertTurn(threadId, agentId, usageOf(RECORDED_RESULT)!, 2_000)
    // A later turn that reported nothing doesn't hide the last real figure
    insertTurn(threadId, agentId, null, 3_000)

    const snapshot = computeThreadContext(threadId, current.conn!.db)!
    expect(snapshot).toMatchObject({
      total: 32_506,
      limit: 1_000_000,
      estimatedBreakdown: true,
      source: "reported",
      messageCount: estimate.messageCount,
    })
    const parts = Object.values(snapshot.breakdown)
    expect(parts.every(Number.isInteger)).toBe(true)
    expect(parts.reduce((a, b) => a + b, 0)).toBe(32_506)
  })

  it("falls back to the default limit when no window was reported", () => {
    const { agentId, threadId } = seedThread()
    insertTurn(
      threadId,
      agentId,
      { ...usageOf(RECORDED_RESULT)!, contextWindow: null },
      1
    )
    const snapshot = computeThreadContext(threadId, current.conn!.db)!
    expect(snapshot.limit).toBe(CONTEXT_LIMIT)
    expect(snapshot.limit).toBe(200_000)
    expect(snapshot.total).toBe(32_506)
  })
})

describe("scaleBreakdown", () => {
  it("gives the rounding remainder to the largest category", () => {
    const scaled = scaleBreakdown(
      { chat: 1, files: 1, tools: 1, system: 0, memory: 0 },
      10
    )
    expect(scaled).toEqual({ chat: 4, files: 3, tools: 3, system: 0, memory: 0 })
    // 166 + 417 + 83 + 250 + 83 = 999: the 2 left over go to files
    expect(
      scaleBreakdown({ chat: 2, files: 5, tools: 1, system: 3, memory: 1 }, 1_001)
    ).toEqual({ chat: 166, files: 419, tools: 83, system: 250, memory: 83 })
  })

  it("puts everything in chat when the estimate is empty", () => {
    expect(
      scaleBreakdown({ chat: 0, files: 0, tools: 0, system: 0, memory: 0 }, 500)
    ).toEqual({ chat: 500, files: 0, tools: 0, system: 0, memory: 0 })
  })
})

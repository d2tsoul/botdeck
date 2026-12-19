import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { asc, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { DB } from "@/db"
import * as schema from "@/db/schema"
import type { RunAgyStartedResult, ToolEnv } from "@/lib/agent/tools"
import type { XirynEvent } from "@/lib/events"
import type { HarnessTurnInput, HarnessTurnResult } from "@/lib/harnesses/runner"

const tempDir = await vi.hoisted(async () => {
  const [fsMod, osMod, pathMod] = await Promise.all([
    import("node:fs"),
    import("node:os"),
    import("node:path"),
  ])
  return fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), "ghost-run-agy-"))
})

function openTestDb(): { sqlite: Database.Database; db: DB } {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | { sqlite: Database.Database; db: DB },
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
  DATA_DIR: tempDir,
  DB_PATH: ":memory:",
}))

const {
  DEFAULT_RUN_AGY_MODEL,
  DEFAULT_RUN_AGY_MODEL_LABEL,
  SIGHT_TOOLS,
  agentTools,
  createRunAgyTool,
  isRemoteSshEnvironment,
  isRunAgyAvailable,
  resolveRunAgyCwd,
  resolveRunAgyModel,
  runAgyInputSchema,
} = await import("@/lib/agent/tools")
const { activeBackgroundAgyThreadIds, waitForBackgroundAgyRuns } =
  await import("@/lib/agent/run-agy")
const { buildInstructions } = await import("@/lib/agent/instructions")
const { stepStatusLabel, TOOL_STEP_LABELS } = await import("@/lib/agent/batch")
const { activeThreadIds } = await import("@/lib/agent/runtime")
const { subscribe } = await import("@/lib/events")
const { createWorker, getWorker, listWorkers, reconcileStaleWorkers } =
  await import("@/lib/workers")
const { getIssueById } = await import("@/lib/issues")
const { botWorkspaceDir } = await import("@/lib/agent/bot-workspace")

const toolCtx = { toolCallId: "tc_agy_1", messages: [], context: {} as never }

function seedAgent(name = "GeminiBot") {
  return current
    .conn!.db.insert(schema.agents)
    .values({ name, role: "Assistant", model: "google/gemini-2.5-pro" })
    .returning()
    .get()
}

function seedThread(agentId: string) {
  return current.conn!.db.insert(schema.threads).values({ agentId }).returning().get()
}

function makeDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const cleanEnv: Record<string, string | undefined> = { PATH: "/usr/bin:/bin" }

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(async () => {
  await waitForBackgroundAgyRuns()
  current.conn?.sqlite.close()
  current.conn = null
  fs.rmSync(path.join(tempDir, "bots"), { recursive: true, force: true })
  fs.rmSync(path.join(tempDir, "repo"), { recursive: true, force: true })
})

afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true })
})

describe("run_agy availability and prompt guidance", () => {
  it("detects local vs remote SSH environments", () => {
    expect(isRemoteSshEnvironment({})).toBe(false)
    expect(isRemoteSshEnvironment({ SSH_CONNECTION: "10.0.0.1 1234 10.0.0.2 22" })).toBe(
      true
    )
    expect(isRemoteSshEnvironment({ SSH_CLIENT: "10.0.0.1 1234 22" })).toBe(true)
    expect(isRemoteSshEnvironment({ SSH_TTY: "/dev/pts/0" })).toBe(true)
  })

  it("is available only when local (non-SSH) and agy binary is detected", () => {
    const found = () => "/usr/local/bin/agy"
    const missing = () => null

    expect(isRunAgyAvailable({ env: cleanEnv, findBinary: found })).toBe(true)
    expect(isRunAgyAvailable({ env: cleanEnv, findBinary: missing })).toBe(false)
    expect(
      isRunAgyAvailable({
        env: { ...cleanEnv, SSH_CONNECTION: "1.2.3.4 5555 5.6.7.8 22" },
        findBinary: found,
      })
    ).toBe(false)
    expect(
      isRunAgyAvailable({
        env: { ...cleanEnv, SSH_TTY: "/dev/pts/1" },
        findBinary: found,
      })
    ).toBe(false)
  })

  it("wires run_agy into agentTools only when enabled and excludes it from SIGHT_TOOLS", () => {
    const agent = seedAgent()
    const thread = seedThread(agent.id)
    const env: ToolEnv = { current: () => agent, threadId: thread.id }

    const withAgy = agentTools(env, { runAgy: true, database: current.conn!.db })
    const withoutAgy = agentTools(env, { runAgy: false, database: current.conn!.db })

    expect("run_agy" in withAgy).toBe(true)
    expect("run_agy" in withoutAgy).toBe(false)
    expect(SIGHT_TOOLS).not.toContain("run_agy")
    expect(TOOL_STEP_LABELS.run_agy).toBe("Starting Antigravity")
    expect(stepStatusLabel({ kind: "tool", name: "run_agy" })).toBe(
      "Starting Antigravity"
    )
  })

  it("adds a system prompt hint only when runAgy capability is enabled", () => {
    const agent = seedAgent()
    const enabled = buildInstructions(agent, {
      workstation: false,
      web: true,
      runAgy: true,
    })
    const disabled = buildInstructions(agent, {
      workstation: false,
      web: true,
      runAgy: false,
    })

    expect(enabled).toContain("run_agy")
    expect(enabled).toContain("Activity → Working")
    expect(disabled).not.toContain("run_agy")
  })
})

describe("run_agy argument validation and defaults", () => {
  it("validates input schema fields and rejects empty task", () => {
    expect(runAgyInputSchema.safeParse({ task: "   " }).success).toBe(false)
    expect(runAgyInputSchema.safeParse({ task: "" }).success).toBe(false)

    const valid = runAgyInputSchema.parse({
      task: "  Refactor auth middleware  ",
      cwd: "/tmp",
      model: DEFAULT_RUN_AGY_MODEL_LABEL,
    })
    expect(valid).toEqual({
      task: "Refactor auth middleware",
      cwd: "/tmp",
      model: "Gemini Neon (High)",
    })
  })

  it("normalizes model names and rejects flag injection", () => {
    expect(resolveRunAgyModel(undefined)).toBe(DEFAULT_RUN_AGY_MODEL)
    expect(resolveRunAgyModel("")).toBe(DEFAULT_RUN_AGY_MODEL)
    expect(resolveRunAgyModel("Gemini Neon (High)")).toBe("gemini-4-neon-high")
    expect(resolveRunAgyModel("  gemini neon (xhigh) ")).toBe("gemini-4-neon-xhigh")
    expect(resolveRunAgyModel("Gemini Carbon (Medium)")).toBe("gemini-4-carbon-medium")
    expect(resolveRunAgyModel("harness:agy/gemini-4-hydrogen-high")).toBe(
      "gemini-4-hydrogen-high"
    )
    expect(resolveRunAgyModel("gemini-4-neon-low")).toBe("gemini-4-neon-low")

    expect(() => resolveRunAgyModel("--dangerously-skip-permissions")).toThrow(
      /Invalid agy model/
    )
    expect(() => resolveRunAgyModel("bad model name")).toThrow(/Invalid agy model/)
  })

  it("resolves cwd to explicit dir, thread worker cwd, or bot workspace dir", () => {
    const database = current.conn!.db
    const agent = seedAgent()
    const thread = seedThread(agent.id)

    const repoDir = path.join(tempDir, "repo")
    fs.mkdirSync(repoDir, { recursive: true })

    // Explicit directory
    expect(
      resolveRunAgyCwd({
        cwd: repoDir,
        agentId: agent.id,
        threadId: thread.id,
        dataDir: tempDir,
        database,
      })
    ).toBe(path.resolve(repoDir))

    // Nonexistent explicit directory throws
    expect(() =>
      resolveRunAgyCwd({
        cwd: path.join(tempDir, "does-not-exist"),
        agentId: agent.id,
        threadId: thread.id,
        dataDir: tempDir,
        database,
      })
    ).toThrow(/Working directory does not exist/)

    // Default falls back to bot workspace directory and creates it
    const defaultResolved = resolveRunAgyCwd({
      agentId: agent.id,
      threadId: thread.id,
      dataDir: tempDir,
      database,
    })
    expect(defaultResolved).toBe(path.resolve(botWorkspaceDir(agent.id, tempDir)))
    expect(fs.statSync(defaultResolved).isDirectory()).toBe(true)

    // When invoked from a worker thread with its own cwd, inherits that cwd
    const existingWorker = createWorker(
      { agentId: agent.id, title: "Repo work", harness: "agy", cwd: repoDir },
      database
    )
    expect(
      resolveRunAgyCwd({
        agentId: agent.id,
        threadId: existingWorker.threadId,
        dataDir: tempDir,
        database,
      })
    ).toBe(path.resolve(repoDir))
  })
})

describe("run_agy background execution, worker tracking, and completion", () => {
  it("spawns agy in the background, tracks Activity → Working, and posts summary back on success", async () => {
    const database = current.conn!.db
    const agent = seedAgent("Apex")
    const originThread = seedThread(agent.id)
    const repoDir = path.join(tempDir, "repo")
    fs.mkdirSync(repoDir, { recursive: true })

    const events: XirynEvent[] = []
    const unsubscribe = subscribe((event) => events.push(event))

    const deferred = makeDeferred<HarnessTurnResult>()
    let capturedInput: HarnessTurnInput | null = null
    const mockRunHarness = vi.fn((input: HarnessTurnInput) => {
      capturedInput = input
      return deferred.promise
    })

    const { run_agy } = createRunAgyTool(
      { current: () => agent, threadId: originThread.id },
      {
        database,
        dataDir: tempDir,
        envVars: cleanEnv,
        findBinary: (harness) => (harness === "agy" ? "/mock/bin/agy" : null),
        runHarness: mockRunHarness,
      }
    )

    try {
      // Returns immediately without waiting for agy to finish
      const started = (await run_agy.execute!(
        {
          task: "Implement dark mode toggle\nEnsure tests pass.",
          cwd: repoDir,
          model: "Gemini Neon (High)",
        },
        toolCtx
      )) as RunAgyStartedResult

      expect(started).toMatchObject({
        status: "started",
        harness: "agy",
        model: "gemini-4-neon-high",
        cwd: path.resolve(repoDir),
        title: "Implement dark mode toggle",
      })
      expect(started.workerId).toBeTruthy()
      expect(started.workerThreadId).toBeTruthy()
      expect(started.issueIdentifier).toMatch(/^[A-Z]+-\d+$/)

      // Mocked harness received exact agy flags and never claude/ghost
      expect(mockRunHarness).toHaveBeenCalledTimes(1)
      expect(capturedInput).not.toBeNull()
      expect(capturedInput!.harness).toBe("agy")
      expect(capturedInput!.binaryPath).toBe("/mock/bin/agy")
      expect(capturedInput!.model).toBe("gemini-4-neon-high")
      expect(capturedInput!.cwd).toBe(path.resolve(repoDir))
      expect(capturedInput!.prompt).toBe("Implement dark mode toggle\nEnsure tests pass.")
      expect(capturedInput!.streamInput).toBe(false)

      // Worker is registered as "working" in Activity and protected from stale reconciliation
      const liveWorker = getWorker(started.workerId, database)
      expect(liveWorker?.status).toBe("working")
      expect(liveWorker?.harness).toBe("agy")
      expect(liveWorker?.cwd).toBe(path.resolve(repoDir))
      expect(activeBackgroundAgyThreadIds()).toContain(started.workerThreadId)
      expect(activeThreadIds()).toContain(started.workerThreadId)

      const staleReconciled = reconcileStaleWorkers(
        {
          activeThreadIds: new Set(activeThreadIds()),
          cutoffMs: Date.now() + 60_000,
        },
        database
      )
      expect(staleReconciled).toBe(0)
      expect(getWorker(started.workerId, database)?.status).toBe("working")

      // Session id and nested workflow/subagent tool events propagate to worker + Activity SSE
      const agySessionId = "11111111-2222-4333-8444-555555555555"
      capturedInput!.onSessionId?.(agySessionId)
      capturedInput!.onTool?.("run_workflow")

      const updatedWorker = getWorker(started.workerId, database)
      expect(updatedWorker?.externalSessionId).toBe(agySessionId)
      const workerThreadRow = database
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.id, started.workerThreadId))
        .get()
      expect(workerThreadRow?.externalSessionId).toBe(agySessionId)
      expect(workerThreadRow?.externalSessionHarness).toBe("agy")
      expect(
        events.some(
          (e) =>
            e.type === "worker-updated" &&
            e.workerId === started.workerId &&
            e.status === "working"
        )
      ).toBe(true)
      expect(
        events.some(
          (e) =>
            e.type === "session-activity" &&
            e.threadId === started.workerThreadId &&
            e.agentId === agent.id
        )
      ).toBe(true)

      // Complete the mocked agy run
      deferred.resolve({
        text: "Added dark mode toggle in `components/theme.tsx` and verified all tests pass.",
        sessionId: agySessionId,
        exitCode: 0,
        error: null,
        images: [],
        usage: null,
      })
      await waitForBackgroundAgyRuns()

      // Worker moved to finished, issue moved to in_review, thread id unregistered
      const finishedWorker = getWorker(started.workerId, database)
      expect(finishedWorker?.status).toBe("finished")
      expect(finishedWorker?.summary).toContain("Added dark mode toggle")
      expect(activeBackgroundAgyThreadIds()).not.toContain(started.workerThreadId)
      if (finishedWorker?.issueId) {
        expect(getIssueById(finishedWorker.issueId, database)?.status).toBe("in_review")
      }

      // Worker thread holds the task prompt and the agy reply
      const workerMsgs = database
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.threadId, started.workerThreadId))
        .orderBy(asc(schema.messages.createdAt))
        .all()
      expect(workerMsgs.map((m) => m.role)).toEqual(["user", "assistant"])
      expect(JSON.stringify(workerMsgs[1].parts)).toContain("Added dark mode toggle")

      // Originating thread received the completion summary message and turn-finished event
      const originMsgs = database
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.threadId, originThread.id))
        .all()
      expect(originMsgs).toHaveLength(1)
      expect(originMsgs[0].role).toBe("assistant")
      const originText = (originMsgs[0].parts as Array<{ text?: string }>)[0]?.text ?? ""
      expect(originText).toContain("Antigravity finished")
      expect(originText).toContain("Added dark mode toggle")

      const finishedEvent = events.find(
        (e) => e.type === "turn-finished" && e.threadId === originThread.id
      )
      expect(finishedEvent).toMatchObject({
        type: "turn-finished",
        threadId: originThread.id,
        name: "Apex",
        ok: true,
        model: "harness:agy/gemini-4-neon-high",
      })
      expect(
        events.some(
          (e) =>
            e.type === "worker-updated" &&
            e.workerId === started.workerId &&
            e.status === "finished"
        )
      ).toBe(true)
    } finally {
      unsubscribe()
    }
  })

  it("handles non-zero exit / failure cleanly and posts error back to originating thread", async () => {
    const database = current.conn!.db
    const agent = seedAgent("Apex")
    const originThread = seedThread(agent.id)

    const events: XirynEvent[] = []
    const unsubscribe = subscribe((event) => events.push(event))

    const mockRunHarness = vi.fn(async (): Promise<HarnessTurnResult> => ({
      text: "",
      sessionId: null,
      exitCode: 1,
      error: "agy quota exceeded",
      images: [],
      usage: null,
    }))

    const { run_agy } = createRunAgyTool(
      { current: () => agent, threadId: originThread.id },
      {
        database,
        dataDir: tempDir,
        envVars: cleanEnv,
        findBinary: (harness) => (harness === "agy" ? "/mock/bin/agy" : null),
        runHarness: mockRunHarness,
      }
    )

    try {
      const started = (await run_agy.execute!(
        { task: "Run failing build" },
        toolCtx
      )) as RunAgyStartedResult
      await waitForBackgroundAgyRuns()

      const failedWorker = getWorker(started.workerId, database)
      expect(failedWorker?.status).toBe("failed")
      expect(failedWorker?.summary).toContain("agy quota exceeded")
      expect(activeBackgroundAgyThreadIds()).not.toContain(started.workerThreadId)

      const originMsgs = database
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.threadId, originThread.id))
        .all()
      expect(originMsgs).toHaveLength(1)
      const originText = (originMsgs[0].parts as Array<{ text?: string }>)[0]?.text ?? ""
      expect(originText).toContain("Antigravity failed")
      expect(originText).toContain("agy quota exceeded")

      const finishedEvent = events.find(
        (e) => e.type === "turn-finished" && e.threadId === originThread.id
      )
      expect(finishedEvent).toMatchObject({
        type: "turn-finished",
        threadId: originThread.id,
        ok: false,
        error: "agy quota exceeded",
      })
    } finally {
      unsubscribe()
    }
  })

  it("handles thrown harness spawn exceptions cleanly without crashing", async () => {
    const database = current.conn!.db
    const agent = seedAgent("Apex")
    const originThread = seedThread(agent.id)

    const mockRunHarness = vi.fn(async (): Promise<HarnessTurnResult> => {
      throw new Error("spawn EACCES")
    })

    const { run_agy } = createRunAgyTool(
      { current: () => agent, threadId: originThread.id },
      {
        database,
        dataDir: tempDir,
        envVars: cleanEnv,
        findBinary: (harness) => (harness === "agy" ? "/mock/bin/agy" : null),
        runHarness: mockRunHarness,
      }
    )

    const started = (await run_agy.execute!(
      { task: "Check permissions" },
      toolCtx
    )) as RunAgyStartedResult
    await waitForBackgroundAgyRuns()

    const failedWorker = getWorker(started.workerId, database)
    expect(failedWorker?.status).toBe("failed")
    expect(failedWorker?.summary).toContain("spawn EACCES")
    expect(activeBackgroundAgyThreadIds()).not.toContain(started.workerThreadId)

    const originMsgs = database
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.threadId, originThread.id))
      .all()
    expect(originMsgs).toHaveLength(1)
    expect(JSON.stringify(originMsgs[0].parts)).toContain("spawn EACCES")
  })

  it("refuses to spawn inside remote SSH or when agy is missing without leaving orphan workers", async () => {
    const database = current.conn!.db
    const agent = seedAgent("Apex")
    const originThread = seedThread(agent.id)

    const sshTool = createRunAgyTool(
      { current: () => agent, threadId: originThread.id },
      {
        database,
        dataDir: tempDir,
        envVars: { SSH_CONNECTION: "10.0.0.1 2222 10.0.0.2 22" },
        findBinary: () => "/mock/bin/agy",
      }
    )
    await expect(
      sshTool.run_agy.execute!({ task: "Edit repo" }, toolCtx)
    ).rejects.toThrow(/remote SSH/i)

    const missingTool = createRunAgyTool(
      { current: () => agent, threadId: originThread.id },
      {
        database,
        dataDir: tempDir,
        envVars: cleanEnv,
        findBinary: () => null,
      }
    )
    await expect(
      missingTool.run_agy.execute!({ task: "Edit repo" }, toolCtx)
    ).rejects.toThrow(/isn't installed/i)

    expect(listWorkers({ agentId: agent.id }, database)).toHaveLength(0)
  })
})

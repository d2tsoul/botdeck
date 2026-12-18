import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import type { DB } from "@/db"
import * as schema from "@/db/schema"
import {
  cancelPendingDeliveriesForThread,
  cancelTurnDelivery,
  claimNextTurnDelivery,
  enqueueTurnDelivery,
  failTurnDelivery,
  getTurnDelivery,
  listPendingDeliveries,
  markDeliveryRunning,
  MAX_DELIVERY_ATTEMPTS,
  reconcileInterruptedDeliveries,
  recoverTurnDeliveries,
  settleTurnDelivery,
} from "@/lib/agent/deliveries"

const root = path.resolve(import.meta.dirname, "..")

function openTestDb(): { sqlite: Database.Database; db: DB } {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.join(root, "db/migrations") })
  return { sqlite, db }
}

function makePayload(
  id: string,
  text: string,
  channel: "web" | "telegram" = "web"
): schema.TurnDeliveryPayload {
  return {
    userMessage: {
      id,
      role: "user",
      parts: [{ type: "text", text }],
    },
    channel,
    href: channel === "web" ? `/threads/t-1` : null,
    requestedModel: "openai/gpt-5",
    effort: "medium",
  }
}

describe("turn deliveries queue & boot recovery", () => {
  let sqlite: Database.Database
  let db: DB

  beforeEach(() => {
    const conn = openTestDb()
    sqlite = conn.sqlite
    db = conn.db

    db.insert(schema.agents)
      .values({ id: "agent-1", name: "Nova", role: "Assistant" })
      .run()
    db.insert(schema.threads)
      .values([
        { id: "thread-1", agentId: "agent-1", title: "Thread 1" },
        { id: "thread-2", agentId: "agent-1", title: "Thread 2" },
      ])
      .run()
  })

  afterEach(() => {
    sqlite.close()
  })

  it("enqueues deliveries and enforces strict per-thread FIFO claiming", () => {
    const first = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "msg-1",
        payload: makePayload("msg-1", "first"),
      },
      db
    )
    const second = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "msg-2",
        payload: makePayload("msg-2", "second"),
      },
      db
    )
    const third = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "msg-3",
        payload: makePayload("msg-3", "third"),
      },
      db
    )
    const otherThread = enqueueTurnDelivery(
      {
        threadId: "thread-2",
        agentId: "agent-1",
        userMessageId: "msg-other",
        payload: makePayload("msg-other", "other", "telegram"),
      },
      db
    )

    // Force identical createdAt on thread-1 rows to verify rowid FIFO tie-breaking
    const sameTime = new Date(1_760_000_000_000)
    db.update(schema.turnDeliveries)
      .set({ createdAt: sameTime })
      .where(eq(schema.turnDeliveries.threadId, "thread-1"))
      .run()

    expect(first.status).toBe("queued")
    expect(first.attempts).toBe(0)
    expect(first.startedAt).toBeNull()
    expect(first.finishedAt).toBeNull()
    expect(first.payload).toEqual(makePayload("msg-1", "first"))

    expect(listPendingDeliveries("thread-1", db).map((d) => d.id)).toEqual([
      first.id,
      second.id,
      third.id,
    ])

    // Claim #1
    const claimed1 = claimNextTurnDelivery("thread-1", db)
    expect(claimed1?.id).toBe(first.id)
    expect(claimed1?.status).toBe("running")
    expect(claimed1?.attempts).toBe(1)
    expect(claimed1?.startedAt).toBeInstanceOf(Date)
    expect(claimed1?.error).toBeNull()

    // Second claim on thread-1 MUST return null while first is running
    expect(claimNextTurnDelivery("thread-1", db)).toBeNull()

    // Another thread is unaffected and can be claimed independently
    const claimedOther = claimNextTurnDelivery("thread-2", db)
    expect(claimedOther?.id).toBe(otherThread.id)
    expect(claimedOther?.status).toBe("running")

    // Settling #1 unlocks #2
    const settled1 = settleTurnDelivery(first.id, db)
    expect(settled1?.status).toBe("settled")
    expect(settled1?.finishedAt).toBeInstanceOf(Date)
    expect(settled1?.error).toBeNull()

    const claimed2 = claimNextTurnDelivery("thread-1", db)
    expect(claimed2?.id).toBe(second.id)
    expect(claimed2?.attempts).toBe(1)
    expect(claimNextTurnDelivery("thread-1", db)).toBeNull()

    // Failing #2 unlocks #3
    failTurnDelivery(second.id, "upstream timeout", db)

    const claimed3 = claimNextTurnDelivery("thread-1", db)
    expect(claimed3?.id).toBe(third.id)
    settleTurnDelivery(third.id, db)

    expect(claimNextTurnDelivery("thread-1", db)).toBeNull()
    expect(listPendingDeliveries("thread-1", db)).toEqual([])
  })

  it("markDeliveryRunning atomically transitions only queued rows", () => {
    const queued = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "msg-1",
        payload: makePayload("msg-1", "hello"),
      },
      db
    )

    const running = markDeliveryRunning(queued.id, db)
    expect(running?.status).toBe("running")
    expect(running?.attempts).toBe(1)
    expect(running?.startedAt).toBeInstanceOf(Date)

    // Already running -> not claimable
    expect(markDeliveryRunning(queued.id, db)).toBeNull()
    // Non-existent -> null
    expect(markDeliveryRunning("missing-id", db)).toBeNull()

    // Settled -> not claimable
    settleTurnDelivery(queued.id, db)
    expect(markDeliveryRunning(queued.id, db)).toBeNull()
  })

  it("truncates long errors and supports single and per-thread cancellation", () => {
    const d1 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m1",
        payload: makePayload("m1", "one"),
      },
      db
    )
    const d2 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m2",
        payload: makePayload("m2", "two"),
      },
      db
    )
    const d3 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m3",
        payload: makePayload("m3", "three"),
      },
      db
    )
    const d4 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m4",
        payload: makePayload("m4", "four"),
      },
      db
    )
    const other = enqueueTurnDelivery(
      {
        threadId: "thread-2",
        agentId: "agent-1",
        userMessageId: "m-other",
        payload: makePayload("m-other", "other"),
      },
      db
    )

    const longError = "x".repeat(2500)
    const failed = failTurnDelivery(d1.id, longError, db)
    expect(failed?.status).toBe("failed")
    expect(failed?.error?.length).toBe(2000)

    const cancelledSingle = cancelTurnDelivery(d2.id, "user stopped", db)
    expect(cancelledSingle?.status).toBe("cancelled")
    expect(cancelledSingle?.error).toBe("user stopped")
    expect(cancelledSingle?.finishedAt).toBeInstanceOf(Date)

    // Leave d3 running and d4 queued on thread-1
    markDeliveryRunning(d3.id, db)

    const cancelledCount = cancelPendingDeliveriesForThread(
      "thread-1",
      "thread cleared",
      db
    )
    expect(cancelledCount).toBe(2)

    expect(getTurnDelivery(d1.id, db)?.status).toBe("failed")
    expect(getTurnDelivery(d2.id, db)?.error).toBe("user stopped")
    expect(getTurnDelivery(d3.id, db)?.status).toBe("cancelled")
    expect(getTurnDelivery(d3.id, db)?.error).toBe("thread cleared")
    expect(getTurnDelivery(d4.id, db)?.status).toBe("cancelled")
    expect(getTurnDelivery(other.id, db)?.status).toBe("queued")
    expect(listPendingDeliveries(undefined, db).map((d) => d.id)).toEqual([other.id])
  })

  it("reconcileInterruptedDeliveries requeues running rows under limit and fails exhausted rows", () => {
    expect(MAX_DELIVERY_ATTEMPTS).toBe(3)

    const retryable = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m-retry",
        payload: makePayload("m-retry", "retry me"),
      },
      db
    )
    const exhausted = enqueueTurnDelivery(
      {
        threadId: "thread-2",
        agentId: "agent-1",
        userMessageId: "m-exhausted",
        payload: makePayload("m-exhausted", "too many crashes"),
      },
      db
    )
    const untouchedQueued = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m-queued",
        payload: makePayload("m-queued", "still waiting"),
      },
      db
    )

    // Simulate interrupted in-flight runs after crash
    db.update(schema.turnDeliveries)
      .set({ status: "running", attempts: 2, startedAt: new Date(1_760_000_000_000) })
      .where(eq(schema.turnDeliveries.id, retryable.id))
      .run()
    db.update(schema.turnDeliveries)
      .set({ status: "running", attempts: 3, startedAt: new Date(1_760_000_000_000) })
      .where(eq(schema.turnDeliveries.id, exhausted.id))
      .run()

    const result = reconcileInterruptedDeliveries(undefined, db)

    expect(result.requeued.map((d) => d.id)).toEqual([retryable.id])
    expect(result.requeued[0].status).toBe("queued")
    expect(result.requeued[0].startedAt).toBeNull()
    expect(result.requeued[0].attempts).toBe(2)
    expect(result.requeued[0].error).toBe(
      "Interrupted by server restart; queued for recovery"
    )

    expect(result.exhausted.map((d) => d.id)).toEqual([exhausted.id])
    expect(result.exhausted[0].status).toBe("failed")
    expect(result.exhausted[0].finishedAt).toBeInstanceOf(Date)
    expect(result.exhausted[0].error).toBe(
      "Exceeded max recovery attempts after server restart"
    )

    // Already-queued row was left untouched
    const stillQueued = getTurnDelivery(untouchedQueued.id, db)
    expect(stillQueued?.status).toBe("queued")
    expect(stillQueued?.error).toBeNull()
  })

  it("recoverTurnDeliveries replays recovered and queued rows in strict FIFO order per thread", async () => {
    const t0 = new Date(1_760_000_000_000)
    const t1 = new Date(1_760_000_001_000)
    const t2 = new Date(1_760_000_002_000)
    const t3 = new Date(1_760_000_003_000)

    const d1 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m1-interrupted",
        payload: makePayload("m1-interrupted", "interrupted first"),
      },
      db
    )
    const d2 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m2-queued",
        payload: makePayload("m2-queued", "queued second"),
      },
      db
    )
    const d3 = enqueueTurnDelivery(
      {
        threadId: "thread-2",
        agentId: "agent-1",
        userMessageId: "m3-exhausted",
        payload: makePayload("m3-exhausted", "crashed three times"),
      },
      db
    )
    const d4 = enqueueTurnDelivery(
      {
        threadId: "thread-2",
        agentId: "agent-1",
        userMessageId: "m4-after-exhausted",
        payload: makePayload("m4-after-exhausted", "unblocked after exhausted"),
      },
      db
    )

    // Assign deterministic timestamps and simulate interrupted rows
    db.update(schema.turnDeliveries)
      .set({ createdAt: t0, status: "running", attempts: 1, startedAt: t0 })
      .where(eq(schema.turnDeliveries.id, d1.id))
      .run()
    db.update(schema.turnDeliveries)
      .set({ createdAt: t1 })
      .where(eq(schema.turnDeliveries.id, d2.id))
      .run()
    db.update(schema.turnDeliveries)
      .set({ createdAt: t2, status: "running", attempts: 3, startedAt: t2 })
      .where(eq(schema.turnDeliveries.id, d3.id))
      .run()
    db.update(schema.turnDeliveries)
      .set({ createdAt: t3 })
      .where(eq(schema.turnDeliveries.id, d4.id))
      .run()

    const dispatchedOrder: string[] = []
    const attemptsSeen: Record<string, number> = {}

    const summary = await recoverTurnDeliveries(
      async (delivery) => {
        dispatchedOrder.push(delivery.userMessageId)
        attemptsSeen[delivery.userMessageId] = delivery.attempts
        // While running, no second delivery on the same thread may be claimed
        expect(claimNextTurnDelivery(delivery.threadId, db)).toBeNull()
      },
      { database: db }
    )

    expect(summary).toEqual({
      requeued: 1,
      exhausted: 1,
      dispatched: 3,
      failed: 0,
    })
    expect(dispatchedOrder).toEqual(["m1-interrupted", "m2-queued", "m4-after-exhausted"])
    expect(attemptsSeen).toEqual({
      "m1-interrupted": 2,
      "m2-queued": 1,
      "m4-after-exhausted": 1,
    })

    expect(getTurnDelivery(d1.id, db)?.status).toBe("settled")
    expect(getTurnDelivery(d2.id, db)?.status).toBe("settled")
    expect(getTurnDelivery(d3.id, db)?.status).toBe("failed")
    expect(getTurnDelivery(d4.id, db)?.status).toBe("settled")
    expect(listPendingDeliveries(undefined, db)).toEqual([])
  })

  it("recoverTurnDeliveries handles throwing dispatchers without blocking later items or clobbering settled rows", async () => {
    const d1 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m1-throws",
        payload: makePayload("m1-throws", "will throw"),
      },
      db
    )
    const d2 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m2-self-settled",
        payload: makePayload("m2-self-settled", "self settles"),
      },
      db
    )
    const d3 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m3-self-failed",
        payload: makePayload("m3-self-failed", "self fails without throwing"),
      },
      db
    )
    const d4 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m4-self-failed-and-throws",
        payload: makePayload("m4-self-failed-and-throws", "self fails then throws"),
      },
      db
    )
    const d5 = enqueueTurnDelivery(
      {
        threadId: "thread-1",
        agentId: "agent-1",
        userMessageId: "m5-succeeds",
        payload: makePayload("m5-succeeds", "final item succeeds"),
      },
      db
    )

    const seen: string[] = []
    let selfSettledFinishedAt: number | null = null

    const summary = await recoverTurnDeliveries(
      async (delivery) => {
        seen.push(delivery.userMessageId)
        if (delivery.id === d1.id) {
          throw new Error("provider crashed")
        }
        if (delivery.id === d2.id) {
          const settled = settleTurnDelivery(delivery.id, db)
          // Stamp an earlier finishedAt so we can verify recovery did NOT overwrite it
          const sentinel = new Date(1_700_000_000_000)
          db.update(schema.turnDeliveries)
            .set({ finishedAt: sentinel })
            .where(eq(schema.turnDeliveries.id, settled!.id))
            .run()
          selfSettledFinishedAt = sentinel.getTime()
          return
        }
        if (delivery.id === d3.id) {
          failTurnDelivery(delivery.id, "runtime hook failure", db)
          return
        }
        if (delivery.id === d4.id) {
          failTurnDelivery(delivery.id, "specific hook error", db)
          throw new Error("generic wrapper error")
        }
      },
      { database: db }
    )

    expect(seen).toEqual([
      "m1-throws",
      "m2-self-settled",
      "m3-self-failed",
      "m4-self-failed-and-throws",
      "m5-succeeds",
    ])
    expect(summary).toEqual({
      requeued: 0,
      exhausted: 0,
      dispatched: 2,
      failed: 3,
    })

    const r1 = getTurnDelivery(d1.id, db)
    expect(r1?.status).toBe("failed")
    expect(r1?.error).toBe("provider crashed")

    const r2 = getTurnDelivery(d2.id, db)
    expect(r2?.status).toBe("settled")
    expect(r2?.finishedAt?.getTime()).toBe(selfSettledFinishedAt)

    const r3 = getTurnDelivery(d3.id, db)
    expect(r3?.status).toBe("failed")
    expect(r3?.error).toBe("runtime hook failure")

    const r4 = getTurnDelivery(d4.id, db)
    expect(r4?.status).toBe("failed")
    expect(r4?.error).toBe("specific hook error")

    const r5 = getTurnDelivery(d5.id, db)
    expect(r5?.status).toBe("settled")
    expect(r5?.error).toBeNull()
  })
})

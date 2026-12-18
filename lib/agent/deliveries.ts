import { and, asc, eq, inArray, sql } from "drizzle-orm"

import { db, type DB } from "@/db"
import { turnDeliveries, type TurnDelivery, type TurnDeliveryPayload } from "@/db/schema"

export const MAX_DELIVERY_ATTEMPTS = 3

const MAX_ERROR_LENGTH = 2000
const REQUEUED_RECOVERY_ERROR = "Interrupted by server restart; queued for recovery"
const EXHAUSTED_RECOVERY_ERROR = "Exceeded max recovery attempts after server restart"

export type EnqueueTurnDeliveryInput = {
  threadId: string
  agentId?: string | null
  userMessageId: string
  payload: TurnDeliveryPayload
}

export type ReconcileInterruptedOptions = {
  maxAttempts?: number
}

export type ReconcileInterruptedResult = {
  requeued: TurnDelivery[]
  exhausted: TurnDelivery[]
}

export type RecoverTurnDeliveriesOptions = {
  maxAttempts?: number
  database?: DB
}

export type RecoverTurnDeliveriesResult = {
  requeued: number
  exhausted: number
  dispatched: number
  failed: number
}

function truncateError(error: string): string {
  return error.length > MAX_ERROR_LENGTH ? error.slice(0, MAX_ERROR_LENGTH) : error
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name || "Unknown error"
  }
  if (typeof error === "string") {
    return error || "Unknown error"
  }
  try {
    return JSON.stringify(error) ?? String(error)
  } catch {
    return String(error)
  }
}

export function getTurnDelivery(
  deliveryId: string,
  database: DB = db
): TurnDelivery | null {
  return (
    database
      .select()
      .from(turnDeliveries)
      .where(eq(turnDeliveries.id, deliveryId))
      .get() ?? null
  )
}

export function enqueueTurnDelivery(
  input: EnqueueTurnDeliveryInput,
  database: DB = db
): TurnDelivery {
  return database
    .insert(turnDeliveries)
    .values({
      threadId: input.threadId,
      agentId: input.agentId ?? null,
      userMessageId: input.userMessageId,
      payload: input.payload,
      status: "queued",
    })
    .returning()
    .get()
}

export function markDeliveryRunning(
  deliveryId: string,
  database: DB = db
): TurnDelivery | null {
  return (
    database
      .update(turnDeliveries)
      .set({
        status: "running",
        attempts: sql`${turnDeliveries.attempts} + 1`,
        startedAt: new Date(),
        finishedAt: null,
        error: null,
      })
      .where(and(eq(turnDeliveries.id, deliveryId), eq(turnDeliveries.status, "queued")))
      .returning()
      .get() ?? null
  )
}

export function claimNextTurnDelivery(
  threadId: string,
  database: DB = db
): TurnDelivery | null {
  return database.transaction((tx) => {
    const running = tx
      .select({ id: turnDeliveries.id })
      .from(turnDeliveries)
      .where(
        and(eq(turnDeliveries.threadId, threadId), eq(turnDeliveries.status, "running"))
      )
      .limit(1)
      .get()
    if (running) return null

    const next = tx
      .select({ id: turnDeliveries.id })
      .from(turnDeliveries)
      .where(
        and(eq(turnDeliveries.threadId, threadId), eq(turnDeliveries.status, "queued"))
      )
      .orderBy(asc(turnDeliveries.createdAt), asc(sql`rowid`))
      .limit(1)
      .get()
    if (!next) return null

    return (
      tx
        .update(turnDeliveries)
        .set({
          status: "running",
          attempts: sql`${turnDeliveries.attempts} + 1`,
          startedAt: new Date(),
          finishedAt: null,
          error: null,
        })
        .where(and(eq(turnDeliveries.id, next.id), eq(turnDeliveries.status, "queued")))
        .returning()
        .get() ?? null
    )
  })
}

export function settleTurnDelivery(
  deliveryId: string,
  database: DB = db
): TurnDelivery | null {
  return (
    database
      .update(turnDeliveries)
      .set({
        status: "settled",
        finishedAt: new Date(),
        error: null,
      })
      .where(eq(turnDeliveries.id, deliveryId))
      .returning()
      .get() ?? null
  )
}

export function failTurnDelivery(
  deliveryId: string,
  error: string,
  database: DB = db
): TurnDelivery | null {
  return (
    database
      .update(turnDeliveries)
      .set({
        status: "failed",
        finishedAt: new Date(),
        error: truncateError(error),
      })
      .where(eq(turnDeliveries.id, deliveryId))
      .returning()
      .get() ?? null
  )
}

export function cancelTurnDelivery(
  deliveryId: string,
  reason?: string,
  database: DB = db
): TurnDelivery | null {
  return (
    database
      .update(turnDeliveries)
      .set({
        status: "cancelled",
        finishedAt: new Date(),
        error: reason === undefined ? null : truncateError(reason),
      })
      .where(eq(turnDeliveries.id, deliveryId))
      .returning()
      .get() ?? null
  )
}

export function cancelPendingDeliveriesForThread(
  threadId: string,
  reason?: string,
  database: DB = db
): number {
  const result = database
    .update(turnDeliveries)
    .set({
      status: "cancelled",
      finishedAt: new Date(),
      error: reason === undefined ? null : truncateError(reason),
    })
    .where(
      and(
        eq(turnDeliveries.threadId, threadId),
        inArray(turnDeliveries.status, ["queued", "running"])
      )
    )
    .run()
  return result.changes
}

export function listPendingDeliveries(
  threadId?: string,
  database: DB = db
): TurnDelivery[] {
  const pendingStatus = inArray(turnDeliveries.status, ["queued", "running"])
  const where =
    threadId !== undefined
      ? and(eq(turnDeliveries.threadId, threadId), pendingStatus)
      : pendingStatus
  return database
    .select()
    .from(turnDeliveries)
    .where(where)
    .orderBy(asc(turnDeliveries.createdAt), asc(sql`rowid`))
    .all()
}

export function reconcileInterruptedDeliveries(
  options?: ReconcileInterruptedOptions,
  database: DB = db
): ReconcileInterruptedResult {
  const maxAttempts = options?.maxAttempts ?? MAX_DELIVERY_ATTEMPTS

  return database.transaction((tx) => {
    const stuck = tx
      .select()
      .from(turnDeliveries)
      .where(eq(turnDeliveries.status, "running"))
      .orderBy(asc(turnDeliveries.createdAt), asc(sql`rowid`))
      .all()

    const requeued: TurnDelivery[] = []
    const exhausted: TurnDelivery[] = []

    for (const row of stuck) {
      if (row.attempts >= maxAttempts) {
        const updated = tx
          .update(turnDeliveries)
          .set({
            status: "failed",
            finishedAt: new Date(),
            error: EXHAUSTED_RECOVERY_ERROR,
          })
          .where(and(eq(turnDeliveries.id, row.id), eq(turnDeliveries.status, "running")))
          .returning()
          .get()
        if (updated) exhausted.push(updated)
      } else {
        const updated = tx
          .update(turnDeliveries)
          .set({
            status: "queued",
            startedAt: null,
            finishedAt: null,
            error: REQUEUED_RECOVERY_ERROR,
          })
          .where(and(eq(turnDeliveries.id, row.id), eq(turnDeliveries.status, "running")))
          .returning()
          .get()
        if (updated) requeued.push(updated)
      }
    }

    return { requeued, exhausted }
  })
}

export async function recoverTurnDeliveries(
  dispatch: (delivery: TurnDelivery) => Promise<void>,
  options?: RecoverTurnDeliveriesOptions
): Promise<RecoverTurnDeliveriesResult> {
  const database = options?.database ?? db
  const { requeued, exhausted } = reconcileInterruptedDeliveries(
    { maxAttempts: options?.maxAttempts },
    database
  )

  const queuedRows = database
    .select({ threadId: turnDeliveries.threadId })
    .from(turnDeliveries)
    .where(eq(turnDeliveries.status, "queued"))
    .orderBy(asc(turnDeliveries.createdAt), asc(sql`rowid`))
    .all()

  const threadIds: string[] = []
  const seen = new Set<string>()
  for (const row of queuedRows) {
    if (!seen.has(row.threadId)) {
      seen.add(row.threadId)
      threadIds.push(row.threadId)
    }
  }

  let dispatched = 0
  let failed = 0

  for (const threadId of threadIds) {
    while (true) {
      const delivery = claimNextTurnDelivery(threadId, database)
      if (!delivery) break

      try {
        await dispatch(delivery)
        const current = getTurnDelivery(delivery.id, database)
        if (current?.status === "running") {
          settleTurnDelivery(delivery.id, database)
          dispatched += 1
        } else if (current?.status === "failed") {
          failed += 1
        } else {
          dispatched += 1
        }
      } catch (error) {
        failed += 1
        const current = getTurnDelivery(delivery.id, database)
        if (current?.status === "running") {
          failTurnDelivery(delivery.id, formatError(error), database)
        }
      }
    }
  }

  return {
    requeued: requeued.length,
    exhausted: exhausted.length,
    dispatched,
    failed,
  }
}

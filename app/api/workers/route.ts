import { and, eq, isNotNull } from "drizzle-orm"
import { nanoid } from "nanoid"
import { z } from "zod"

import { db } from "@/db"
import { threads, workerSessions } from "@/db/schema"
import { activeThreadIds, startTurn } from "@/lib/agent/runtime"
import {
  isValidConversationId,
  listActiveAgySessions,
  type LiveSession,
} from "@/lib/harnesses/agy-sessions"
import { detectActiveSessions, type DetectedSession } from "@/lib/harnesses/detect"
import {
  createWorker,
  createWorkerSchema,
  finishWorker,
  formatZodError,
  listWorkers,
  reconcileStaleWorkers,
  WORKER_SOURCES,
  WORKER_STATUSES,
  WorkerInputError,
} from "@/lib/workers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Rows last touched before boot were orphaned by a restart; others get a grace
// period so a just-spawned worker isn't failed before its turn registers
const SERVER_BOOT_AT = Date.now()
const STALE_IDLE_MS = 30_000

const spawnSchema = createWorkerSchema.extend({
  start: z.boolean().optional(),
  prompt: z.string().trim().max(100_000).optional(),
})

const querySchema = z.object({
  agentId: z.string().min(1).optional(),
  issueId: z.string().min(1).optional(),
  status: z.enum(WORKER_STATUSES).optional(),
  source: z.enum(WORKER_SOURCES).optional(),
})

function findLiveAgySessions(
  filter: z.infer<typeof querySchema>,
  activeThreads: ReadonlySet<string>,
  detectedSessions: readonly DetectedSession[]
): LiveSession[] {
  if (filter.source === "orchestrator") return []
  if (filter.status && filter.status !== "working") return []

  const parentIds = new Set<string>()
  const activeParents = new Set<string>()

  for (const session of detectedSessions) {
    if (
      session.harness === "agy" &&
      session.status === "active" &&
      isValidConversationId(session.id)
    ) {
      const normalized = session.id.toLowerCase()
      activeParents.add(normalized)
      if (!filter.agentId && !filter.issueId) parentIds.add(normalized)
    }
  }

  if (!filter.issueId) {
    const threadConds = [
      eq(threads.externalSessionHarness, "agy"),
      isNotNull(threads.externalSessionId),
    ]
    if (filter.agentId) threadConds.push(eq(threads.agentId, filter.agentId))
    for (const row of db
      .select({ id: threads.id, externalSessionId: threads.externalSessionId })
      .from(threads)
      .where(and(...threadConds))
      .all()) {
      if (!isValidConversationId(row.externalSessionId)) continue
      const normalized = row.externalSessionId.toLowerCase()
      parentIds.add(normalized)
      if (activeThreads.has(row.id)) activeParents.add(normalized)
    }
  }

  const workerConds = [
    eq(workerSessions.harness, "agy"),
    isNotNull(workerSessions.externalSessionId),
  ]
  if (filter.agentId) workerConds.push(eq(workerSessions.agentId, filter.agentId))
  if (filter.issueId) workerConds.push(eq(workerSessions.issueId, filter.issueId))
  if (filter.source) workerConds.push(eq(workerSessions.source, filter.source))

  for (const row of db
    .select({
      threadId: workerSessions.threadId,
      externalSessionId: workerSessions.externalSessionId,
    })
    .from(workerSessions)
    .where(and(...workerConds))
    .all()) {
    if (!isValidConversationId(row.externalSessionId)) continue
    const normalized = row.externalSessionId.toLowerCase()
    parentIds.add(normalized)
    if (activeThreads.has(row.threadId)) activeParents.add(normalized)
  }

  if (parentIds.size === 0 || activeParents.size === 0) return []
  return listActiveAgySessions({
    parentSessionIds: [...parentIds],
    activeParentSessionIds: activeParents,
  })
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const parsed = querySchema.safeParse({
    agentId: searchParams.get("agentId") || undefined,
    issueId: searchParams.get("issueId") || undefined,
    status: searchParams.get("status") || undefined,
    source: searchParams.get("source") ?? undefined,
  })
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  const activeThreads = new Set(activeThreadIds())
  reconcileStaleWorkers({
    activeThreadIds: activeThreads,
    cutoffMs: Math.max(SERVER_BOOT_AT, Date.now() - STALE_IDLE_MS),
  })
  const workers = listWorkers(parsed.data)
  const detectedSessions = await detectActiveSessions().catch(() => [])
  const liveSessions = findLiveAgySessions(parsed.data, activeThreads, detectedSessions)
  return Response.json({
    workers,
    // Lost orchestrator workers sit with the finished ones until they report again
    working: workers.filter((w) => w.status === "working" && !w.lost),
    finished: workers.filter((w) => w.status !== "working" || w.lost),
    detectedSessions,
    liveSessions,
  })
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = spawnSchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }
  const { start, prompt, ...input } = parsed.data
  // Ghost only records orchestrator workers; it never runs them
  if (input.source === "orchestrator" && (start || prompt !== undefined)) {
    return Response.json(
      {
        error:
          "Orchestrator workers run outside Ghost, so start and prompt are not allowed.",
      },
      { status: 400 }
    )
  }

  let worker
  try {
    worker = createWorker(input)
  } catch (error) {
    if (error instanceof WorkerInputError) {
      return Response.json({ error: error.message }, { status: 400 })
    }
    throw error
  }

  if (start) {
    try {
      await startTurn({
        threadId: worker.threadId,
        agentId: worker.agentId,
        message: {
          id: nanoid(),
          role: "user",
          parts: [{ type: "text", text: prompt || worker.title }],
        },
      })
    } catch (error) {
      // Never leave a phantom "working" worker whose turn never ran
      const message = error instanceof Error ? error.message : String(error)
      const failed = finishWorker(worker.id, { status: "failed", summary: message })
      return Response.json({ error: message, worker: failed }, { status: 502 })
    }
  }

  return Response.json({ worker }, { status: 201 })
}

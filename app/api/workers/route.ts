import { nanoid } from "nanoid"
import { z } from "zod"

import { activeThreadIds, startTurn } from "@/lib/agent/runtime"
import { detectActiveSessions } from "@/lib/harnesses/detect"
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

  reconcileStaleWorkers({
    activeThreadIds: new Set(activeThreadIds()),
    cutoffMs: Math.max(SERVER_BOOT_AT, Date.now() - STALE_IDLE_MS),
  })
  const workers = listWorkers(parsed.data)
  const detectedSessions = await detectActiveSessions().catch(() => [])
  return Response.json({
    workers,
    // Lost orchestrator workers sit with the finished ones until they report again
    working: workers.filter((w) => w.status === "working" && !w.lost),
    finished: workers.filter((w) => w.status !== "working" || w.lost),
    detectedSessions,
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

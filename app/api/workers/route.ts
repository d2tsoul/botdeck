import { z } from "zod"

import { detectActiveSessions } from "@/lib/harnesses/detect"
import {
  createWorker,
  createWorkerSchema,
  formatZodError,
  listWorkers,
  WORKER_STATUSES,
  WorkerInputError,
} from "@/lib/workers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const querySchema = z.object({
  agentId: z.string().min(1).optional(),
  issueId: z.string().min(1).optional(),
  status: z.enum(WORKER_STATUSES).optional(),
})

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const parsed = querySchema.safeParse({
    agentId: searchParams.get("agentId") || undefined,
    issueId: searchParams.get("issueId") || undefined,
    status: searchParams.get("status") || undefined,
  })
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  const workers = listWorkers(parsed.data)
  const detectedSessions = await detectActiveSessions().catch(() => [])
  return Response.json({
    workers,
    working: workers.filter((w) => w.status === "working"),
    finished: workers.filter((w) => w.status !== "working"),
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

  const parsed = createWorkerSchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  try {
    return Response.json({ worker: createWorker(parsed.data) }, { status: 201 })
  } catch (error) {
    if (error instanceof WorkerInputError) {
      return Response.json({ error: error.message }, { status: 400 })
    }
    throw error
  }
}

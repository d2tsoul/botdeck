import { stopRun } from "@/lib/agent/runtime"
import {
  deleteWorker,
  formatZodError,
  getWorker,
  updateWorker,
  updateWorkerSchema,
} from "@/lib/workers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ id: string }> }

const notFound = () => Response.json({ error: "Worker not found." }, { status: 404 })

export async function GET(_: Request, ctx: Ctx) {
  const worker = getWorker((await ctx.params).id)
  return worker ? Response.json({ worker }) : notFound()
}

export async function PATCH(request: Request, ctx: Ctx) {
  const { id } = await ctx.params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = updateWorkerSchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  const existing = getWorker(id)
  if (!existing) return notFound()
  // Ending a worker kills its live run too, not just the row
  if (parsed.data.status === "finished" || parsed.data.status === "failed") {
    stopRun(existing.threadId)
  }
  const worker = updateWorker(id, parsed.data)
  return worker ? Response.json({ worker }) : notFound()
}

export async function DELETE(_: Request, ctx: Ctx) {
  const existing = getWorker((await ctx.params).id)
  if (!existing) return notFound()
  stopRun(existing.threadId)
  return deleteWorker(existing.id) ? Response.json({ deleted: true }) : notFound()
}

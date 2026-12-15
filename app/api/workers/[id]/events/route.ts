import { appendWorkerEvents, formatZodError, workerEventsSchema } from "@/lib/workers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ id: string }> }

// The orchestrator streams a worker's Claude/agy stream-json output here
export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = workerEventsSchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  const result = appendWorkerEvents(id, parsed.data)
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json({ worker: result.worker, saved: result.saved })
}

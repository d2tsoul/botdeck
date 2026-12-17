import { z } from "zod"

import { computeThreadContext } from "@/lib/agent/context"
import { compactThread, TurnError } from "@/lib/agent/runtime"
import { EFFORT_LEVELS } from "@/lib/harnesses/models"

const compactBodySchema = z.object({
  effort: z.enum(EFFORT_LEVELS).optional(),
})

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ threadId: string }> }
) {
  const { threadId } = await ctx.params
  const snapshot = computeThreadContext(threadId)
  if (!snapshot) {
    return Response.json({ error: "Thread not found." }, { status: 404 })
  }
  return Response.json(snapshot, {
    headers: { "Cache-Control": "no-store" },
  })
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ threadId: string }> }
) {
  const { threadId } = await ctx.params
  const rawBody = await request.json().catch(() => null)
  const parsed = rawBody ? compactBodySchema.safeParse(rawBody) : null
  const effort = parsed?.success ? parsed.data.effort : undefined
  try {
    const result = await compactThread(threadId, effort ? { effort } : undefined)
    if (!result) {
      return Response.json({ error: "Thread not found." }, { status: 404 })
    }
    return Response.json(result, {
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    if (error instanceof TurnError) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    const message = error instanceof Error ? error.message : "Could not compact context."
    return Response.json({ error: message }, { status: 500 })
  }
}

import { computeThreadContext } from "@/lib/agent/context"
import { compactThread, TurnError } from "@/lib/agent/runtime"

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
  _request: Request,
  ctx: { params: Promise<{ threadId: string }> }
) {
  const { threadId } = await ctx.params
  try {
    const result = await compactThread(threadId)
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

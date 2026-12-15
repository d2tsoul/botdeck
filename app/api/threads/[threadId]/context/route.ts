import { compactThreadContext, computeThreadContext } from "@/lib/agent/context"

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
  const result = compactThreadContext(threadId)
  if (!result) {
    return Response.json({ error: "Thread not found." }, { status: 404 })
  }
  return Response.json(result, {
    headers: { "Cache-Control": "no-store" },
  })
}

import { z } from "zod"

import { HISTORY_SEARCH_MAX_LIMIT, historySearch } from "@/lib/agent/history"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const searchQuerySchema = z.object({
  q: z.string().trim().min(1, "Query is required.").max(500),
  threadId: z.string().trim().min(1).optional(),
  agentId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(HISTORY_SEARCH_MAX_LIMIT).optional(),
})

const searchBodySchema = z
  .object({
    query: z.string().trim().min(1).max(500).optional(),
    q: z.string().trim().min(1).max(500).optional(),
    threadId: z.string().trim().min(1).nullish(),
    agentId: z.string().trim().min(1).nullish(),
    limit: z.number().int().min(1).max(HISTORY_SEARCH_MAX_LIMIT).optional(),
  })
  .refine((data) => Boolean(data.query ?? data.q), {
    message: "Query is required.",
    path: ["query"],
  })

function formatZodError(error: z.ZodError): string {
  return (
    error.issues
      .map((issue) =>
        issue.path.length > 0
          ? `${issue.path.join(".")}: ${issue.message}`
          : issue.message
      )
      .join("; ") || "Invalid request."
  )
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const parsed = searchQuerySchema.safeParse({
    q: searchParams.get("q") ?? searchParams.get("query") ?? undefined,
    threadId: searchParams.get("threadId") || undefined,
    agentId: searchParams.get("agentId") || undefined,
    limit: searchParams.get("limit") || undefined,
  })
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  const results = historySearch({
    query: parsed.data.q,
    threadId: parsed.data.threadId,
    agentId: parsed.data.agentId,
    limit: parsed.data.limit,
  })
  return Response.json({ results })
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = searchBodySchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  const results = historySearch({
    query: (parsed.data.query ?? parsed.data.q)!,
    threadId: parsed.data.threadId,
    agentId: parsed.data.agentId,
    limit: parsed.data.limit,
  })
  return Response.json({ results })
}

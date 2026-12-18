import { z } from "zod"

import {
  HISTORY_READ_MAX_CHARS,
  HISTORY_READ_MAX_LIMIT,
  HISTORY_READ_MAX_WINDOW,
  historyRead,
} from "@/lib/agent/history"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const readQuerySchema = z.object({
  threadId: z.string().trim().min(1, "threadId is required."),
  aroundMessageId: z.string().trim().min(1).optional(),
  before: z.coerce.number().int().min(0).max(HISTORY_READ_MAX_WINDOW).optional(),
  after: z.coerce.number().int().min(0).max(HISTORY_READ_MAX_WINDOW).optional(),
  limit: z.coerce.number().int().min(1).max(HISTORY_READ_MAX_LIMIT).optional(),
  offset: z.coerce.number().int().optional(),
  maxChars: z.coerce.number().int().min(1).max(HISTORY_READ_MAX_CHARS).optional(),
})

const readBodySchema = z.object({
  threadId: z.string().trim().min(1, "threadId is required."),
  aroundMessageId: z.string().trim().min(1).nullish(),
  before: z.number().int().min(0).max(HISTORY_READ_MAX_WINDOW).optional(),
  after: z.number().int().min(0).max(HISTORY_READ_MAX_WINDOW).optional(),
  limit: z.number().int().min(1).max(HISTORY_READ_MAX_LIMIT).optional(),
  offset: z.number().int().optional(),
  maxChars: z.number().int().min(1).max(HISTORY_READ_MAX_CHARS).optional(),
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
  const parsed = readQuerySchema.safeParse({
    threadId: searchParams.get("threadId") ?? undefined,
    aroundMessageId: searchParams.get("aroundMessageId") || undefined,
    before: searchParams.get("before") || undefined,
    after: searchParams.get("after") || undefined,
    limit: searchParams.get("limit") || undefined,
    offset: searchParams.get("offset") || undefined,
    maxChars: searchParams.get("maxChars") || undefined,
  })
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  return Response.json(historyRead(parsed.data))
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = readBodySchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  return Response.json(historyRead(parsed.data))
}

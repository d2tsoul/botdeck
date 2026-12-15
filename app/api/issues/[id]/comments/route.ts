import type { z } from "zod"

import {
  addIssueComment,
  createCommentSchema,
  emitIssueChanged,
  getIssueById,
  listIssueComments,
  type CommentAuthorType,
} from "@/lib/issues"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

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

function isForeignKeyError(error: unknown): boolean {
  const check = (err: unknown): boolean =>
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "SQLITE_CONSTRAINT_FOREIGNKEY"
  if (check(error)) return true
  if (typeof error === "object" && error !== null && "cause" in error) {
    return check((error as { cause?: unknown }).cause)
  }
  return false
}

export async function GET(_: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!getIssueById(id)) {
    return Response.json({ error: "Issue not found." }, { status: 404 })
  }
  return Response.json({ comments: listIssueComments(id) })
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = createCommentSchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  const issue = getIssueById(id)
  if (!issue) {
    return Response.json({ error: "Issue not found." }, { status: 404 })
  }

  // proxy.ts only lets an Authorization header through with a valid local API
  // token, so its presence means a script (the orchestrator); browsers use a cookie
  const fromScript = request.headers.has("authorization")
  const authorType: CommentAuthorType = !fromScript
    ? "user"
    : parsed.data.agentId
      ? "agent"
      : "orchestrator"

  try {
    const comment = addIssueComment(id, parsed.data, authorType)
    if (!comment) {
      return Response.json({ error: "Issue not found." }, { status: 404 })
    }
    emitIssueChanged(issue, "updated")
    return Response.json({ comment }, { status: 201 })
  } catch (error) {
    if (isForeignKeyError(error)) {
      return Response.json({ error: "Agent does not exist." }, { status: 400 })
    }
    throw error
  }
}

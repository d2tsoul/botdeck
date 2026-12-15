import type { z } from "zod"

import {
  deleteIssue,
  emitIssueChanged,
  getIssueById,
  IssueLinkError,
  updateIssue,
  updateIssueSchema,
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
  const issue = getIssueById(id)
  if (!issue) {
    return Response.json({ error: "Issue not found." }, { status: 404 })
  }
  return Response.json({ issue })
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = updateIssueSchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  try {
    const issue = updateIssue(id, parsed.data)
    if (!issue) {
      return Response.json({ error: "Issue not found." }, { status: 404 })
    }
    emitIssueChanged(issue, "updated")
    return Response.json({ issue })
  } catch (error) {
    if (error instanceof IssueLinkError) {
      return Response.json({ error: error.message }, { status: 400 })
    }
    if (isForeignKeyError(error)) {
      return Response.json({ error: "Assigned agent does not exist." }, { status: 400 })
    }
    throw error
  }
}

export async function DELETE(_: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const deleted = deleteIssue(id)
  if (!deleted) {
    return Response.json({ error: "Issue not found." }, { status: 404 })
  }
  return Response.json({ deleted: true })
}

import { z } from "zod"

import { emit } from "@/lib/events"
import {
  countIssuesByStatus,
  createIssue,
  createIssueSchema,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  listIssues,
  type IssueFilter,
} from "@/lib/issues"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const querySchema = z.object({
  status: z.enum(ISSUE_STATUSES).optional(),
  priority: z.enum(ISSUE_PRIORITIES).optional(),
  agentId: z.string().min(1).optional(),
  q: z.string().optional(),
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

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const parsed = querySchema.safeParse({
    status: searchParams.get("status") || undefined,
    priority: searchParams.get("priority") || undefined,
    agentId: searchParams.get("agentId") || undefined,
    q: searchParams.get("q") || undefined,
  })
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  const filter: IssueFilter = {
    status: parsed.data.status,
    priority: parsed.data.priority,
    search: parsed.data.q,
  }
  if (parsed.data.agentId !== undefined) {
    filter.agentId =
      parsed.data.agentId === "unassigned" || parsed.data.agentId === "null"
        ? null
        : parsed.data.agentId
  }

  return Response.json({
    issues: listIssues(filter),
    counts: countIssuesByStatus(),
  })
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = createIssueSchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  try {
    const issue = createIssue(parsed.data)
    emit({
      type: "issues-changed",
      issueId: issue.id,
      identifier: issue.identifier,
      action: "created",
      via: "web",
    })
    return Response.json({ issue }, { status: 201 })
  } catch (error) {
    if (isForeignKeyError(error)) {
      return Response.json({ error: "Assigned agent does not exist." }, { status: 400 })
    }
    throw error
  }
}

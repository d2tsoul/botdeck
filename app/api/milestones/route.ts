import { emit } from "@/lib/events"
import { createMilestone, createMilestoneSchema, listMilestones } from "@/lib/milestones"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET() {
  return Response.json({ milestones: listMilestones() })
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = createMilestoneSchema.safeParse(body)
  if (!parsed.success) {
    const error =
      parsed.error.issues
        .map((issue) =>
          issue.path.length > 0
            ? `${issue.path.join(".")}: ${issue.message}`
            : issue.message
        )
        .join("; ") || "Invalid request."
    return Response.json({ error }, { status: 400 })
  }

  const milestone = createMilestone(parsed.data)
  // Issues tabs list milestones alongside issues, so refresh them
  emit({ type: "issues-changed", action: "created", via: "web" })
  return Response.json({ milestone }, { status: 201 })
}

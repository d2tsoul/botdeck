import {
  ISSUE_EVENTS_DEFAULT_LIMIT,
  ISSUE_EVENTS_MAX_LIMIT,
  listIssueEvents,
} from "@/lib/issue-events"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// A whole number written in plain digits, or null
function parseCount(value: string | null, fallback: number): number | null {
  if (value === null) return fallback
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null
}

// The orchestrator's change feed: events after the `after` cursor, oldest first
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const after = parseCount(searchParams.get("after"), 0)
  if (after === null) {
    return Response.json(
      { error: "after: Expected a non-negative integer." },
      { status: 400 }
    )
  }
  const limit = parseCount(searchParams.get("limit"), ISSUE_EVENTS_DEFAULT_LIMIT)
  if (limit === null || limit < 1 || limit > ISSUE_EVENTS_MAX_LIMIT) {
    return Response.json(
      { error: `limit: Expected an integer from 1 to ${ISSUE_EVENTS_MAX_LIMIT}.` },
      { status: 400 }
    )
  }
  const events = listIssueEvents(after, limit)
  return Response.json({ events, lastSeq: events.at(-1)?.seq ?? after })
}

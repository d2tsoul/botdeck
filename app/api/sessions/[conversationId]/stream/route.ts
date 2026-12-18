import { and, eq, inArray, isNotNull } from "drizzle-orm"

import { db } from "@/db"
import { threads, workerSessions } from "@/db/schema"
import { activeThreadIds } from "@/lib/agent/runtime"
import {
  isValidConversationId,
  isValidTaskId,
  readAgySessionEvents,
} from "@/lib/harnesses/agy-sessions"
import { detectActiveSessions } from "@/lib/harnesses/detect"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const POLL_MS = 750
const HEARTBEAT_MS = 20_000

async function resolveActiveParents(): Promise<Set<string>> {
  const activeParents = new Set<string>()
  const running = activeThreadIds()
  if (running.length > 0) {
    for (const row of db
      .select({ externalSessionId: threads.externalSessionId })
      .from(threads)
      .where(
        and(
          inArray(threads.id, running),
          eq(threads.externalSessionHarness, "agy"),
          isNotNull(threads.externalSessionId)
        )
      )
      .all()) {
      if (isValidConversationId(row.externalSessionId)) {
        activeParents.add(row.externalSessionId.toLowerCase())
      }
    }
    for (const row of db
      .select({ externalSessionId: workerSessions.externalSessionId })
      .from(workerSessions)
      .where(
        and(
          inArray(workerSessions.threadId, running),
          eq(workerSessions.harness, "agy"),
          isNotNull(workerSessions.externalSessionId)
        )
      )
      .all()) {
      if (isValidConversationId(row.externalSessionId)) {
        activeParents.add(row.externalSessionId.toLowerCase())
      }
    }
  }
  const detected = await detectActiveSessions().catch(() => [])
  for (const session of detected) {
    if (
      session.harness === "agy" &&
      session.status === "active" &&
      isValidConversationId(session.id)
    ) {
      activeParents.add(session.id.toLowerCase())
    }
  }
  return activeParents
}

function workflowSignature(
  phase: string | null,
  workflow: {
    phase: string | null
    agents: Array<{ conversationId: string; status: string }>
  } | null
): string {
  return JSON.stringify({
    phase,
    wfPhase: workflow?.phase ?? null,
    agents: workflow?.agents.map((a) => [a.conversationId, a.status]) ?? [],
  })
}

export async function GET(
  request: Request,
  context: { params: Promise<{ conversationId: string }> }
) {
  const { conversationId } = await context.params
  if (!isValidConversationId(conversationId)) {
    return Response.json({ error: "Invalid conversationId." }, { status: 400 })
  }

  const { searchParams } = new URL(request.url)
  const taskId = searchParams.get("taskId") || searchParams.get("task") || null
  const parentParam = searchParams.get("parent") || null
  const format = searchParams.get("format") || null

  if (taskId && !isValidTaskId(taskId)) {
    return Response.json({ error: "Invalid taskId." }, { status: 400 })
  }
  if (parentParam && !isValidConversationId(parentParam)) {
    return Response.json({ error: "Invalid parent session id." }, { status: 400 })
  }

  const activeParentSessionIds = await resolveActiveParents()
  const initial = readAgySessionEvents(conversationId, {
    taskId,
    parentSessionId: parentParam,
    activeParentSessionIds,
  })
  if (!initial) {
    return Response.json({ error: "Session not found." }, { status: 404 })
  }

  if (format === "json") {
    return Response.json(initial, { headers: { "Cache-Control": "no-store" } })
  }

  const encoder = new TextEncoder()
  let closed = false
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let lastHeartbeatAt = Date.now()
  let lastOffset = initial.byteOffset
  let lastWfSig = workflowSignature(initial.phase, initial.workflow)
  let tickInFlight = false

  const cleanup = () => {
    if (closed) return
    closed = true
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          cleanup()
        }
      }
      const sendEvent = (event: string, data: unknown) =>
        send(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)

      const closeStream = () => {
        cleanup()
        try {
          controller.close()
        } catch {}
      }

      request.signal.addEventListener("abort", closeStream, { once: true })
      send("retry: 2000\n\n")
      sendEvent("snapshot", initial)

      if (initial.status !== "working") {
        sendEvent("done", {
          status: initial.status,
          phase: initial.phase,
          workflow: initial.workflow,
          updatedAt: initial.updatedAt,
        })
        closeStream()
        return
      }

      pollTimer = setInterval(() => {
        if (closed || tickInFlight) return
        tickInFlight = true
        void (async () => {
          try {
            const liveParents = await resolveActiveParents()
            if (closed) return
            const next = readAgySessionEvents(conversationId, {
              offset: lastOffset,
              taskId,
              parentSessionId: parentParam,
              activeParentSessionIds: liveParents,
            })
            if (!next) {
              sendEvent("done", {
                status: "finished",
                phase: null,
                workflow: null,
                updatedAt: new Date().toISOString(),
              })
              closeStream()
              return
            }

            let emitted = false
            if (next.steps.length > 0 || next.byteOffset !== lastOffset) {
              lastOffset = next.byteOffset
              if (next.steps.length > 0) {
                sendEvent("step", {
                  steps: next.steps,
                  byteOffset: next.byteOffset,
                  updatedAt: next.updatedAt,
                })
                emitted = true
              }
            }

            const sig = workflowSignature(next.phase, next.workflow)
            if (sig !== lastWfSig) {
              lastWfSig = sig
              sendEvent("phase", {
                phase: next.phase,
                workflow: next.workflow,
              })
              emitted = true
            }

            if (next.status !== "working") {
              sendEvent("done", {
                status: next.status,
                phase: next.phase,
                workflow: next.workflow,
                updatedAt: next.updatedAt,
              })
              closeStream()
              return
            }

            if (emitted) {
              lastHeartbeatAt = Date.now()
            } else if (Date.now() - lastHeartbeatAt >= HEARTBEAT_MS) {
              send(": keep-alive\n\n")
              lastHeartbeatAt = Date.now()
            }
          } catch {
            // Keep polling across transient read errors
          } finally {
            tickInFlight = false
          }
        })()
      }, POLL_MS)
    },
    cancel() {
      cleanup()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  })
}

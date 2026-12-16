import { createUIMessageStreamResponse } from "ai"
import { z } from "zod"

import {
  getActiveRun,
  startTurn,
  steerRun,
  stopRun,
  subscribe,
  TurnError,
  waitForPendingBatch,
} from "@/lib/agent/runtime"
import type { XirynMessage } from "@/lib/agent/tools"
import { isUploadedPicturePart, MAX_PICTURES } from "@/lib/attachments"
import { EFFORT_LEVELS } from "@/lib/harnesses/models"
import { MAX_QUOTE_LENGTH } from "@/lib/quote"

const bodySchema = z.object({
  message: z.object({
    id: z.string().min(1).max(64),
    role: z.literal("user"),
    parts: z
      .array(z.object({ type: z.string() }).loose())
      .min(1)
      .max(32),
    // Only display markers are accepted; the rest is set by the server
    metadata: z
      .object({
        handback: z.object({ note: z.string().max(4000).optional() }).optional(),
        // Shown as a marker in the transcript; decisions themselves are stored
        // by the server actions that made them
        vault: z
          .object({
            action: z.enum(["approved", "declined", "taken-over", "provided"]),
            summary: z.string().max(300),
          })
          .optional(),
        quote: z.string().max(MAX_QUOTE_LENGTH).optional(),
      })
      .optional(),
  }),
  agentId: z.string().max(64).optional(),
  // The composer's model and effort, for this turn only
  model: z.string().trim().max(120).optional(),
  effort: z.enum(EFFORT_LEVELS).optional(),
})

function fail(message: string, status = 400) {
  return Response.json({ error: message }, { status })
}

// Start a turn and stream it
export async function POST(
  request: Request,
  ctx: { params: Promise<{ threadId: string }> }
) {
  const { threadId } = await ctx.params
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return fail("Malformed message.")

  const { parts } = parsed.data.message
  const text = parts
    .map((part) =>
      part.type === "text" && typeof part.text === "string" ? part.text : ""
    )
    .join("")
  // Pictures only as the server saved them: /api/media/uploads/<file>
  const files = parts.filter((part) => part.type === "file")
  if (!files.every(isUploadedPicturePart)) return fail("Unsupported attachment.")
  if (!text.trim() && files.length === 0) return fail("Message is empty.")
  if (text.length > 100_000) return fail("Message is too long.")

  try {
    const run = await startTurn({
      threadId,
      message: parsed.data.message as unknown as XirynMessage,
      agentId: parsed.data.agentId,
      model: parsed.data.model,
      effort: parsed.data.effort,
    })
    return createUIMessageStreamResponse({ stream: subscribe(run) })
  } catch (error) {
    if (error instanceof TurnError) {
      // The composer offers to install the missing CLI right in the chat
      if (error.missingHarness) {
        return Response.json(
          { error: error.message, missingHarness: error.missingHarness },
          { status: error.status }
        )
      }
      // The composer offers to sign in to the CLI right in the chat
      if (error.signInHarness) {
        return Response.json(
          { error: error.message, signInHarness: error.signInHarness },
          { status: error.status }
        )
      }
      return fail(error.message, error.status)
    }
    console.error("[xiryn] could not start turn:", error)
    return fail(error instanceof Error ? error.message : "Could not start the turn.", 500)
  }
}

// Re-attach to a turn that is still running (page refresh, reopened tab)
export async function GET(_: Request, ctx: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await ctx.params
  const run = (await waitForPendingBatch(threadId)) ?? getActiveRun(threadId)
  if (!run) return new Response(null, { status: 204 })
  return createUIMessageStreamResponse({ stream: subscribe(run) })
}

const steerSchema = z.object({
  // May be empty when the steer is only pictures
  text: z.string().trim().max(100_000),
  // The client's id for the note it shows until the bot reads it
  id: z.string().min(1).max(64).optional(),
  // Pictures as the server saved them, the same as on a message
  images: z
    .array(z.object({ type: z.literal("file") }).loose())
    .max(MAX_PICTURES)
    .optional(),
})

// Steer the running turn: the agent reads the message before its next step,
// or the next turn starts with it. 409 when no turn is running.
export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ threadId: string }> }
) {
  const { threadId } = await ctx.params
  const parsed = steerSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return fail("Malformed message.")
  const { text, id, images = [] } = parsed.data
  if (!images.every(isUploadedPicturePart)) return fail("Unsupported attachment.")
  if (!text && images.length === 0) return fail("Message is empty.")
  let steer: ReturnType<typeof steerRun>
  try {
    steer = steerRun(
      threadId,
      text,
      id,
      images.map((image) => ({
        type: "file" as const,
        mediaType: image.mediaType as string,
        url: image.url as string,
      }))
    )
  } catch (error) {
    console.error("[xiryn] could not save steer:", error)
    return fail(
      error instanceof Error ? error.message : "Couldn't save your message.",
      500
    )
  }
  if (!steer) return fail("No turn is running.", 409)
  if (steer.batched) {
    await waitForPendingBatch(threadId)
    return Response.json({ queued: true, id: steer.id, batched: true }, { status: 202 })
  }
  // held: it waits for this answer to end before the bot sees it
  return Response.json({ queued: true, id: steer.id, held: steer.held }, { status: 202 })
}

// Stop the running turn. What was produced so far is kept.
export async function DELETE(_: Request, ctx: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await ctx.params
  return Response.json({ stopped: stopRun(threadId) })
}

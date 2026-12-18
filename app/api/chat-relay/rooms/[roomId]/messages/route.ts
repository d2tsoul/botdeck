import { z } from "zod"

import { ChatRelayClient, ChatRelayError } from "@/lib/chat-relay/client"
import type { ChatRelayRoomMessagesPayload } from "@/lib/chat-relay/invite-url"
import { getSetting } from "@/lib/config"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const postMessageSchema = z.object({
  text: z
    .string()
    .max(64 * 1024, "Message text is too long.")
    .refine((value) => value.trim().length > 0, "Message text is required."),
  replyToId: z.string().trim().min(1).nullable().optional(),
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

function getConfiguredClient(): { client: ChatRelayClient } | { error: Response } {
  const serverUrl = getSetting("chatRelay.serverUrl")?.trim()
  const token = getSetting("chatRelay.token")?.trim()
  if (!serverUrl || !token) {
    return {
      error: Response.json(
        { error: "Chat relay server URL and token must be configured first." },
        { status: 400 }
      ),
    }
  }
  return { client: new ChatRelayClient({ serverUrl, token }) }
}

function handleRelayError(error: unknown): Response {
  if (error instanceof ChatRelayError) {
    const status = error.status >= 400 && error.status < 600 ? error.status : 502
    return Response.json({ error: error.message }, { status })
  }
  return Response.json(
    {
      error: error instanceof Error ? error.message : "Chat relay room request failed.",
    },
    { status: 500 }
  )
}

export async function GET(
  request: Request,
  ctx: { params: Promise<{ roomId: string }> }
) {
  const { roomId } = await ctx.params
  if (!roomId?.trim()) {
    return Response.json({ error: "Room id is required." }, { status: 400 })
  }

  const resolved = getConfiguredClient()
  if ("error" in resolved) return resolved.error

  const url = new URL(request.url)
  const rawAfterSeq = Number.parseInt(url.searchParams.get("afterSeq") ?? "0", 10)
  const afterSeq = Number.isFinite(rawAfterSeq) && rawAfterSeq > 0 ? rawAfterSeq : 0

  const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10)
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 100

  const includeRoom = url.searchParams.get("includeRoom") === "1"

  try {
    if (includeRoom) {
      const [msgRes, rooms, meRes] = await Promise.all([
        resolved.client.listMessages(roomId, { afterSeq, limit }),
        resolved.client.listRooms(),
        resolved.client.me(),
      ])
      const room = rooms.find((r) => r.id === roomId) ?? null
      const payload: ChatRelayRoomMessagesPayload = {
        messages: msgRes.messages,
        lastSeq: msgRes.lastSeq,
        hasMore: msgRes.hasMore,
        room,
        me: meRes.user,
      }
      return Response.json(payload)
    }

    const msgRes = await resolved.client.listMessages(roomId, {
      afterSeq,
      limit,
    })
    const payload: ChatRelayRoomMessagesPayload = {
      messages: msgRes.messages,
      lastSeq: msgRes.lastSeq,
      hasMore: msgRes.hasMore,
    }
    return Response.json(payload)
  } catch (error) {
    return handleRelayError(error)
  }
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ roomId: string }> }
) {
  const { roomId } = await ctx.params
  if (!roomId?.trim()) {
    return Response.json({ error: "Room id is required." }, { status: 400 })
  }

  const resolved = getConfiguredClient()
  if ("error" in resolved) return resolved.error

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = postMessageSchema.safeParse(rawBody)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  try {
    const message = await resolved.client.sendMessage(roomId, {
      text: parsed.data.text,
      senderType: "human",
      replyToId: parsed.data.replyToId ?? null,
    })
    return Response.json({ message }, { status: 201 })
  } catch (error) {
    return handleRelayError(error)
  }
}

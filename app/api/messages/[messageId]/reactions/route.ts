import { and, eq } from "drizzle-orm"
import { z } from "zod"

import { db } from "@/db"
import {
  messageReactions,
  messages,
  REACTION_EMOJI,
  type ReactionEmoji,
} from "@/db/schema"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const reactionBodySchema = z.object({
  emoji: z.enum(REACTION_EMOJI),
})

export async function POST(
  request: Request,
  ctx: { params: Promise<{ messageId: string }> }
) {
  const { messageId } = await ctx.params

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = reactionBodySchema.safeParse(body)
  if (!parsed.success) {
    return Response.json({ error: "Unknown reaction emoji." }, { status: 400 })
  }

  const message = db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.id, messageId))
    .get()

  if (!message) {
    return Response.json({ error: "Message not found." }, { status: 404 })
  }

  const emoji: ReactionEmoji = parsed.data.emoji
  const existing = db
    .select({ emoji: messageReactions.emoji })
    .from(messageReactions)
    .where(
      and(eq(messageReactions.messageId, messageId), eq(messageReactions.emoji, emoji))
    )
    .get()

  if (existing) {
    db.delete(messageReactions)
      .where(
        and(eq(messageReactions.messageId, messageId), eq(messageReactions.emoji, emoji))
      )
      .run()
  } else {
    db.insert(messageReactions).values({ messageId, emoji }).run()
  }

  const reactions = db
    .select({ emoji: messageReactions.emoji })
    .from(messageReactions)
    .where(eq(messageReactions.messageId, messageId))
    .all()
    .map((row) => row.emoji)
    .sort((a, b) => REACTION_EMOJI.indexOf(a) - REACTION_EMOJI.indexOf(b))

  return Response.json({ reactions })
}

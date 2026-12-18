import { and, desc, eq } from "drizzle-orm"
import { nanoid } from "nanoid"
import { z } from "zod"

import { db } from "@/db"
import { agents, messages, threads } from "@/db/schema"
import { startTurn, subscribe } from "@/lib/agent/runtime"
import type { XirynMessage } from "@/lib/agent/tools"
import {
  getChatRelayStatus,
  stopChatRelay,
  syncChatRelay,
  type BotRunner,
  type LocalRelayBot,
} from "@/lib/chat-relay/bridge"
import {
  ChatRelayClient,
  ChatRelayError,
  normalizeServerUrl,
} from "@/lib/chat-relay/client"
import { describeSetting, getSetting, setSetting } from "@/lib/config"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const postBodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("status"),
    checkHealth: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("create-room"),
    name: z.string().trim().min(1, "Room name is required.").max(120),
    addToBridged: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("create-invite"),
    roomId: z.string().trim().min(1, "Room id is required."),
    maxUses: z.number().int().min(1).max(1000).optional(),
    expiresInSeconds: z
      .number()
      .int()
      .min(60)
      .max(60 * 60 * 24 * 365)
      .optional(),
  }),
  z.object({
    action: z.literal("join-invite"),
    code: z.string().trim().min(1, "Invite code is required."),
    handle: z.string().trim().min(1).max(40).optional(),
    displayName: z.string().trim().min(1).max(80).optional(),
    serverUrl: z.string().trim().min(1).optional(),
  }),
  z.object({
    action: z.literal("sync"),
    enabled: z.boolean().optional(),
    roomIds: z.array(z.string().trim().min(1)).optional(),
    allowBotToBot: z.boolean().optional(),
    maxBotChainDepth: z.number().int().min(0).max(3).optional(),
    isDirectBotRoom: z.boolean().optional(),
  }),
])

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

function parseRoomIds(raw: string | undefined): string[] {
  const trimmed = raw?.trim()
  if (!trimmed) return []
  let items: string[]
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed)
      items = Array.isArray(parsed) ? parsed.map((v) => String(v).trim()) : []
    } catch {
      items = trimmed.split(",").map((v) => v.trim())
    }
  } else {
    items = trimmed.split(",").map((v) => v.trim())
  }
  return [...new Set(items.filter(Boolean))]
}

function appendRoomId(roomId: string): string[] {
  const existing = parseRoomIds(getSetting("chatRelay.roomIds"))
  if (existing.includes(roomId)) return existing
  const next = [...existing, roomId]
  setSetting("chatRelay.roomIds", next.join(","))
  return next
}

function buildSafeStatus() {
  const serverUrl = getSetting("chatRelay.serverUrl") ?? null
  const token = describeSetting("chatRelay.token")
  const roomIds = parseRoomIds(getSetting("chatRelay.roomIds"))
  const status = getChatRelayStatus()
  return {
    configured: Boolean(serverUrl && token.set),
    serverUrl,
    roomIds,
    token,
    connected: status.connected,
    status,
  }
}

function toBotHandle(name: string, fallbackId: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (slug.length >= 2) return slug.slice(0, 32)
  const fallback = fallbackId
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32)
  return fallback.length >= 2 ? fallback : `bot-${fallback || "1"}`
}

function loadLocalRelayBots(): LocalRelayBot[] {
  const rows = db.select().from(agents).all()
  const usedHandles = new Set<string>()
  return rows.map((agent) => {
    let handle = toBotHandle(agent.name, agent.id)
    if (usedHandles.has(handle)) {
      const suffix = agent.id
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
        .slice(0, 4)
      handle = `${handle.slice(0, 27)}-${suffix || usedHandles.size + 1}`
    }
    usedHandles.add(handle)
    return {
      agentId: agent.id,
      handle,
      displayName: agent.name,
      glyph: agent.glyph,
    }
  })
}

function resolveRelayThreadId(agentId: string): string {
  const existing = db
    .select({ id: threads.id })
    .from(threads)
    .where(eq(threads.agentId, agentId))
    .orderBy(desc(threads.activeAt))
    .limit(1)
    .get()
  if (existing) return existing.id

  const created = db
    .insert(threads)
    .values({ agentId, title: "Chat Relay" })
    .returning({ id: threads.id })
    .get()
  return created.id
}

function extractAssistantText(parts: unknown): string {
  if (!Array.isArray(parts)) return ""
  const chunks: string[] = []
  for (const part of parts) {
    if (
      part &&
      typeof part === "object" &&
      (part as { type?: unknown }).type === "text" &&
      typeof (part as { text?: unknown }).text === "string"
    ) {
      const text = (part as { text: string }).text.trim()
      if (text) chunks.push(text)
    }
  }
  return chunks.join("\n\n").trim()
}

function createLocalBotRunner(): BotRunner {
  return async ({ bot, message }) => {
    if (!bot.agentId) return null
    const threadId = resolveRelayThreadId(bot.agentId)
    const prompt = `[Chat room · ${message.senderName}]: ${message.text}`
    const userMessage = {
      id: nanoid(),
      role: "user",
      parts: [{ type: "text", text: prompt }],
    } as XirynMessage

    const run = await startTurn({
      threadId,
      message: userMessage,
      agentId: bot.agentId,
      channel: "web",
    })

    let responseId: string | null = null
    const reader = subscribe(run).getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value.type === "start" && value.messageId) {
        responseId = value.messageId
      }
    }
    await run.ended

    if (!responseId) return null
    const saved = db
      .select({ parts: messages.parts })
      .from(messages)
      .where(and(eq(messages.id, responseId), eq(messages.threadId, threadId)))
      .get()
    const reply = extractAssistantText(saved?.parts)
    return reply || null
  }
}

export async function GET() {
  return Response.json(buildSafeStatus())
}

export async function POST(request: Request) {
  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = postBodySchema.safeParse(rawBody)
  if (!parsed.success) {
    return Response.json({ error: formatZodError(parsed.error) }, { status: 400 })
  }

  const data = parsed.data

  try {
    if (data.action === "status") {
      const safe = buildSafeStatus()
      if (data.checkHealth && safe.serverUrl) {
        try {
          const client = new ChatRelayClient({
            serverUrl: safe.serverUrl,
            token: getSetting("chatRelay.token") ?? null,
          })
          const health = await client.health()
          return Response.json({ ...safe, healthy: Boolean(health.ok) })
        } catch (err) {
          return Response.json({
            ...safe,
            healthy: false,
            healthError: err instanceof Error ? err.message : String(err),
          })
        }
      }
      return Response.json(safe)
    }

    if (data.action === "create-room") {
      const serverUrl = getSetting("chatRelay.serverUrl")
      const token = getSetting("chatRelay.token")
      if (!serverUrl || !token) {
        return Response.json(
          { error: "Chat relay server URL and token must be configured first." },
          { status: 400 }
        )
      }
      const client = new ChatRelayClient({ serverUrl, token })
      const room = await client.createRoom(data.name)
      if (data.addToBridged) {
        appendRoomId(room.id)
      }
      return Response.json({ room }, { status: 201 })
    }

    if (data.action === "create-invite") {
      const serverUrl = getSetting("chatRelay.serverUrl")
      const token = getSetting("chatRelay.token")
      if (!serverUrl || !token) {
        return Response.json(
          { error: "Chat relay server URL and token must be configured first." },
          { status: 400 }
        )
      }
      const client = new ChatRelayClient({ serverUrl, token })
      const { invite, joinUrl } = await client.createInvite(data.roomId, {
        maxUses: data.maxUses,
        expiresInSeconds: data.expiresInSeconds,
      })
      return Response.json({ invite, joinUrl })
    }

    if (data.action === "join-invite") {
      const serverUrl = data.serverUrl || getSetting("chatRelay.serverUrl")
      if (!serverUrl) {
        return Response.json(
          { error: "Chat relay server URL is required to join an invite." },
          { status: 400 }
        )
      }
      const normalizedUrl = normalizeServerUrl(serverUrl)
      const existingToken = getSetting("chatRelay.token") ?? null
      const client = new ChatRelayClient({
        serverUrl: normalizedUrl,
        token: existingToken,
      })
      const joined = await client.redeemInvite(data.code, {
        handle: data.handle,
        displayName: data.displayName,
      })
      // Keep the token strictly server-side; never return it raw to the browser.
      if (joined.token) {
        setSetting("chatRelay.token", joined.token)
      }
      if (!getSetting("chatRelay.serverUrl")) {
        setSetting("chatRelay.serverUrl", normalizedUrl)
      }
      const roomIds = appendRoomId(joined.room.id)
      return Response.json({
        user: joined.user,
        room: joined.room,
        roomIds,
        token: describeSetting("chatRelay.token"),
      })
    }

    if (data.action === "sync") {
      if (data.enabled === false) {
        await stopChatRelay()
        return Response.json(buildSafeStatus())
      }

      const serverUrl = getSetting("chatRelay.serverUrl")
      const token = getSetting("chatRelay.token")
      const roomIds = data.roomIds ?? parseRoomIds(getSetting("chatRelay.roomIds"))

      if (!serverUrl || !token || roomIds.length === 0) {
        await stopChatRelay()
        return Response.json(buildSafeStatus())
      }

      const localBots = loadLocalRelayBots()
      await syncChatRelay({
        enabled: true,
        serverUrl,
        token,
        roomIds,
        localBots,
        runBot: createLocalBotRunner(),
        allowBotToBot: data.allowBotToBot,
        maxBotChainDepth: data.maxBotChainDepth,
        isDirectBotRoom: data.isDirectBotRoom,
      })
      return Response.json(buildSafeStatus())
    }

    return Response.json({ error: "Unsupported action." }, { status: 400 })
  } catch (error) {
    if (error instanceof ChatRelayError) {
      const status = error.status >= 400 && error.status < 600 ? error.status : 502
      return Response.json({ error: error.message }, { status })
    }
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Chat relay request failed.",
      },
      { status: 500 }
    )
  }
}

import fs from "node:fs"
import path from "node:path"

import { and, desc, eq } from "drizzle-orm"
import { nanoid } from "nanoid"

import { DATA_DIR, db } from "@/db"
import { agents, messages, threads } from "@/db/schema"
import { startTurn, subscribe } from "@/lib/agent/runtime"
import type { XirynMessage } from "@/lib/agent/tools"
import {
  stopChatRelay,
  syncChatRelay,
  type BotRunner,
  type LocalRelayBot,
} from "@/lib/chat-relay/bridge"
import type { ChatRelayClient } from "@/lib/chat-relay/client"
import { parseRoomIds, toBotHandle } from "@/lib/chat-relay/invite-url"
import { getSetting } from "@/lib/config"

const LOCAL_MEDIA_URL_RE =
  /^\/api\/media\/(uploads|generated)\/([A-Za-z0-9_-]+\.[A-Za-z0-9]+)$/
const MAX_AVATAR_UPLOAD_BYTES = 10 * 1024 * 1024

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
}

const globalForAvatarCache = globalThis as unknown as {
  __xirynChatRelayAvatarCache?: Map<string, string>
}

const avatarCache = (globalForAvatarCache.__xirynChatRelayAvatarCache ??= new Map())

type LocalAvatarFile = {
  data: Buffer
  filename: string
  mediaType: string
  cacheKey: string
}

export function resolveLocalAvatarFile(
  serverUrl: string,
  roomId: string,
  avatarUrl: string | null | undefined
): LocalAvatarFile | null {
  const cleanUrl = avatarUrl?.trim() ?? ""
  const match = cleanUrl.match(LOCAL_MEDIA_URL_RE)
  if (!match) return null

  const [, root, name] = match
  const mediaType = CONTENT_TYPES[path.extname(name).toLowerCase()]
  if (!mediaType) return null

  const dir = path.join(DATA_DIR, root)
  let filePath: string
  let stat: fs.Stats
  try {
    // Compare real paths so symlinks can never escape DATA_DIR/{uploads,generated}
    filePath = fs.realpathSync(path.join(dir, name))
    if (path.dirname(filePath) !== fs.realpathSync(dir)) return null
    stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_AVATAR_UPLOAD_BYTES) {
      return null
    }
  } catch {
    return null
  }

  return {
    data: fs.readFileSync(filePath),
    filename: name,
    mediaType,
    cacheKey: `${serverUrl}|${roomId}|${cleanUrl}|${stat.size}|${stat.mtimeMs}`,
  }
}

export async function uploadLocalBotAvatar({
  roomId,
  bot,
  client,
}: {
  roomId: string
  bot: LocalRelayBot
  client: ChatRelayClient
}): Promise<string | null> {
  const file = resolveLocalAvatarFile(client.getServerUrl(), roomId, bot.avatarUrl)
  if (!file) return null

  const cached = avatarCache.get(file.cacheKey)
  if (cached) return cached

  const media = await client.uploadMedia(roomId, {
    filename: file.filename,
    mediaType: file.mediaType,
    data: file.data,
  })
  avatarCache.set(file.cacheKey, media.id)
  return media.id
}

export function invalidateLocalBotAvatar({
  roomId,
  bot,
  client,
}: {
  roomId: string
  bot: LocalRelayBot
  client: ChatRelayClient
}): void {
  const prefix = `${client.getServerUrl()}|${roomId}|${bot.avatarUrl?.trim() ?? ""}|`
  for (const key of avatarCache.keys()) {
    if (key.startsWith(prefix)) {
      avatarCache.delete(key)
    }
  }
}

export function loadLocalRelayBots(): LocalRelayBot[] {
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
      avatarUrl: agent.avatarUrl ?? null,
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

export function createLocalBotRunner(): BotRunner {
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

export async function syncLocalChatRelay(
  options: {
    roomIds?: string[]
    allowBotToBot?: boolean
    maxBotChainDepth?: number
    isDirectBotRoom?: boolean
  } = {}
): Promise<void> {
  const serverUrl = getSetting("chatRelay.serverUrl")
  const token = getSetting("chatRelay.token")
  const roomIds = options.roomIds ?? parseRoomIds(getSetting("chatRelay.roomIds"))

  if (!serverUrl || !token || roomIds.length === 0) {
    await stopChatRelay()
    return
  }

  const localBots = loadLocalRelayBots()
  await syncChatRelay({
    enabled: true,
    serverUrl,
    token,
    roomIds,
    localBots,
    runBot: createLocalBotRunner(),
    uploadBotAvatar: uploadLocalBotAvatar,
    invalidateBotAvatar: invalidateLocalBotAvatar,
    allowBotToBot: options.allowBotToBot,
    maxBotChainDepth: options.maxBotChainDepth,
    isDirectBotRoom: options.isDirectBotRoom,
  })
}

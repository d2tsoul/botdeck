import { inArray } from "drizzle-orm"

import { db } from "@/db"
import { settings } from "@/db/schema"
import {
  ChatRelayClient,
  ChatRelayError,
  type RelayBot,
  type RelayMessage,
  type RelayServerEvent,
} from "@/lib/chat-relay/client"

export type LocalRelayBot = {
  id?: string
  handle: string
  displayName: string
  glyph?: string
  avatarUrl?: string | null
  avatarMediaId?: string | null
  agentId?: string
}

export type BotAvatarUploader = (input: {
  roomId: string
  bot: LocalRelayBot
  client: ChatRelayClient
}) => Promise<string | null | undefined>

export type BotAvatarInvalidator = (input: {
  roomId: string
  bot: LocalRelayBot
  client: ChatRelayClient
}) => void

export type TriggerResolutionOptions = {
  roomBots?: Array<{ handle: string }>
  isDirectBotRoom?: boolean
  allowBotToBot?: boolean
  botChainDepth?: number
  maxBotChainDepth?: number
}

export type BotRunnerInput = {
  roomId: string
  bot: LocalRelayBot & { id: string }
  message: RelayMessage
  client: ChatRelayClient
}

export type BotRunnerResult =
  | string
  | {
      text: string
      mediaIds?: string[]
      replyToId?: string | null
    }
  | null
  | undefined

export type BotRunner = (input: BotRunnerInput) => Promise<BotRunnerResult>

export type ChatRelayBridgeOptions = {
  client: ChatRelayClient
  roomIds: string[]
  localBots: LocalRelayBot[]
  runBot: BotRunner
  isDirectBotRoom?: boolean
  allowBotToBot?: boolean
  maxBotChainDepth?: number
  initialLastSeqByRoom?: Record<string, number>
  uploadBotAvatar?: BotAvatarUploader
  invalidateBotAvatar?: BotAvatarInvalidator
  onError?: (
    error: unknown,
    context: { roomId?: string; botHandle?: string; messageId?: string }
  ) => void
}

export type ChatRelayBridgeStatus = {
  running: boolean
  connected: boolean
  rooms: string[]
  bots: Array<{
    roomId: string
    id: string
    handle: string
    displayName: string
    avatarMediaId?: string | null
    avatarUrl?: string | null
  }>
  lastError: string | null
}

const MAX_BOT_CHAIN_CAP = 3

function normalizeBotHandle(handle: string): string {
  return handle.trim().replace(/^@+/, "").toLowerCase()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function textMentionsHandle(text: string, handle: string): boolean {
  if (!text || !handle) return false
  const pattern = new RegExp(
    `(?<![a-zA-Z0-9_])@${escapeRegExp(handle)}(?![a-zA-Z0-9_-])`,
    "i"
  )
  return pattern.test(text)
}

/**
 * Pure helper determining which local bots should respond to an incoming relay message.
 *
 * Loop prevention:
 * - Ignores `senderType === "bot"` messages by default (`allowBotToBot = false`).
 * - Even if `allowBotToBot` is explicitly enabled, strictly enforces `botChainDepth < maxBotChainDepth`
 *   (hard-capped at 3) and prevents a bot from triggering itself.
 */
export function resolveTriggeredBots<T extends LocalRelayBot>(
  message: Pick<RelayMessage, "senderType" | "senderId" | "senderName" | "text">,
  localBots: T[],
  options: TriggerResolutionOptions = {}
): T[] {
  if (localBots.length === 0) return []

  if (message.senderType === "bot") {
    if (!options.allowBotToBot) return []
    const depth = options.botChainDepth ?? 0
    const maxDepth = Math.max(
      0,
      Math.min(options.maxBotChainDepth ?? 1, MAX_BOT_CHAIN_CAP)
    )
    if (depth >= maxDepth) return []
  }

  const isSelf = (bot: T, normalizedHandle: string): boolean => {
    if (message.senderType !== "bot") return false
    if (bot.id && bot.id === message.senderId) return true
    if (normalizeBotHandle(message.senderName) === normalizedHandle) return true
    return false
  }

  const triggered: T[] = []
  const seenHandles = new Set<string>()

  for (const bot of localBots) {
    const normalized = normalizeBotHandle(bot.handle)
    if (!normalized || seenHandles.has(normalized)) continue
    if (isSelf(bot, normalized)) continue

    if (textMentionsHandle(message.text, normalized)) {
      seenHandles.add(normalized)
      triggered.push(bot)
    }
  }

  if (triggered.length > 0) {
    return triggered
  }

  const totalRoomBots = options.roomBots ? options.roomBots.length : localBots.length
  if (localBots.length === 1 && totalRoomBots === 1) {
    const solo = localBots[0]
    const normalized = normalizeBotHandle(solo.handle)
    if (
      normalized &&
      !isSelf(solo, normalized) &&
      (textMentionsHandle(message.text, "bot") || options.isDirectBotRoom === true)
    ) {
      return [solo]
    }
  }

  return []
}

export class ChatRelayBridge {
  private readonly client: ChatRelayClient
  private readonly roomIds: string[]
  private readonly localBots: LocalRelayBot[]
  private readonly runBot: BotRunner
  private readonly isDirectBotRoom: boolean
  private readonly allowBotToBot: boolean
  private readonly maxBotChainDepth: number
  private readonly initialLastSeqByRoom?: Record<string, number>
  private readonly uploadBotAvatar?: BotAvatarUploader
  private readonly invalidateBotAvatar?: BotAvatarInvalidator
  private readonly onError?: ChatRelayBridgeOptions["onError"]

  private running = false
  private lastError: string | null = null
  private unsubMessage: (() => void) | null = null
  private unsubEvent: (() => void) | null = null
  private registeredBotsByRoom = new Map<string, Array<LocalRelayBot & { id: string }>>()
  private roomBotsByRoom = new Map<string, Array<{ handle: string }>>()
  private processedMessageIds = new Set<string>()
  private botChainDepthByRoom = new Map<string, number>()
  private queues = new Map<string, Promise<void>>()

  constructor(options: ChatRelayBridgeOptions) {
    this.client = options.client
    this.roomIds = [...new Set(options.roomIds.filter(Boolean))]
    this.localBots = options.localBots
    this.runBot = options.runBot
    this.isDirectBotRoom = options.isDirectBotRoom ?? false
    this.allowBotToBot = options.allowBotToBot ?? false
    this.maxBotChainDepth = options.maxBotChainDepth ?? (this.allowBotToBot ? 1 : 0)
    this.initialLastSeqByRoom = options.initialLastSeqByRoom
    this.uploadBotAvatar = options.uploadBotAvatar
    this.invalidateBotAvatar = options.invalidateBotAvatar
    this.onError = options.onError
  }

  private async registerBotWithAvatar(
    roomId: string,
    bot: LocalRelayBot
  ): Promise<RelayBot> {
    let avatarMediaId: string | null | undefined = bot.avatarMediaId
    let uploadedFromLocal = false

    if (avatarMediaId === undefined) {
      if (bot.avatarUrl === null) {
        avatarMediaId = null
      } else if (bot.avatarUrl && this.uploadBotAvatar) {
        try {
          avatarMediaId = await this.uploadBotAvatar({
            roomId,
            bot,
            client: this.client,
          })
          uploadedFromLocal =
            typeof avatarMediaId === "string" && avatarMediaId.length > 0
        } catch (err) {
          console.warn(
            `[xiryn] chat-relay: failed to upload avatar for @${bot.handle}:`,
            err instanceof Error ? err.message : err
          )
          avatarMediaId = undefined
        }
      }
    }

    try {
      return await this.client.registerBot(roomId, {
        handle: bot.handle,
        displayName: bot.displayName,
        glyph: bot.glyph ?? "",
        avatarMediaId,
      })
    } catch (err) {
      const isAvatarErr =
        err instanceof ChatRelayError &&
        err.status === 400 &&
        /avatarMediaId/i.test(err.message)
      if (!isAvatarErr || !uploadedFromLocal || !this.uploadBotAvatar) {
        throw err
      }

      // Cached media ID may belong to a reset relay DB or another user: retry once fresh
      this.invalidateBotAvatar?.({ roomId, bot, client: this.client })
      try {
        const freshMediaId = await this.uploadBotAvatar({
          roomId,
          bot,
          client: this.client,
        })
        return await this.client.registerBot(roomId, {
          handle: bot.handle,
          displayName: bot.displayName,
          glyph: bot.glyph ?? "",
          avatarMediaId: freshMediaId ?? undefined,
        })
      } catch (retryErr) {
        console.warn(
          `[xiryn] chat-relay: registering @${bot.handle} without avatar:`,
          retryErr instanceof Error ? retryErr.message : retryErr
        )
        return this.client.registerBot(roomId, {
          handle: bot.handle,
          displayName: bot.displayName,
          glyph: bot.glyph ?? "",
        })
      }
    }
  }

  async start(): Promise<void> {
    if (this.running) return
    this.running = true
    this.lastError = null

    try {
      // Register public bot metadata (handle, displayName, glyph, avatarMediaId) — never keys.
      for (const roomId of this.roomIds) {
        const registered: Array<LocalRelayBot & { id: string }> = []
        for (const bot of this.localBots) {
          const remote: RelayBot = await this.registerBotWithAvatar(roomId, bot)
          registered.push({
            ...bot,
            id: remote.id,
            handle: remote.handle,
            displayName: remote.displayName,
            glyph: remote.glyph,
            avatarMediaId: remote.avatarMediaId ?? null,
            avatarUrl: remote.avatarUrl ?? bot.avatarUrl ?? null,
          })
        }
        this.registeredBotsByRoom.set(roomId, registered)
      }

      // Snapshot full room bot lists (including friends' bots) for 1-bot room detection
      const rooms = await this.client.listRooms()
      for (const room of rooms) {
        if (this.roomIds.includes(room.id)) {
          this.roomBotsByRoom.set(
            room.id,
            room.bots.map((b) => ({ handle: b.handle }))
          )
        }
      }

      this.unsubEvent = this.client.onEvent((event: RelayServerEvent) => {
        if (event.type === "bot_registered" && this.roomIds.includes(event.roomId)) {
          const existing = this.roomBotsByRoom.get(event.roomId) ?? []
          if (
            !existing.some(
              (b) => normalizeBotHandle(b.handle) === normalizeBotHandle(event.bot.handle)
            )
          ) {
            this.roomBotsByRoom.set(event.roomId, [
              ...existing,
              { handle: event.bot.handle },
            ])
          }
        }
      })

      this.unsubMessage = this.client.onMessage((message) => {
        void this.handleIncomingMessage(message)
      })

      const connectRoomId = this.roomIds.length === 1 ? this.roomIds[0] : undefined
      await this.client.connect({
        roomId: connectRoomId,
        lastSeqByRoom: this.initialLastSeqByRoom,
      })

      if (this.roomIds.length > 1) {
        for (const roomId of this.roomIds) {
          this.client.subscribeRoom(roomId)
        }
      }
    } catch (err) {
      this.running = false
      this.lastError = err instanceof Error ? err.message : String(err)
      this.cleanupListeners()
      throw err
    }
  }

  private cleanupListeners(): void {
    if (this.unsubMessage) {
      this.unsubMessage()
      this.unsubMessage = null
    }
    if (this.unsubEvent) {
      this.unsubEvent()
      this.unsubEvent = null
    }
  }

  async stop(): Promise<void> {
    this.running = false
    this.cleanupListeners()
    this.client.disconnect()
    await Promise.allSettled([...this.queues.values()])
    this.queues.clear()
  }

  getRegisteredBots(roomId: string): Array<LocalRelayBot & { id: string }> {
    return [...(this.registeredBotsByRoom.get(roomId) ?? [])]
  }

  getStatus(): ChatRelayBridgeStatus {
    const bots: ChatRelayBridgeStatus["bots"] = []
    for (const [roomId, list] of this.registeredBotsByRoom.entries()) {
      for (const b of list) {
        bots.push({
          roomId,
          id: b.id,
          handle: b.handle,
          displayName: b.displayName,
          avatarMediaId: b.avatarMediaId ?? null,
          avatarUrl: b.avatarUrl ?? null,
        })
      }
    }
    return {
      running: this.running,
      connected: this.client.isConnected(),
      rooms: [...this.roomIds],
      bots,
      lastError: this.lastError,
    }
  }

  async handleIncomingMessage(message: RelayMessage): Promise<void> {
    if (!this.running) return
    if (!this.roomIds.includes(message.roomId)) return

    if (this.processedMessageIds.has(message.id)) return
    this.processedMessageIds.add(message.id)
    if (this.processedMessageIds.size > 5000) {
      const oldest = this.processedMessageIds.values().next().value
      if (oldest) this.processedMessageIds.delete(oldest)
    }

    let currentDepth = this.botChainDepthByRoom.get(message.roomId) ?? 0
    if (message.senderType === "human") {
      currentDepth = 0
      this.botChainDepthByRoom.set(message.roomId, 0)
    } else {
      this.botChainDepthByRoom.set(message.roomId, currentDepth + 1)
    }

    const localBots = this.registeredBotsByRoom.get(message.roomId) ?? []
    const roomBots = this.roomBotsByRoom.get(message.roomId)
    const triggered = resolveTriggeredBots(message, localBots, {
      roomBots,
      isDirectBotRoom: this.isDirectBotRoom,
      allowBotToBot: this.allowBotToBot,
      botChainDepth: currentDepth,
      maxBotChainDepth: this.maxBotChainDepth,
    })

    if (triggered.length === 0) return

    const tasks = triggered.map((bot) => this.enqueueBotRun(message, bot))
    await Promise.allSettled(tasks)
  }

  private enqueueBotRun(
    message: RelayMessage,
    bot: LocalRelayBot & { id: string }
  ): Promise<void> {
    const key = `${message.roomId}:${bot.handle}`
    const prev = this.queues.get(key) ?? Promise.resolve()

    const next = prev
      .catch(() => {})
      .then(async () => {
        if (!this.running) return
        try {
          this.client.sendTyping(message.roomId, {
            isTyping: true,
            botHandle: bot.handle,
          })
          const result = await this.runBot({
            roomId: message.roomId,
            bot,
            message,
            client: this.client,
          })
          if (!this.running || !result) return

          const payload =
            typeof result === "string"
              ? { text: result, mediaIds: [], replyToId: message.id }
              : {
                  text: result.text,
                  mediaIds: result.mediaIds ?? [],
                  replyToId:
                    result.replyToId === undefined ? message.id : result.replyToId,
                }

          if (!payload.text.trim() && payload.mediaIds.length === 0) return

          await this.client.sendMessage(message.roomId, {
            text: payload.text,
            senderType: "bot",
            botId: bot.id,
            botHandle: bot.handle,
            mediaIds: payload.mediaIds,
            replyToId: payload.replyToId,
          })
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : String(err)
          this.onError?.(err, {
            roomId: message.roomId,
            botHandle: bot.handle,
            messageId: message.id,
          })
        } finally {
          this.client.sendTyping(message.roomId, {
            isTyping: false,
            botHandle: bot.handle,
          })
        }
      })

    this.queues.set(key, next)
    void next.finally(() => {
      if (this.queues.get(key) === next) {
        this.queues.delete(key)
      }
    })
    return next
  }
}

/* ─────────────────────────── singleton ────────────────────────── */

export type SyncChatRelayConfig = {
  enabled: boolean
  serverUrl: string
  token: string
  roomIds: string[]
  localBots: LocalRelayBot[]
  runBot: BotRunner
  allowBotToBot?: boolean
  maxBotChainDepth?: number
  isDirectBotRoom?: boolean
  uploadBotAvatar?: BotAvatarUploader
  invalidateBotAvatar?: BotAvatarInvalidator
  onError?: ChatRelayBridgeOptions["onError"]
}

type RelaySingletonState = {
  fingerprint: string | null
  bridge: ChatRelayBridge | null
}

const globalForRelay = globalThis as unknown as {
  __xirynChatRelay?: RelaySingletonState
}

const singletonState = (globalForRelay.__xirynChatRelay ??= {
  fingerprint: null,
  bridge: null,
})

const RELAY_SETTING_KEYS = [
  "chatRelay.enabled",
  "chatRelay.serverUrl",
  "chatRelay.token",
  "chatRelay.roomIds",
  "chatRelay.bots",
] as const

function readRelaySettingsFromDb(): {
  enabled: boolean
  serverUrl: string
  token: string
  roomIds: string[]
  localBots: LocalRelayBot[]
} | null {
  try {
    const rows = db
      .select()
      .from(settings)
      .where(inArray(settings.key, [...RELAY_SETTING_KEYS]))
      .all()
    const map = new Map(rows.map((r) => [r.key, r.value]))
    const enabledValue = map.get("chatRelay.enabled")
    const enabled =
      enabledValue === "1" || enabledValue === "on" || enabledValue === "true"
    const serverUrl = (map.get("chatRelay.serverUrl") ?? "").trim()
    const token = (map.get("chatRelay.token") ?? "").trim()
    let roomIds: string[] = []
    let localBots: LocalRelayBot[] = []

    const rawRooms = (map.get("chatRelay.roomIds") ?? "").trim()
    if (rawRooms.startsWith("[")) {
      try {
        const parsedRooms = JSON.parse(rawRooms)
        if (Array.isArray(parsedRooms)) {
          roomIds = parsedRooms.map((r) => String(r).trim()).filter(Boolean)
        }
      } catch {
        roomIds = rawRooms
          .split(",")
          .map((r) => r.trim())
          .filter(Boolean)
      }
    } else if (rawRooms) {
      roomIds = rawRooms
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean)
    }

    try {
      const parsedBots = JSON.parse(map.get("chatRelay.bots") ?? "[]")
      if (Array.isArray(parsedBots)) {
        localBots = parsedBots.filter(
          (b): b is LocalRelayBot =>
            Boolean(b) &&
            typeof b === "object" &&
            typeof (b as LocalRelayBot).handle === "string" &&
            typeof (b as LocalRelayBot).displayName === "string"
        )
      }
    } catch {
      localBots = []
    }

    return { enabled, serverUrl, token, roomIds, localBots }
  } catch {
    return null
  }
}

export async function stopChatRelay(): Promise<void> {
  const prev = singletonState.bridge
  singletonState.bridge = null
  singletonState.fingerprint = null
  if (prev) {
    await prev.stop()
  }
}

export function getChatRelayStatus(): ChatRelayBridgeStatus {
  if (!singletonState.bridge) {
    return {
      running: false,
      connected: false,
      rooms: [],
      bots: [],
      lastError: null,
    }
  }
  return singletonState.bridge.getStatus()
}

export async function syncChatRelay(
  override?: Partial<SyncChatRelayConfig>
): Promise<ChatRelayBridge | null> {
  const stored = override?.serverUrl ? null : readRelaySettingsFromDb()
  const enabled = override?.enabled ?? stored?.enabled ?? false
  const serverUrl = override?.serverUrl ?? stored?.serverUrl ?? ""
  const token = override?.token ?? stored?.token ?? ""
  const roomIds = override?.roomIds ?? stored?.roomIds ?? []
  const localBots = override?.localBots ?? stored?.localBots ?? []
  const runBot = override?.runBot

  if (!enabled || !serverUrl || !token || roomIds.length === 0 || !runBot) {
    await stopChatRelay()
    return null
  }

  const fingerprint = JSON.stringify({
    serverUrl,
    tokenLen: token.length,
    tokenTail: token.slice(-6),
    roomIds: [...roomIds].sort(),
    bots: localBots
      .map(
        (b) =>
          `${b.handle}:${b.displayName}:${b.glyph ?? ""}:${b.avatarUrl ?? ""}:${b.avatarMediaId ?? ""}`
      )
      .sort(),
    allowBotToBot: override?.allowBotToBot ?? false,
    maxBotChainDepth: override?.maxBotChainDepth ?? 0,
    isDirectBotRoom: override?.isDirectBotRoom ?? false,
  })

  if (singletonState.bridge && singletonState.fingerprint === fingerprint) {
    return singletonState.bridge
  }

  await stopChatRelay()

  const client = new ChatRelayClient({ serverUrl, token })
  const bridge = new ChatRelayBridge({
    client,
    roomIds,
    localBots,
    runBot,
    allowBotToBot: override?.allowBotToBot,
    maxBotChainDepth: override?.maxBotChainDepth,
    isDirectBotRoom: override?.isDirectBotRoom,
    uploadBotAvatar: override?.uploadBotAvatar,
    invalidateBotAvatar: override?.invalidateBotAvatar,
    onError: override?.onError,
  })

  await bridge.start()
  singletonState.bridge = bridge
  singletonState.fingerprint = fingerprint
  return bridge
}

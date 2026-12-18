export type RelayUserRole = "owner" | "member"

export type RelayUser = {
  id: string
  handle: string
  displayName: string
  role: RelayUserRole
  avatarUrl?: string | null
  createdAt: number
}

export type RelayRoomMember = {
  userId: string
  handle: string
  displayName: string
  role: RelayUserRole
  avatarUrl?: string | null
  joinedAt: number
}

export type RelayBot = {
  id: string
  roomId: string
  ownerUserId: string
  handle: string
  displayName: string
  glyph: string
  avatarMediaId?: string | null
  avatarUrl?: string | null
  createdAt: number
}

export type RelayRoom = {
  id: string
  name: string
  createdBy: string
  createdAt: number
  lastSeq: number
  members: RelayRoomMember[]
  bots: RelayBot[]
}

export type RelayInvite = {
  code: string
  roomId: string
  createdBy: string
  maxUses: number
  uses: number
  expiresAt: number | null
  createdAt: number
}

export type RelayMessage = {
  seq: number
  id: string
  roomId: string
  senderType: "human" | "bot"
  senderId: string
  senderName: string
  ownerUserId: string
  text: string
  mediaIds: string[]
  replyToId: string | null
  createdAt: number
}

export type RelayMedia = {
  id: string
  roomId: string
  uploaderUserId: string
  filename: string
  mediaType: string
  sizeBytes: number
  url: string
  createdAt: number
}

export type RelayPresenceUser = {
  id: string
  handle: string
  displayName: string
}

export type RelayServerEvent =
  | { type: "connected"; user: RelayPresenceUser; rooms: string[] }
  | { type: "message"; roomId: string; message: RelayMessage }
  | {
      type: "typing"
      roomId: string
      userId: string
      handle: string
      displayName: string
      botHandle: string | null
      isTyping: boolean
    }
  | {
      type: "presence"
      event: "online" | "offline" | "member_joined" | "snapshot"
      roomId: string
      user?: RelayPresenceUser
      online?: RelayPresenceUser[]
    }
  | { type: "bot_registered"; roomId: string; bot: RelayBot }
  | { type: "subscribed"; roomId: string; online: RelayPresenceUser[] }
  | { type: "pong"; ts: number }
  | { type: "error"; error: string }

export type RelayConnectionState = "connecting" | "open" | "closed"

export type ChatRelayClientOptions = {
  serverUrl: string
  token?: string | null
  fetchImpl?: typeof fetch
  WebSocketImpl?: typeof WebSocket
  autoReconnect?: boolean
  reconnectBaseDelayMs?: number
  reconnectMaxDelayMs?: number
}

export class ChatRelayError extends Error {
  status: number
  body?: unknown

  constructor(status: number, message: string, body?: unknown) {
    super(message)
    this.name = "ChatRelayError"
    this.status = status
    this.body = body
  }
}

export function normalizeServerUrl(serverUrl: string): string {
  const trimmed = serverUrl.trim().replace(/\/+$/, "")
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error("Relay serverUrl must start with http:// or https://")
  }
  return trimmed
}

export function toWebSocketUrl(
  serverUrl: string,
  params: { token: string; roomId?: string }
): string {
  const base = normalizeServerUrl(serverUrl)
  const wsBase = base.replace(/^http/i, "ws")
  const url = new URL(`${wsBase}/ws`)
  url.searchParams.set("token", params.token)
  if (params.roomId) {
    url.searchParams.set("roomId", params.roomId)
  }
  return url.toString()
}

export class ChatRelayClient {
  private readonly serverUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly WebSocketImpl: typeof WebSocket
  private readonly autoReconnect: boolean
  private readonly reconnectBaseDelayMs: number
  private readonly reconnectMaxDelayMs: number

  private token: string | null
  private ws: WebSocket | null = null
  private state: RelayConnectionState = "closed"
  private manuallyClosed = false
  private reconnectAttempts = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private connectRoomId: string | undefined
  private subscribedRooms = new Set<string>()
  private lastSeqByRoom = new Map<string, number>()
  private seenMessageIds = new Set<string>()
  private hasConnectedOnce = false

  private eventListeners = new Set<(event: RelayServerEvent) => void>()
  private messageListeners = new Set<(message: RelayMessage) => void>()
  private stateListeners = new Set<(state: RelayConnectionState) => void>()

  constructor(options: ChatRelayClientOptions) {
    this.serverUrl = normalizeServerUrl(options.serverUrl)
    this.token = options.token ?? null
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.WebSocketImpl = options.WebSocketImpl ?? globalThis.WebSocket
    this.autoReconnect = options.autoReconnect ?? true
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? 500
    this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? 15_000
  }

  getServerUrl(): string {
    return this.serverUrl
  }

  getToken(): string | null {
    return this.token
  }

  setToken(token: string | null): void {
    this.token = token
  }

  isConnected(): boolean {
    return this.state === "open" && this.ws?.readyState === this.WebSocketImpl.OPEN
  }

  getLastSeq(roomId: string): number {
    return this.lastSeqByRoom.get(roomId) ?? 0
  }

  setLastSeq(roomId: string, seq: number): void {
    const prev = this.lastSeqByRoom.get(roomId) ?? 0
    if (seq > prev) {
      this.lastSeqByRoom.set(roomId, seq)
    }
  }

  onEvent(listener: (event: RelayServerEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => {
      this.eventListeners.delete(listener)
    }
  }

  onMessage(listener: (message: RelayMessage) => void): () => void {
    this.messageListeners.add(listener)
    return () => {
      this.messageListeners.delete(listener)
    }
  }

  onStateChange(listener: (state: RelayConnectionState) => void): () => void {
    this.stateListeners.add(listener)
    return () => {
      this.stateListeners.delete(listener)
    }
  }

  private setState(next: RelayConnectionState): void {
    if (this.state === next) return
    this.state = next
    for (const listener of this.stateListeners) {
      try {
        listener(next)
      } catch {
        // Ignore listener errors
      }
    }
  }

  private emitEvent(event: RelayServerEvent): void {
    for (const listener of this.eventListeners) {
      try {
        listener(event)
      } catch {
        // Ignore listener errors
      }
    }
  }

  private emitMessage(message: RelayMessage): void {
    if (this.seenMessageIds.has(message.id)) return
    this.seenMessageIds.add(message.id)
    if (this.seenMessageIds.size > 5000) {
      const oldest = this.seenMessageIds.values().next().value
      if (oldest) this.seenMessageIds.delete(oldest)
    }
    this.setLastSeq(message.roomId, message.seq)

    for (const listener of this.messageListeners) {
      try {
        listener(message)
      } catch {
        // Ignore listener errors
      }
    }
  }

  private async requestJson<T>(
    method: string,
    pathname: string,
    options: {
      body?: unknown
      auth?: boolean
      headers?: Record<string, string>
    } = {}
  ): Promise<T> {
    const headers: Record<string, string> = {
      ...(options.headers ?? {}),
    }
    if (options.auth !== false && this.token) {
      headers.Authorization = `Bearer ${this.token}`
    }
    let body: string | undefined
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json"
      body = JSON.stringify(options.body)
    }

    const res = await this.fetchImpl(`${this.serverUrl}${pathname}`, {
      method,
      headers,
      body,
    })

    const text = await res.text()
    let parsed: unknown = null
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
    }

    if (!res.ok) {
      const message =
        typeof parsed === "object" &&
        parsed !== null &&
        "error" in parsed &&
        typeof (parsed as { error: unknown }).error === "string"
          ? (parsed as { error: string }).error
          : `Relay request failed with HTTP ${res.status}`
      throw new ChatRelayError(res.status, message, parsed)
    }

    return parsed as T
  }

  async health(): Promise<{ ok: boolean; service: string }> {
    return this.requestJson("GET", "/health", { auth: false })
  }

  async bootstrap(input: {
    handle: string
    displayName: string
    bootstrapSecret?: string
  }): Promise<{ user: RelayUser; token: string }> {
    const headers: Record<string, string> = {}
    if (input.bootstrapSecret) {
      headers["X-Bootstrap-Secret"] = input.bootstrapSecret
    }
    const res = await this.requestJson<{ user: RelayUser; token: string }>(
      "POST",
      "/api/bootstrap",
      {
        auth: false,
        headers,
        body: {
          handle: input.handle,
          displayName: input.displayName,
          bootstrapSecret: input.bootstrapSecret,
        },
      }
    )
    this.token = res.token
    return res
  }

  async me(): Promise<{ user: RelayUser }> {
    return this.requestJson("GET", "/api/me")
  }

  async createRoom(name: string): Promise<RelayRoom> {
    const res = await this.requestJson<{ room: RelayRoom }>("POST", "/api/rooms", {
      body: { name },
    })
    return res.room
  }

  async listRooms(): Promise<RelayRoom[]> {
    const res = await this.requestJson<{ rooms: RelayRoom[] }>("GET", "/api/rooms")
    return res.rooms
  }

  async createInvite(
    roomId: string,
    options: { maxUses?: number; expiresInSeconds?: number } = {}
  ): Promise<{ invite: RelayInvite; joinUrl: string }> {
    return this.requestJson("POST", `/api/rooms/${encodeURIComponent(roomId)}/invites`, {
      body: options,
    })
  }

  async redeemInvite(
    code: string,
    input: { handle?: string; displayName?: string } = {}
  ): Promise<{ user: RelayUser; token: string | null; room: RelayRoom }> {
    const res = await this.requestJson<{
      user: RelayUser
      token: string | null
      room: RelayRoom
    }>("POST", `/api/invites/${encodeURIComponent(code)}/join`, {
      body: input,
    })
    if (res.token) {
      this.token = res.token
    }
    return res
  }

  async registerBot(
    roomId: string,
    bot: {
      handle: string
      displayName: string
      glyph?: string
      avatarMediaId?: string | null
    }
  ): Promise<RelayBot> {
    const body: {
      handle: string
      displayName: string
      glyph: string
      avatarMediaId?: string | null
    } = {
      handle: bot.handle,
      displayName: bot.displayName,
      glyph: bot.glyph ?? "",
    }
    if (bot.avatarMediaId !== undefined) {
      body.avatarMediaId = bot.avatarMediaId
    }
    const res = await this.requestJson<{ bot: RelayBot }>(
      "POST",
      `/api/rooms/${encodeURIComponent(roomId)}/bots`,
      { body }
    )
    return res.bot
  }

  async getMessages(
    roomId: string,
    options: { afterSeq?: number; limit?: number } = {}
  ): Promise<{ messages: RelayMessage[]; lastSeq: number; hasMore: boolean }> {
    const params = new URLSearchParams()
    if (options.afterSeq !== undefined) {
      params.set("afterSeq", String(options.afterSeq))
    }
    if (options.limit !== undefined) {
      params.set("limit", String(options.limit))
    }
    const query = params.toString()
    return this.requestJson(
      "GET",
      `/api/rooms/${encodeURIComponent(roomId)}/messages${query ? `?${query}` : ""}`
    )
  }

  async listMessages(
    roomId: string,
    options: { afterSeq?: number; limit?: number } = {}
  ): Promise<{ messages: RelayMessage[]; lastSeq: number; hasMore: boolean }> {
    return this.getMessages(roomId, options)
  }

  async catchUp(
    roomId: string,
    afterSeq: number,
    options: { limit?: number; emit?: boolean } = {}
  ): Promise<{ messages: RelayMessage[]; lastSeq: number }> {
    const collected: RelayMessage[] = []
    let cursor = Math.max(0, afterSeq)
    const limit = options.limit ?? 100

    for (let page = 0; page < 50; page++) {
      const res = await this.getMessages(roomId, { afterSeq: cursor, limit })
      for (const msg of res.messages) {
        collected.push(msg)
        if (options.emit) {
          this.emitMessage(msg)
        } else {
          this.setLastSeq(roomId, msg.seq)
        }
      }
      if (res.lastSeq > cursor) {
        cursor = res.lastSeq
      }
      if (!res.hasMore || res.messages.length === 0) break
    }

    return { messages: collected, lastSeq: cursor }
  }

  async sendMessage(
    roomId: string,
    input: {
      text: string
      senderType?: "human" | "bot"
      botId?: string
      botHandle?: string
      mediaIds?: string[]
      replyToId?: string | null
    }
  ): Promise<RelayMessage> {
    const res = await this.requestJson<{ message: RelayMessage }>(
      "POST",
      `/api/rooms/${encodeURIComponent(roomId)}/messages`,
      {
        body: {
          text: input.text,
          senderType: input.senderType ?? "human",
          botId: input.botId,
          botHandle: input.botHandle,
          mediaIds: input.mediaIds ?? [],
          replyToId: input.replyToId ?? null,
        },
      }
    )
    return res.message
  }

  async uploadMedia(
    roomId: string,
    input: { filename: string; mediaType: string; data: Uint8Array | Buffer }
  ): Promise<RelayMedia> {
    if (!this.token) {
      throw new ChatRelayError(401, "Cannot upload media without a relay token")
    }
    const bytes = new Uint8Array(input.data.byteLength)
    bytes.set(input.data)
    const res = await this.fetchImpl(
      `${this.serverUrl}/api/rooms/${encodeURIComponent(roomId)}/media`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": input.mediaType || "application/octet-stream",
          "X-Filename": input.filename,
        },
        body: bytes,
      }
    )

    const parsed = (await res.json().catch(() => null)) as
      { media: RelayMedia } | { error: string } | null

    if (!res.ok || !parsed || !("media" in parsed)) {
      const msg =
        parsed && "error" in parsed
          ? parsed.error
          : `Media upload failed with HTTP ${res.status}`
      throw new ChatRelayError(res.status, msg, parsed)
    }

    return parsed.media
  }

  async downloadMedia(mediaId: string): Promise<{
    data: Uint8Array
    mediaType: string
    filename: string | null
  }> {
    if (!this.token) {
      throw new ChatRelayError(401, "Cannot download media without a relay token")
    }
    const res = await this.fetchImpl(
      `${this.serverUrl}/api/media/${encodeURIComponent(mediaId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.token}`,
        },
      }
    )
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      const msg =
        body && typeof body === "object" && "error" in body
          ? String((body as { error: unknown }).error)
          : `Media download failed with HTTP ${res.status}`
      throw new ChatRelayError(res.status, msg, body)
    }

    const buf = new Uint8Array(await res.arrayBuffer())
    const mediaType = res.headers.get("content-type") ?? "application/octet-stream"
    const disp = res.headers.get("content-disposition") ?? ""
    const filenameMatch = disp.match(/filename="([^"]+)"/i)
    return {
      data: buf,
      mediaType,
      filename: filenameMatch ? filenameMatch[1] : null,
    }
  }

  connect(
    options: { roomId?: string; lastSeqByRoom?: Record<string, number> } = {}
  ): Promise<void> {
    if (!this.token) {
      return Promise.reject(new ChatRelayError(401, "Relay token is required to connect"))
    }
    this.manuallyClosed = false
    this.connectRoomId = options.roomId
    if (options.roomId) {
      this.subscribedRooms.add(options.roomId)
    }
    if (options.lastSeqByRoom) {
      for (const [roomId, seq] of Object.entries(options.lastSeqByRoom)) {
        this.subscribedRooms.add(roomId)
        this.lastSeqByRoom.set(roomId, Math.max(0, seq))
      }
    }

    return this.openSocket(true)
  }

  connectWs(
    options: { roomId?: string; lastSeqByRoom?: Record<string, number> } = {}
  ): Promise<void> {
    return this.connect(options)
  }

  private openSocket(isInitial: boolean): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      try {
        this.ws.close()
      } catch {
        // Ignore close errors
      }
      this.ws = null
    }

    const token = this.token
    if (!token) {
      return Promise.reject(new ChatRelayError(401, "Missing relay token"))
    }

    this.setState("connecting")
    const wsUrl = toWebSocketUrl(this.serverUrl, {
      token,
      roomId: this.connectRoomId,
    })

    return new Promise<void>((resolve, reject) => {
      let settled = false
      const ws = new this.WebSocketImpl(wsUrl)
      this.ws = ws

      const finishResolve = () => {
        if (settled) return
        settled = true
        resolve()
      }

      const finishReject = (err: Error) => {
        if (settled) return
        settled = true
        reject(err)
      }

      ws.addEventListener("open", () => {
        this.reconnectAttempts = 0
        this.setState("open")
      })

      ws.addEventListener("message", (event) => {
        const raw = typeof event.data === "string" ? event.data : String(event.data ?? "")
        let parsed: RelayServerEvent
        try {
          parsed = JSON.parse(raw) as RelayServerEvent
        } catch {
          return
        }

        if (parsed.type === "connected") {
          for (const roomId of parsed.rooms) {
            this.subscribedRooms.add(roomId)
          }
          const shouldCatchUp =
            this.hasConnectedOnce ||
            [...this.lastSeqByRoom.values()].some((seq) => seq > 0)
          this.hasConnectedOnce = true
          this.emitEvent(parsed)

          if (shouldCatchUp) {
            void this.catchUpSubscribedRooms().finally(() => finishResolve())
          } else {
            finishResolve()
          }
          return
        }

        this.emitEvent(parsed)
        if (parsed.type === "message") {
          this.emitMessage(parsed.message)
        }
      })

      ws.addEventListener("error", () => {
        if (!settled) {
          finishReject(new ChatRelayError(0, "WebSocket connection failed"))
        }
      })

      ws.addEventListener("close", () => {
        if (this.ws === ws) {
          this.ws = null
        }
        this.setState("closed")
        if (!settled) {
          finishReject(new ChatRelayError(0, "WebSocket closed before connecting"))
        }
        if (!this.manuallyClosed && this.autoReconnect) {
          this.scheduleReconnect()
        } else if (!isInitial && !settled) {
          finishResolve()
        }
      })
    })
  }

  private async catchUpSubscribedRooms(): Promise<void> {
    for (const roomId of this.subscribedRooms) {
      const afterSeq = this.lastSeqByRoom.get(roomId)
      if (afterSeq === undefined) continue
      try {
        await this.catchUp(roomId, afterSeq, { emit: true })
      } catch {
        // Best-effort catch-up; next reconnect will retry from unchanged cursor
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.manuallyClosed) return
    const delay = Math.min(
      this.reconnectMaxDelayMs,
      this.reconnectBaseDelayMs * 2 ** this.reconnectAttempts
    )
    this.reconnectAttempts += 1
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.manuallyClosed) return
      void this.openSocket(false).catch(() => {
        // Close listener handles subsequent retry scheduling
      })
    }, delay)
    if (typeof this.reconnectTimer === "object" && "unref" in this.reconnectTimer) {
      this.reconnectTimer.unref()
    }
  }

  sendTyping(
    roomId: string,
    options: { isTyping?: boolean; botHandle?: string } = {}
  ): void {
    if (!this.isConnected() || !this.ws) return
    this.ws.send(
      JSON.stringify({
        type: "typing",
        roomId,
        isTyping: options.isTyping ?? true,
        botHandle: options.botHandle ?? null,
      })
    )
  }

  subscribeRoom(roomId: string): void {
    this.subscribedRooms.add(roomId)
    if (!this.isConnected() || !this.ws) return
    this.ws.send(JSON.stringify({ type: "subscribe", roomId }))
  }

  ping(): void {
    if (!this.isConnected() || !this.ws) return
    this.ws.send(JSON.stringify({ type: "ping" }))
  }

  disconnect(): void {
    this.manuallyClosed = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      const socket = this.ws
      this.ws = null
      try {
        socket.close(1000, "Client disconnected")
      } catch {
        // Ignore close errors
      }
    }
    this.setState("closed")
  }
}

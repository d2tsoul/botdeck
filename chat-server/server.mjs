import { timingSafeEqual } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { pathToFileURL } from "node:url"

import { createStore, StoreError } from "./store.mjs"
import { rejectUpgrade, upgradeWebSocket, WS_READY_STATE } from "./ws.mjs"

const MAX_JSON_BYTES = 256 * 1024
const DEFAULT_MAX_MEDIA_BYTES = 10 * 1024 * 1024

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8")
  const bufB = Buffer.from(String(b ?? ""), "utf8")
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  })
  res.end(body)
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  })
  res.end(html)
}

function readBodyBuffer(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let done = false

    req.on("data", (chunk) => {
      if (done) return
      total += chunk.length
      if (total > maxBytes) {
        done = true
        req.pause()
        reject(new StoreError(413, `Payload exceeds maximum size of ${maxBytes} bytes`))
        return
      }
      chunks.push(chunk)
    })

    req.on("end", () => {
      if (done) return
      done = true
      resolve(Buffer.concat(chunks))
    })

    req.on("error", (err) => {
      if (done) return
      done = true
      reject(err)
    })
  })
}

async function readJsonBody(req, maxBytes = MAX_JSON_BYTES) {
  const buf = await readBodyBuffer(req, maxBytes)
  if (buf.length === 0) return {}
  try {
    const parsed = JSON.parse(buf.toString("utf8"))
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new StoreError(400, "Request body must be a JSON object")
    }
    return parsed
  } catch (err) {
    if (err instanceof StoreError) throw err
    throw new StoreError(400, "Invalid JSON body")
  }
}

function extractBearerToken(req) {
  const header = String(req.headers.authorization || "")
  if (!header.toLowerCase().startsWith("bearer ")) return null
  const token = header.slice(7).trim()
  return token || null
}

function resolvePublicBaseUrl(req, configuredPublicUrl) {
  if (configuredPublicUrl) {
    return configuredPublicUrl.replace(/\/+$/, "")
  }
  const protoHeader = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim()
  const proto = protoHeader === "https" || protoHeader === "http" ? protoHeader : "http"
  const host = String(
    req.headers["x-forwarded-host"] || req.headers.host || "localhost:8080"
  )
    .split(",")[0]
    .trim()
  return `${proto}://${host}`
}

function renderLayout(title, bodyHtml) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0b0d12;
      color: #e6ebf5;
    }
    .card {
      width: 100%;
      max-width: 520px;
      background: #131722;
      border: 1px solid #242b3d;
      border-radius: 16px;
      padding: 28px;
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #8bb8ff;
      background: rgba(139, 184, 255, 0.12);
      border: 1px solid rgba(139, 184, 255, 0.25);
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 14px;
    }
    h1 { margin: 0 0 10px; font-size: 22px; line-height: 1.3; }
    p { margin: 0 0 16px; color: #a7b1c6; line-height: 1.55; font-size: 14px; }
    .field {
      margin: 14px 0;
      background: #0d1018;
      border: 1px solid #252d40;
      border-radius: 10px;
      padding: 12px 14px;
    }
    .label {
      display: block;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #7d89a3;
      margin-bottom: 6px;
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
      color: #e6ebf5;
      word-break: break-all;
    }
    button {
      flex-shrink: 0;
      background: #2b6ef3;
      color: #fff;
      border: 0;
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #3b7bff; }
    ol { margin: 14px 0 0; padding-left: 20px; color: #a7b1c6; font-size: 14px; line-height: 1.6; }
    .note {
      margin-top: 18px;
      padding-top: 14px;
      border-top: 1px solid #22293a;
      font-size: 12px;
      color: #7d89a3;
    }
  </style>
</head>
<body>
  <main class="card">
    ${bodyHtml}
  </main>
  <script>
    document.querySelectorAll("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const text = btn.getAttribute("data-copy") || "";
        try {
          await navigator.clipboard.writeText(text);
          const prev = btn.textContent;
          btn.textContent = "Copied";
          setTimeout(() => { btn.textContent = prev; }, 1500);
        } catch {}
      });
    });
  </script>
</body>
</html>`
}

export function createChatServer(options = {}) {
  const port = options.port ?? Number(process.env.PORT || 8080)
  const host = options.host ?? (process.env.HOST || "0.0.0.0")
  const dataDir =
    options.dataDir ?? (process.env.DATA_DIR || path.resolve(process.cwd(), "data"))
  const bootstrapSecret = options.bootstrapSecret ?? (process.env.BOOTSTRAP_SECRET || "")
  const publicUrl = options.publicUrl ?? (process.env.PUBLIC_URL || "")
  const maxMediaBytes = options.maxMediaBytes ?? DEFAULT_MAX_MEDIA_BYTES
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30_000

  const store = createStore(dataDir, { maxMediaBytes })

  // Active WS clients: Set of client records { conn, user, rooms: Set<string> }
  const clients = new Set()
  // roomId -> Set<client>
  const roomSubscribers = new Map()

  function addClientToRoom(client, roomId) {
    if (client.rooms.has(roomId)) return
    client.rooms.add(roomId)
    let set = roomSubscribers.get(roomId)
    if (!set) {
      set = new Set()
      roomSubscribers.set(roomId, set)
    }
    set.add(client)
  }

  function removeClient(client) {
    clients.delete(client)
    for (const roomId of client.rooms) {
      const set = roomSubscribers.get(roomId)
      if (set) {
        set.delete(client)
        if (set.size === 0) roomSubscribers.delete(roomId)
      }
      broadcastToRoom(
        roomId,
        {
          type: "presence",
          event: "offline",
          roomId,
          user: {
            id: client.user.id,
            handle: client.user.handle,
            displayName: client.user.displayName,
          },
        },
        client
      )
    }
    client.rooms.clear()
  }

  function broadcastToRoom(roomId, payload, excludeClient = null) {
    const set = roomSubscribers.get(roomId)
    if (!set || set.size === 0) return
    const encoded = JSON.stringify(payload)
    for (const client of set) {
      if (client === excludeClient) continue
      if (client.conn.readyState === WS_READY_STATE.OPEN) {
        client.conn.send(encoded)
      }
    }
  }

  function getOnlineUsersForRoom(roomId) {
    const set = roomSubscribers.get(roomId)
    if (!set) return []
    const seen = new Map()
    for (const client of set) {
      if (!seen.has(client.user.id)) {
        seen.set(client.user.id, {
          id: client.user.id,
          handle: client.user.handle,
          displayName: client.user.displayName,
        })
      }
    }
    return [...seen.values()]
  }

  function requireAuth(req) {
    const token = extractBearerToken(req)
    const user = store.getUserByToken(token)
    if (!user) {
      throw new StoreError(401, "Unauthorized")
    }
    return user
  }

  function requireRoomMember(roomId, userId) {
    if (!store.roomExists(roomId)) {
      throw new StoreError(404, "Room not found")
    }
    if (!store.isRoomMember(roomId, userId)) {
      throw new StoreError(403, "Forbidden: you are not a member of this room")
    }
  }

  async function handleRequest(req, res) {
    const method = req.method || "GET"
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`)
    const pathname = url.pathname

    // GET /health
    if (method === "GET" && pathname === "/health") {
      sendJson(res, 200, { ok: true, service: "ghost-chat-server" })
      return
    }

    // GET /
    if (method === "GET" && pathname === "/") {
      const baseUrl = resolvePublicBaseUrl(req, publicUrl)
      const html = renderLayout(
        "Ghost Chat Relay",
        `
        <span class="badge">Ghost Chat Relay · Online</span>
        <h1>Self-Hosted Shared Chat Relay</h1>
        <p>This server relays messages between Ghost users and their local bots. No AI models, prompts, or API keys are ever stored here — every participant's bots run on their own Mac.</p>
        <div class="field">
          <span class="label">Server URL</span>
          <div class="row">
            <code>${escapeHtml(baseUrl)}</code>
            <button type="button" data-copy="${escapeHtml(baseUrl)}">Copy</button>
          </div>
        </div>
        <p class="note">Health endpoint: <code>/health</code> · WebSocket stream: <code>/ws</code></p>
        `
      )
      sendHtml(res, 200, html)
      return
    }

    // GET /join/:code
    const joinPageMatch = method === "GET" && pathname.match(/^\/join\/([^/]+)$/)
    if (joinPageMatch) {
      const code = decodeURIComponent(joinPageMatch[1])
      const preview = store.getInvitePreview(code)
      const baseUrl = resolvePublicBaseUrl(req, publicUrl)
      if (!preview) {
        sendHtml(
          res,
          404,
          renderLayout(
            "Invite Not Found · Ghost Chat Relay",
            `<span class="badge">Invite Invalid</span>
             <h1>This invite link was not found</h1>
             <p>Ask the room owner to generate a fresh invite link from Ghost.</p>`
          )
        )
        return
      }
      if (!preview.valid) {
        sendHtml(
          res,
          410,
          renderLayout(
            "Invite Expired · Ghost Chat Relay",
            `<span class="badge">Invite Expired</span>
             <h1>This invite is no longer active</h1>
             <p>${preview.expired ? "This invite code has expired." : "This invite code has reached its maximum number of uses."} Ask the room owner for a new link.</p>`
          )
        )
        return
      }

      const html = renderLayout(
        `Join ${preview.roomName} · Ghost Chat Relay`,
        `
        <span class="badge">Room Invite</span>
        <h1>Join &ldquo;${escapeHtml(preview.roomName)}&rdquo; in Ghost</h1>
        <p>Connect your local Ghost app to chat with friends and their bots. Your bots stay local on your own machine — your API keys never leave your computer.</p>
        <div class="field">
          <span class="label">Relay Server URL</span>
          <div class="row">
            <code>${escapeHtml(baseUrl)}</code>
            <button type="button" data-copy="${escapeHtml(baseUrl)}">Copy URL</button>
          </div>
        </div>
        <div class="field">
          <span class="label">Invite Code</span>
          <div class="row">
            <code>${escapeHtml(preview.code)}</code>
            <button type="button" data-copy="${escapeHtml(preview.code)}">Copy Code</button>
          </div>
        </div>
        <ol>
          <li>Open Ghost on your Mac and go to <strong>Shared Chat</strong>.</li>
          <li>Paste the Relay Server URL and Invite Code above.</li>
          <li>Pick your handle and choose which local bots to bring into the room.</li>
        </ol>
        <p class="note">Chat relay only · Zero AI models or keys stored on this server.</p>
        `
      )
      sendHtml(res, 200, html)
      return
    }

    // POST /api/bootstrap
    if (method === "POST" && pathname === "/api/bootstrap") {
      if (store.countUsers() > 0) {
        throw new StoreError(409, "Server is already bootstrapped")
      }
      const body = await readJsonBody(req)
      if (bootstrapSecret) {
        const provided = req.headers["x-bootstrap-secret"] || body.bootstrapSecret || ""
        if (!safeEqual(provided, bootstrapSecret)) {
          throw new StoreError(403, "Invalid bootstrap secret")
        }
      }
      const created = store.createUser({
        handle: body.handle,
        displayName: body.displayName,
        role: "owner",
      })
      sendJson(res, 201, created)
      return
    }

    // GET /api/me
    if (method === "GET" && pathname === "/api/me") {
      const user = requireAuth(req)
      sendJson(res, 200, { user })
      return
    }

    // POST /api/rooms
    if (method === "POST" && pathname === "/api/rooms") {
      const user = requireAuth(req)
      const body = await readJsonBody(req)
      const room = store.createRoom({ name: body.name, createdBy: user.id })
      sendJson(res, 201, { room })
      return
    }

    // GET /api/rooms
    if (method === "GET" && pathname === "/api/rooms") {
      const user = requireAuth(req)
      const rooms = store.listRoomsForUser(user.id)
      sendJson(res, 200, { rooms })
      return
    }

    // POST /api/rooms/:roomId/invites
    const createInviteMatch =
      method === "POST" && pathname.match(/^\/api\/rooms\/([^/]+)\/invites$/)
    if (createInviteMatch) {
      const user = requireAuth(req)
      const roomId = decodeURIComponent(createInviteMatch[1])
      requireRoomMember(roomId, user.id)
      const body = await readJsonBody(req)
      const invite = store.createInvite({
        roomId,
        createdBy: user.id,
        maxUses: body.maxUses ?? 10,
        expiresInSeconds:
          body.expiresInSeconds === undefined ? 604800 : body.expiresInSeconds,
      })
      const baseUrl = resolvePublicBaseUrl(req, publicUrl)
      sendJson(res, 201, {
        invite,
        joinUrl: `${baseUrl}/join/${invite.code}`,
      })
      return
    }

    // POST /api/invites/:code/join
    const redeemMatch =
      method === "POST" && pathname.match(/^\/api\/invites\/([^/]+)\/join$/)
    if (redeemMatch) {
      const code = decodeURIComponent(redeemMatch[1])
      const bearer = extractBearerToken(req)
      let existingUser = null
      if (bearer) {
        existingUser = store.getUserByToken(bearer)
        if (!existingUser) {
          throw new StoreError(401, "Invalid bearer token")
        }
      }
      const body = await readJsonBody(req)
      const result = store.redeemInvite({
        code,
        existingUser,
        handle: body.handle,
        displayName: body.displayName,
      })
      broadcastToRoom(result.room.id, {
        type: "presence",
        event: "member_joined",
        roomId: result.room.id,
        user: {
          id: result.user.id,
          handle: result.user.handle,
          displayName: result.user.displayName,
        },
      })
      sendJson(res, 200, result)
      return
    }

    // POST /api/rooms/:roomId/bots
    const registerBotMatch =
      method === "POST" && pathname.match(/^\/api\/rooms\/([^/]+)\/bots$/)
    if (registerBotMatch) {
      const user = requireAuth(req)
      const roomId = decodeURIComponent(registerBotMatch[1])
      requireRoomMember(roomId, user.id)
      const body = await readJsonBody(req)
      const bot = store.registerBot({
        roomId,
        ownerUserId: user.id,
        handle: body.handle,
        displayName: body.displayName,
        glyph: body.glyph ?? "",
        avatarMediaId: body.avatarMediaId,
      })
      broadcastToRoom(roomId, {
        type: "bot_registered",
        roomId,
        bot,
      })
      sendJson(res, 201, { bot })
      return
    }

    // GET /api/rooms/:roomId/messages
    const listMessagesMatch =
      method === "GET" && pathname.match(/^\/api\/rooms\/([^/]+)\/messages$/)
    if (listMessagesMatch) {
      const user = requireAuth(req)
      const roomId = decodeURIComponent(listMessagesMatch[1])
      requireRoomMember(roomId, user.id)
      const afterSeq = url.searchParams.get("afterSeq") ?? "0"
      const limit = url.searchParams.get("limit") ?? "50"
      const result = store.listMessages({ roomId, afterSeq, limit })
      sendJson(res, 200, result)
      return
    }

    // POST /api/rooms/:roomId/messages
    const postMessageMatch =
      method === "POST" && pathname.match(/^\/api\/rooms\/([^/]+)\/messages$/)
    if (postMessageMatch) {
      const user = requireAuth(req)
      const roomId = decodeURIComponent(postMessageMatch[1])
      requireRoomMember(roomId, user.id)
      const body = await readJsonBody(req)

      const senderType = body.senderType ?? "human"
      let senderId = user.id
      let senderName = user.displayName

      if (senderType === "bot") {
        const bot = store.findBotInRoom({
          roomId,
          botId: body.botId,
          botHandle: body.botHandle,
        })
        if (!bot) {
          throw new StoreError(404, "Bot is not registered in this room")
        }
        if (bot.ownerUserId !== user.id) {
          throw new StoreError(
            403,
            "Forbidden: you can only post as a bot owned by your account"
          )
        }
        senderId = bot.id
        senderName = bot.displayName
      } else if (senderType !== "human") {
        throw new StoreError(400, 'senderType must be "human" or "bot"')
      }

      const message = store.createMessage({
        roomId,
        senderType,
        senderId,
        senderName,
        ownerUserId: user.id,
        text: body.text ?? "",
        mediaIds: body.mediaIds ?? [],
        replyToId: body.replyToId ?? null,
      })

      broadcastToRoom(roomId, {
        type: "message",
        roomId,
        message,
      })

      sendJson(res, 201, { message })
      return
    }

    // POST /api/rooms/:roomId/media
    const uploadMediaMatch =
      method === "POST" && pathname.match(/^\/api\/rooms\/([^/]+)\/media$/)
    if (uploadMediaMatch) {
      const user = requireAuth(req)
      const roomId = decodeURIComponent(uploadMediaMatch[1])
      requireRoomMember(roomId, user.id)

      const contentType = String(
        req.headers["content-type"] || "application/octet-stream"
      )
      let filename = String(req.headers["x-filename"] || "upload.bin")
      let mediaType = contentType.split(";")[0].trim() || "application/octet-stream"
      let data

      if (mediaType === "application/json") {
        // Allow base64 overhead (~1.37x) + small JSON envelope
        const body = await readJsonBody(req, Math.ceil(maxMediaBytes * 1.4) + 16_384)
        if (typeof body.dataBase64 !== "string" || !body.dataBase64) {
          throw new StoreError(400, "dataBase64 is required for JSON media uploads")
        }
        filename = body.filename || filename
        mediaType = body.mediaType || "application/octet-stream"
        data = Buffer.from(body.dataBase64, "base64")
      } else {
        data = await readBodyBuffer(req, maxMediaBytes)
      }

      const media = store.saveMedia({
        roomId,
        uploaderUserId: user.id,
        filename,
        mediaType,
        data,
      })
      sendJson(res, 201, { media })
      return
    }

    // GET /api/media/:mediaId
    const getMediaMatch = method === "GET" && pathname.match(/^\/api\/media\/([^/]+)$/)
    if (getMediaMatch) {
      const user = requireAuth(req)
      const mediaId = decodeURIComponent(getMediaMatch[1])
      const media = store.getMedia(mediaId)
      if (!media) {
        throw new StoreError(404, "Media not found")
      }
      if (!store.isRoomMember(media.roomId, user.id)) {
        throw new StoreError(403, "Forbidden: you are not a member of this room")
      }
      if (!fs.existsSync(media.fullPath)) {
        throw new StoreError(404, "Media file missing on disk")
      }
      const stat = fs.statSync(media.fullPath)
      res.writeHead(200, {
        "Content-Type": media.mediaType,
        "Content-Length": stat.size,
        "Content-Disposition": `inline; filename="${media.filename.replaceAll('"', "")}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=31536000, immutable",
      })
      fs.createReadStream(media.fullPath).pipe(res)
      return
    }

    sendJson(res, 404, { error: "Not found" })
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      if (res.headersSent) {
        res.end()
        return
      }
      if (err instanceof StoreError) {
        sendJson(res, err.status, { error: err.message })
        return
      }
      console.error("[ghost-chat-server] request error:", err)
      sendJson(res, 500, { error: "Internal server error" })
    })
  })

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`)
    if (url.pathname !== "/ws") {
      rejectUpgrade(socket, 404, "Not Found")
      return
    }

    const token = url.searchParams.get("token") || extractBearerToken(req)
    const user = store.getUserByToken(token)
    if (!user) {
      rejectUpgrade(socket, 401, "Unauthorized")
      return
    }

    const requestedRoomId = url.searchParams.get("roomId")
    let initialRooms = []
    if (requestedRoomId) {
      if (
        !store.roomExists(requestedRoomId) ||
        !store.isRoomMember(requestedRoomId, user.id)
      ) {
        rejectUpgrade(socket, 403, "Forbidden")
        return
      }
      initialRooms = [requestedRoomId]
    } else {
      initialRooms = store.listRoomsForUser(user.id).map((r) => r.id)
    }

    const conn = upgradeWebSocket(req, socket, head)
    if (!conn) return

    const client = { conn, user, rooms: new Set() }
    clients.add(client)
    for (const roomId of initialRooms) {
      addClientToRoom(client, roomId)
    }

    conn.sendJson({
      type: "connected",
      user: {
        id: user.id,
        handle: user.handle,
        displayName: user.displayName,
      },
      rooms: [...client.rooms],
    })

    for (const roomId of client.rooms) {
      broadcastToRoom(
        roomId,
        {
          type: "presence",
          event: "online",
          roomId,
          user: {
            id: user.id,
            handle: user.handle,
            displayName: user.displayName,
          },
        },
        client
      )
    }

    conn.on("message", (raw) => {
      if (typeof raw !== "string") return
      let msg
      try {
        msg = JSON.parse(raw)
      } catch {
        conn.sendJson({ type: "error", error: "Invalid JSON frame" })
        return
      }
      if (!msg || typeof msg !== "object") return

      if (msg.type === "ping") {
        conn.sendJson({ type: "pong", ts: Date.now() })
        return
      }

      if (msg.type === "subscribe" && typeof msg.roomId === "string") {
        if (!store.isRoomMember(msg.roomId, user.id)) {
          conn.sendJson({ type: "error", error: "Forbidden room subscription" })
          return
        }
        addClientToRoom(client, msg.roomId)
        conn.sendJson({
          type: "subscribed",
          roomId: msg.roomId,
          online: getOnlineUsersForRoom(msg.roomId),
        })
        return
      }

      if (msg.type === "typing" && typeof msg.roomId === "string") {
        if (!store.isRoomMember(msg.roomId, user.id)) return
        broadcastToRoom(
          msg.roomId,
          {
            type: "typing",
            roomId: msg.roomId,
            userId: user.id,
            handle: user.handle,
            displayName: user.displayName,
            botHandle: typeof msg.botHandle === "string" ? msg.botHandle : null,
            isTyping: msg.isTyping !== false,
          },
          client
        )
        return
      }

      if (msg.type === "presence" && typeof msg.roomId === "string") {
        if (!store.isRoomMember(msg.roomId, user.id)) return
        conn.sendJson({
          type: "presence",
          event: "snapshot",
          roomId: msg.roomId,
          online: getOnlineUsersForRoom(msg.roomId),
        })
      }
    })

    conn.on("close", () => {
      removeClient(client)
    })

    conn.on("error", () => {
      removeClient(client)
    })
  })

  const heartbeatTimer = setInterval(() => {
    const now = Date.now()
    for (const client of [...clients]) {
      if (now - client.conn.lastPongAt > heartbeatIntervalMs * 2.5) {
        client.conn.terminate()
        removeClient(client)
      } else {
        client.conn.ping()
      }
    }
  }, heartbeatIntervalMs)
  heartbeatTimer.unref()

  let closed = false

  function start() {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off("listening", onListening)
        reject(err)
      }
      const onListening = () => {
        server.off("error", onError)
        const addr = server.address()
        const boundPort = typeof addr === "object" && addr ? addr.port : port
        const displayHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host
        resolve({
          port: boundPort,
          host,
          url: `http://${displayHost}:${boundPort}`,
          wsUrl: `ws://${displayHost}:${boundPort}/ws`,
        })
      }
      server.once("error", onError)
      server.once("listening", onListening)
      server.listen(port, host)
    })
  }

  function close() {
    if (closed) return Promise.resolve()
    closed = true
    clearInterval(heartbeatTimer)
    for (const client of [...clients]) {
      try {
        client.conn.close(1001, "Server shutting down")
      } catch {
        client.conn.terminate()
      }
    }
    clients.clear()
    roomSubscribers.clear()

    return new Promise((resolve) => {
      if (!server.listening) {
        store.close()
        resolve()
        return
      }
      server.close(() => {
        store.close()
        resolve()
      })
    })
  }

  return {
    server,
    store,
    start,
    close,
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href

if (isMain) {
  const chatServer = createChatServer()
  chatServer
    .start()
    .then(({ host, port }) => {
      console.log(
        `[ghost-chat-server] listening on http://${host}:${port} (data: ${chatServer.store.dataDir})`
      )
    })
    .catch((err) => {
      console.error("[ghost-chat-server] failed to start:", err)
      process.exit(1)
    })

  const shutdown = () => {
    chatServer.close().finally(() => process.exit(0))
  }
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

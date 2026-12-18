import { DurableObject } from "cloudflare:workers"

const MAX_JSON_BYTES = 256 * 1024
const MAX_MEDIA_BYTES = 2 * 1024 * 1024 // 2 MB SQLite BLOB limit (no R2 needed)
const MAX_MESSAGE_TEXT_BYTES = 64 * 1024

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, X-Bootstrap-Secret, X-Filename",
  "Access-Control-Expose-Headers": "Content-Disposition, Content-Type, Content-Length",
  "Access-Control-Max-Age": "86400",
}

class RelayError extends Error {
  constructor(status, message) {
    super(message)
    this.name = "RelayError"
    this.status = status
  }
}

function bytesToHex(bytes) {
  let out = ""
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0")
  }
  return out
}

function bytesToBase64Url(bytes) {
  let binary = ""
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
}

function base64ToBytes(base64) {
  const cleaned = String(base64).replace(/\s+/g, "")
  let binary
  try {
    binary = atob(cleaned)
  } catch {
    throw new RelayError(400, "Invalid base64 media payload")
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function randomBytes(length) {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return bytes
}

async function hashToken(rawToken) {
  const bytes = new TextEncoder().encode(String(rawToken))
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return bytesToHex(new Uint8Array(digest))
}

async function safeEqual(a, b) {
  const encoder = new TextEncoder()
  const strA = String(a ?? "")
  const strB = String(b ?? "")
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(strA)),
    crypto.subtle.digest("SHA-256", encoder.encode(strB)),
  ])
  const bytesA = new Uint8Array(hashA)
  const bytesB = new Uint8Array(hashB)
  let diff = 0
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i]
  }
  return diff === 0 && strA.length === strB.length
}

function generateToken() {
  return `ghost_relay_${bytesToBase64Url(randomBytes(24))}`
}

function generateId(prefix) {
  return `${prefix}_${bytesToHex(randomBytes(8))}`
}

function generateInviteCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const bytes = randomBytes(10)
  let out = ""
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length]
  }
  return out
}

function normalizeHandle(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleaned)) {
    throw new RelayError(
      400,
      "Handle must be 1-32 characters using lowercase letters, numbers, '-' or '_'"
    )
  }
  return cleaned
}

function sanitizeFilename(raw) {
  const trimmed = String(raw ?? "file").trim()
  const base = trimmed.split(/[/\\]/).pop() || "file"
  const cleaned = base.replace(/[^\w.\-() ]+/g, "_").slice(0, 128)
  return cleaned || "file"
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function extractBearerToken(request) {
  const header = String(request.headers.get("authorization") || "")
  if (!header.toLowerCase().startsWith("bearer ")) return null
  const token = header.slice(7).trim()
  return token || null
}

function resolvePublicBaseUrl(request, configuredPublicUrl) {
  if (configuredPublicUrl) {
    return String(configuredPublicUrl).trim().replace(/\/+$/, "")
  }
  const url = new URL(request.url)
  const forwardedProto = String(request.headers.get("x-forwarded-proto") || "")
    .split(",")[0]
    .trim()
  const forwardedHost = String(request.headers.get("x-forwarded-host") || "")
    .split(",")[0]
    .trim()
  if (forwardedHost) {
    const proto =
      forwardedProto === "https" || forwardedProto === "http"
        ? forwardedProto
        : url.protocol.replace(/:$/, "")
    return `${proto}://${forwardedHost}`
  }
  return url.origin
}

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  })
}

function htmlResponse(status, html) {
  return new Response(html, {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  })
}

async function readBodyBytes(request, maxBytes) {
  const contentLength = Number(request.headers.get("content-length") || "0")
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new RelayError(413, `Payload exceeds maximum size of ${maxBytes} bytes`)
  }
  const buffer = await request.arrayBuffer()
  if (buffer.byteLength > maxBytes) {
    throw new RelayError(413, `Payload exceeds maximum size of ${maxBytes} bytes`)
  }
  return new Uint8Array(buffer)
}

async function readJsonBody(request, maxBytes = MAX_JSON_BYTES) {
  const bytes = await readBodyBytes(request, maxBytes)
  if (bytes.byteLength === 0) return {}
  let parsed
  try {
    const text = new TextDecoder().decode(bytes)
    parsed = JSON.parse(text)
  } catch {
    throw new RelayError(400, "Invalid JSON body")
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new RelayError(400, "Request body must be a JSON object")
  }
  return parsed
}

function mapUserRow(row) {
  if (!row) return null
  return {
    id: row.id,
    handle: row.handle,
    displayName: row.display_name,
    role: row.role,
    createdAt: Number(row.created_at),
  }
}

function mapBotRow(row) {
  const avatarMediaId = row.avatar_media_id ?? null
  return {
    id: row.id,
    roomId: row.room_id,
    ownerUserId: row.owner_user_id,
    handle: row.handle,
    displayName: row.display_name,
    glyph: row.glyph,
    avatarMediaId,
    avatarUrl: avatarMediaId ? `/api/media/${avatarMediaId}` : null,
    createdAt: Number(row.created_at),
  }
}

function mapMessageRow(row) {
  let mediaIds = []
  try {
    const parsed = JSON.parse(row.media_ids || "[]")
    if (Array.isArray(parsed)) mediaIds = parsed
  } catch {
    mediaIds = []
  }
  return {
    seq: Number(row.seq),
    id: row.id,
    roomId: row.room_id,
    senderType: row.sender_type,
    senderId: row.sender_id,
    senderName: row.sender_name,
    ownerUserId: row.owner_user_id,
    text: row.text,
    mediaIds,
    replyToId: row.reply_to_id ?? null,
    createdAt: Number(row.created_at),
  }
}

function mapInviteRow(row) {
  if (!row) return null
  return {
    code: row.code,
    roomId: row.room_id,
    createdBy: row.created_by,
    maxUses: Number(row.max_uses),
    uses: Number(row.uses),
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    createdAt: Number(row.created_at),
  }
}

function mapMediaRow(row) {
  if (!row) return null
  return {
    id: row.id,
    roomId: row.room_id,
    uploaderUserId: row.uploader_user_id,
    filename: row.filename,
    mediaType: row.media_type,
    sizeBytes: Number(row.size_bytes),
    url: `/api/media/${row.id}`,
    createdAt: Number(row.created_at),
  }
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
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
      background: #141416;
      color: #ededef;
    }
    .card {
      width: 100%;
      max-width: 540px;
      background: #1b1b1f;
      border: 1px solid #2b2b31;
      border-radius: 14px;
      padding: 28px;
      box-shadow: 0 20px 52px rgba(0, 0, 0, 0.48);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #a5b4fc;
      background: rgba(129, 140, 248, 0.12);
      border: 1px solid rgba(129, 140, 248, 0.28);
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 14px;
    }
    h1 { margin: 0 0 10px; font-size: 21px; line-height: 1.3; font-weight: 600; }
    p { margin: 0 0 16px; color: #a1a1aa; line-height: 1.55; font-size: 14px; }
    .field {
      margin: 12px 0;
      background: #141416;
      border: 1px solid #27272d;
      border-radius: 10px;
      padding: 12px 14px;
    }
    .label {
      display: block;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #71717a;
      margin-bottom: 6px;
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, "JetBrains Mono", Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
      color: #f4f4f5;
      word-break: break-all;
    }
    button {
      flex-shrink: 0;
      background: #ededef;
      color: #141416;
      border: 0;
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #ffffff; }
    ol { margin: 14px 0 0; padding-left: 20px; color: #a1a1aa; font-size: 14px; line-height: 1.65; }
    strong { color: #ededef; }
    .note {
      margin-top: 18px;
      padding-top: 14px;
      border-top: 1px solid #27272d;
      font-size: 12px;
      color: #71717a;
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

export class ChatHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.initSchema()
  }

  initSchema() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        handle TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
        created_at INTEGER NOT NULL
      )
    `)

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        last_seq INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )
    `)

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS room_members (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
        joined_at INTEGER NOT NULL,
        PRIMARY KEY (room_id, user_id)
      )
    `)

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS invites (
        code TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        max_uses INTEGER NOT NULL DEFAULT 10,
        uses INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER,
        created_at INTEGER NOT NULL
      )
    `)

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS bots (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        glyph TEXT NOT NULL DEFAULT '',
        avatar_media_id TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE (room_id, handle)
      )
    `)

    // Migrate existing bots tables created before avatar_media_id existed
    const botColumns = this.sql.exec("PRAGMA table_info(bots)").toArray()
    if (!botColumns.some((col) => col.name === "avatar_media_id")) {
      this.sql.exec("ALTER TABLE bots ADD COLUMN avatar_media_id TEXT")
    }

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        sender_type TEXT NOT NULL CHECK (sender_type IN ('human', 'bot')),
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        media_ids TEXT NOT NULL DEFAULT '[]',
        reply_to_id TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE (room_id, seq)
      )
    `)

    this.sql.exec(`
      CREATE INDEX IF NOT EXISTS idx_messages_room_seq
        ON messages (room_id, seq)
    `)

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS media (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        uploader_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        media_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        data BLOB NOT NULL,
        created_at INTEGER NOT NULL
      )
    `)
  }

  sqlGet(query, ...params) {
    const rows = this.sql.exec(query, ...params).toArray()
    return rows.length > 0 ? rows[0] : null
  }

  sqlAll(query, ...params) {
    return this.sql.exec(query, ...params).toArray()
  }

  countUsers() {
    const row = this.sqlGet("SELECT COUNT(*) AS count FROM users")
    return Number(row?.count ?? 0)
  }

  async getUserByToken(rawToken) {
    if (!rawToken) return null
    const digest = await hashToken(rawToken)
    const row = this.sqlGet(
      "SELECT id, handle, display_name, role, created_at FROM users WHERE token_hash = ?",
      digest
    )
    return mapUserRow(row)
  }

  async requireAuth(request) {
    const token = extractBearerToken(request)
    const user = await this.getUserByToken(token)
    if (!user) {
      throw new RelayError(401, "Unauthorized")
    }
    return user
  }

  roomExists(roomId) {
    return Boolean(this.sqlGet("SELECT 1 AS ok FROM rooms WHERE id = ?", roomId))
  }

  isRoomMember(roomId, userId) {
    return Boolean(
      this.sqlGet(
        "SELECT 1 AS ok FROM room_members WHERE room_id = ? AND user_id = ?",
        roomId,
        userId
      )
    )
  }

  requireRoomMember(roomId, userId) {
    if (!this.roomExists(roomId)) {
      throw new RelayError(404, "Room not found")
    }
    if (!this.isRoomMember(roomId, userId)) {
      throw new RelayError(403, "Forbidden: you are not a member of this room")
    }
  }

  insertUserSync({ handle, displayName, role = "member", id, tokenHash, now }) {
    const normalized = normalizeHandle(handle)
    const cleanName = String(displayName ?? "").trim()
    if (!cleanName || cleanName.length > 64) {
      throw new RelayError(400, "Display name must be between 1 and 64 characters")
    }
    if (role !== "owner" && role !== "member") {
      throw new RelayError(400, "Invalid user role")
    }

    const existing = this.sqlGet("SELECT id FROM users WHERE handle = ?", normalized)
    if (existing) {
      throw new RelayError(409, `Handle "@${normalized}" is already taken`)
    }

    this.sql.exec(
      `INSERT INTO users (id, handle, display_name, token_hash, role, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      normalized,
      cleanName,
      tokenHash,
      role,
      now
    )

    return {
      id,
      handle: normalized,
      displayName: cleanName,
      role,
      createdAt: now,
    }
  }

  hydrateRoom(roomRow) {
    if (!roomRow) return null
    const memberRows = this.sqlAll(
      `SELECT rm.user_id, rm.role, rm.joined_at, u.handle, u.display_name
       FROM room_members rm
       JOIN users u ON u.id = rm.user_id
       WHERE rm.room_id = ?
       ORDER BY rm.joined_at ASC`,
      roomRow.id
    )

    const botRows = this.sqlAll(
      `SELECT id, room_id, owner_user_id, handle, display_name, glyph, avatar_media_id, created_at
       FROM bots
       WHERE room_id = ?
       ORDER BY created_at ASC`,
      roomRow.id
    )

    return {
      id: roomRow.id,
      name: roomRow.name,
      createdBy: roomRow.created_by,
      createdAt: Number(roomRow.created_at),
      lastSeq: Number(roomRow.last_seq ?? 0),
      members: memberRows.map((m) => ({
        userId: m.user_id,
        handle: m.handle,
        displayName: m.display_name,
        role: m.role,
        joinedAt: Number(m.joined_at),
      })),
      bots: botRows.map(mapBotRow),
    }
  }

  getRoom(roomId) {
    const row = this.sqlGet(
      "SELECT id, name, created_by, last_seq, created_at FROM rooms WHERE id = ?",
      roomId
    )
    return this.hydrateRoom(row)
  }

  listRoomsForUser(userId) {
    const rows = this.sqlAll(
      `SELECT r.id, r.name, r.created_by, r.last_seq, r.created_at
       FROM rooms r
       JOIN room_members rm ON rm.room_id = r.id
       WHERE rm.user_id = ?
       ORDER BY r.created_at ASC`,
      userId
    )
    return rows.map((row) => this.hydrateRoom(row))
  }

  listRoomIdsForUser(userId) {
    const rows = this.sqlAll(
      "SELECT room_id FROM room_members WHERE user_id = ? ORDER BY joined_at ASC",
      userId
    )
    return rows.map((r) => r.room_id)
  }

  createRoom({ name, createdBy }) {
    const cleanName = String(name ?? "").trim()
    if (!cleanName || cleanName.length > 80) {
      throw new RelayError(400, "Room name must be between 1 and 80 characters")
    }
    const id = generateId("rm")
    const now = Date.now()
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        "INSERT INTO rooms (id, name, created_by, last_seq, created_at) VALUES (?, ?, ?, 0, ?)",
        id,
        cleanName,
        createdBy,
        now
      )
      this.sql.exec(
        "INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
        id,
        createdBy,
        now
      )
    })
    return this.getRoom(id)
  }

  createInvite({ roomId, createdBy, maxUses = 10, expiresInSeconds = 604800 }) {
    if (!this.roomExists(roomId)) {
      throw new RelayError(404, "Room not found")
    }
    const parsedMaxUses = Number(maxUses)
    if (!Number.isInteger(parsedMaxUses) || parsedMaxUses < 1 || parsedMaxUses > 1000) {
      throw new RelayError(400, "maxUses must be an integer between 1 and 1000")
    }

    const now = Date.now()
    let expiresAt = null
    if (expiresInSeconds !== null && expiresInSeconds !== undefined) {
      const secs = Number(expiresInSeconds)
      if (!Number.isFinite(secs) || secs <= 0) {
        throw new RelayError(400, "expiresInSeconds must be a positive number")
      }
      expiresAt = now + Math.floor(secs * 1000)
    }

    const code = generateInviteCode()
    this.sql.exec(
      `INSERT INTO invites (code, room_id, created_by, max_uses, uses, expires_at, created_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)`,
      code,
      roomId,
      createdBy,
      parsedMaxUses,
      expiresAt,
      now
    )

    return mapInviteRow(this.sqlGet("SELECT * FROM invites WHERE code = ?", code))
  }

  getInvitePreview(code) {
    const cleanCode = String(code ?? "")
      .trim()
      .toUpperCase()
    const row = this.sqlGet(
      `SELECT i.*, r.name AS room_name
       FROM invites i
       JOIN rooms r ON r.id = i.room_id
       WHERE i.code = ?`,
      cleanCode
    )
    if (!row) return null
    const now = Date.now()
    const expired = row.expires_at !== null && Number(row.expires_at) <= now
    const exhausted = Number(row.uses) >= Number(row.max_uses)
    return {
      ...mapInviteRow(row),
      roomName: row.room_name,
      valid: !expired && !exhausted,
      expired,
      exhausted,
    }
  }

  async redeemInvite({ code, existingUser = null, handle, displayName }) {
    const cleanCode = String(code ?? "")
      .trim()
      .toUpperCase()

    // Pre-compute async Web Crypto hash before entering transactionSync
    let preparedNewUser = null
    if (!existingUser) {
      const token = generateToken()
      const tokenHash = await hashToken(token)
      preparedNewUser = {
        id: generateId("usr"),
        token,
        tokenHash,
      }
    }

    return this.ctx.storage.transactionSync(() => {
      const invite = this.sqlGet("SELECT * FROM invites WHERE code = ?", cleanCode)
      if (!invite) {
        throw new RelayError(404, "Invite code not found")
      }
      const now = Date.now()
      if (invite.expires_at !== null && Number(invite.expires_at) <= now) {
        throw new RelayError(410, "Invite code has expired")
      }
      if (Number(invite.uses) >= Number(invite.max_uses)) {
        throw new RelayError(410, "Invite code has reached its maximum uses")
      }

      let user = existingUser
      let token = null
      if (!user && preparedNewUser) {
        user = this.insertUserSync({
          handle,
          displayName,
          role: "member",
          id: preparedNewUser.id,
          tokenHash: preparedNewUser.tokenHash,
          now,
        })
        token = preparedNewUser.token
      }

      const alreadyMember = this.isRoomMember(invite.room_id, user.id)
      if (!alreadyMember) {
        this.sql.exec(
          `INSERT INTO room_members (room_id, user_id, role, joined_at)
           VALUES (?, ?, 'member', ?)`,
          invite.room_id,
          user.id,
          now
        )
        this.sql.exec("UPDATE invites SET uses = uses + 1 WHERE code = ?", cleanCode)
      }

      const room = this.getRoom(invite.room_id)
      return { user, token, room }
    })
  }

  resolveAvatarMediaId(roomId, avatarMediaId) {
    if (avatarMediaId === undefined) return undefined
    if (avatarMediaId === null || avatarMediaId === "") return null
    if (typeof avatarMediaId !== "string") {
      throw new RelayError(400, "avatarMediaId must be a string or null")
    }
    const cleanId = avatarMediaId.trim()
    if (!cleanId) return null
    if (!/^med_[a-f0-9]+$/.test(cleanId)) {
      throw new RelayError(400, `Invalid avatarMediaId "${cleanId}"`)
    }
    const mediaRow = this.sqlGet(
      "SELECT room_id, media_type FROM media WHERE id = ?",
      cleanId
    )
    if (!mediaRow || mediaRow.room_id !== roomId) {
      throw new RelayError(400, `Invalid avatarMediaId "${cleanId}" for this room`)
    }
    if (
      !String(mediaRow.media_type || "")
        .toLowerCase()
        .startsWith("image/")
    ) {
      throw new RelayError(400, "Bot avatar media must be an image")
    }
    return cleanId
  }

  registerBot({ roomId, ownerUserId, handle, displayName, glyph = "", avatarMediaId }) {
    if (!this.roomExists(roomId)) {
      throw new RelayError(404, "Room not found")
    }
    const normalized = normalizeHandle(handle)
    const cleanName = String(displayName ?? "").trim()
    if (!cleanName || cleanName.length > 64) {
      throw new RelayError(400, "Bot displayName must be between 1 and 64 characters")
    }
    const cleanGlyph = String(glyph ?? "")
      .trim()
      .slice(0, 64)
    const resolvedAvatarMediaId = this.resolveAvatarMediaId(roomId, avatarMediaId)

    const existing = this.sqlGet(
      "SELECT * FROM bots WHERE room_id = ? AND handle = ?",
      roomId,
      normalized
    )

    if (existing) {
      if (existing.owner_user_id !== ownerUserId) {
        throw new RelayError(
          409,
          `Bot handle "@${normalized}" is already registered by another member in this room`
        )
      }
      const nextAvatarMediaId =
        resolvedAvatarMediaId === undefined
          ? (existing.avatar_media_id ?? null)
          : resolvedAvatarMediaId
      this.sql.exec(
        "UPDATE bots SET display_name = ?, glyph = ?, avatar_media_id = ? WHERE id = ?",
        cleanName,
        cleanGlyph,
        nextAvatarMediaId,
        existing.id
      )
      return mapBotRow(this.sqlGet("SELECT * FROM bots WHERE id = ?", existing.id))
    }

    const id = generateId("bot")
    const now = Date.now()
    this.sql.exec(
      `INSERT INTO bots (id, room_id, owner_user_id, handle, display_name, glyph, avatar_media_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      roomId,
      ownerUserId,
      normalized,
      cleanName,
      cleanGlyph,
      resolvedAvatarMediaId ?? null,
      now
    )

    return mapBotRow(this.sqlGet("SELECT * FROM bots WHERE id = ?", id))
  }

  findBotInRoom({ roomId, botId, botHandle }) {
    if (botId) {
      const row = this.sqlGet(
        "SELECT * FROM bots WHERE room_id = ? AND id = ?",
        roomId,
        botId
      )
      return row ? mapBotRow(row) : null
    }
    if (botHandle) {
      const normalized = normalizeHandle(botHandle)
      const row = this.sqlGet(
        "SELECT * FROM bots WHERE room_id = ? AND handle = ?",
        roomId,
        normalized
      )
      return row ? mapBotRow(row) : null
    }
    return null
  }

  createMessage({
    roomId,
    senderType,
    senderId,
    senderName,
    ownerUserId,
    text,
    mediaIds = [],
    replyToId = null,
  }) {
    const cleanText = String(text ?? "")
    const textBytes = new TextEncoder().encode(cleanText).byteLength
    if (textBytes > MAX_MESSAGE_TEXT_BYTES) {
      throw new RelayError(400, "Message text exceeds 64 KB limit")
    }
    const cleanMediaIds = Array.isArray(mediaIds)
      ? mediaIds.map((id) => String(id).trim()).filter(Boolean)
      : []

    if (!cleanText.trim() && cleanMediaIds.length === 0) {
      throw new RelayError(400, "Message must contain text or at least one mediaId")
    }

    for (const mediaId of cleanMediaIds) {
      const mediaRow = this.sqlGet("SELECT room_id FROM media WHERE id = ?", mediaId)
      if (!mediaRow || mediaRow.room_id !== roomId) {
        throw new RelayError(400, `Invalid mediaId "${mediaId}" for this room`)
      }
    }

    const id = generateId("msg")
    const now = Date.now()
    const serializedMedia = JSON.stringify(cleanMediaIds)
    const cleanReplyTo = replyToId ? String(replyToId) : null

    const row = this.ctx.storage.transactionSync(() => {
      const room = this.sqlGet("SELECT last_seq FROM rooms WHERE id = ?", roomId)
      if (!room) {
        throw new RelayError(404, "Room not found")
      }
      const nextSeq = Number(room.last_seq ?? 0) + 1
      this.sql.exec("UPDATE rooms SET last_seq = ? WHERE id = ?", nextSeq, roomId)
      this.sql.exec(
        `INSERT INTO messages
         (id, seq, room_id, sender_type, sender_id, sender_name, owner_user_id, text, media_ids, reply_to_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        nextSeq,
        roomId,
        senderType,
        senderId,
        senderName,
        ownerUserId,
        cleanText,
        serializedMedia,
        cleanReplyTo,
        now
      )
      return this.sqlGet("SELECT * FROM messages WHERE id = ?", id)
    })

    return mapMessageRow(row)
  }

  listMessages({ roomId, afterSeq = 0, limit = 50 }) {
    const parsedAfter = Math.max(0, Number.parseInt(String(afterSeq ?? 0), 10) || 0)
    const parsedLimit = Math.min(
      200,
      Math.max(1, Number.parseInt(String(limit ?? 50), 10) || 50)
    )

    const rows = this.sqlAll(
      `SELECT * FROM messages
       WHERE room_id = ? AND seq > ?
       ORDER BY seq ASC
       LIMIT ?`,
      roomId,
      parsedAfter,
      parsedLimit + 1
    )

    const hasMore = rows.length > parsedLimit
    const slice = hasMore ? rows.slice(0, parsedLimit) : rows
    const messages = slice.map(mapMessageRow)
    const lastSeq = messages.length > 0 ? messages[messages.length - 1].seq : parsedAfter

    return { messages, lastSeq, hasMore }
  }

  saveMedia({ roomId, uploaderUserId, filename, mediaType, data }) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    if (bytes.byteLength === 0) {
      throw new RelayError(400, "Uploaded media cannot be empty")
    }
    if (bytes.byteLength > MAX_MEDIA_BYTES) {
      throw new RelayError(
        413,
        `Media exceeds maximum size of ${MAX_MEDIA_BYTES} bytes (2 MB limit on Workers SQLite)`
      )
    }

    const id = generateId("med")
    const cleanFilename = sanitizeFilename(filename)
    const cleanMediaType =
      String(mediaType || "application/octet-stream")
        .split(";")[0]
        .trim()
        .slice(0, 128) || "application/octet-stream"
    const now = Date.now()

    this.sql.exec(
      `INSERT INTO media
       (id, room_id, uploader_user_id, filename, media_type, size_bytes, data, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      roomId,
      uploaderUserId,
      cleanFilename,
      cleanMediaType,
      bytes.byteLength,
      bytes,
      now
    )

    const row = this.sqlGet(
      `SELECT id, room_id, uploader_user_id, filename, media_type, size_bytes, created_at
       FROM media WHERE id = ?`,
      id
    )
    return mapMediaRow(row)
  }

  getMedia(mediaId) {
    if (!/^med_[a-f0-9]+$/.test(String(mediaId ?? ""))) {
      return null
    }
    const row = this.sqlGet("SELECT * FROM media WHERE id = ?", mediaId)
    if (!row) return null
    const raw = row.data
    const bytes =
      raw instanceof Uint8Array
        ? raw
        : raw instanceof ArrayBuffer
          ? new Uint8Array(raw)
          : new Uint8Array(0)
    return {
      ...mapMediaRow(row),
      data: bytes,
    }
  }

  getWsMeta(ws) {
    try {
      const meta = ws.deserializeAttachment()
      if (!meta || typeof meta !== "object") return null
      if (!Array.isArray(meta.rooms)) {
        meta.rooms = []
      }
      return meta
    } catch {
      return null
    }
  }

  sendWsJson(ws, payload) {
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // Ignore send errors on closing sockets
    }
  }

  broadcastToRoom(roomId, payload, excludeWs = null) {
    const encoded = JSON.stringify(payload)
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === excludeWs) continue
      const meta = this.getWsMeta(ws)
      if (!meta || !meta.rooms.includes(roomId)) continue
      try {
        ws.send(encoded)
      } catch {
        // Ignore broken sockets; close/error handler will clean them up
      }
    }
  }

  getOnlineUsersForRoom(roomId) {
    const seen = new Map()
    for (const ws of this.ctx.getWebSockets()) {
      const meta = this.getWsMeta(ws)
      if (!meta || !meta.rooms.includes(roomId)) continue
      if (!seen.has(meta.userId)) {
        seen.set(meta.userId, {
          id: meta.userId,
          handle: meta.handle,
          displayName: meta.displayName,
        })
      }
    }
    return [...seen.values()]
  }

  handleWsDisconnect(ws) {
    const meta = this.getWsMeta(ws)
    if (!meta || !Array.isArray(meta.rooms) || meta.rooms.length === 0) return
    const rooms = [...meta.rooms]
    try {
      ws.serializeAttachment({ ...meta, rooms: [] })
    } catch {
      // Socket may already be closed
    }
    for (const roomId of rooms) {
      this.broadcastToRoom(
        roomId,
        {
          type: "presence",
          event: "offline",
          roomId,
          user: {
            id: meta.userId,
            handle: meta.handle,
            displayName: meta.displayName,
          },
        },
        ws
      )
    }
  }

  async handleWebSocketUpgrade(request, url) {
    const upgradeHeader = request.headers.get("upgrade") || ""
    if (upgradeHeader.toLowerCase() !== "websocket") {
      return jsonResponse(426, { error: "Expected WebSocket upgrade" })
    }

    const token = url.searchParams.get("token") || extractBearerToken(request)
    const user = await this.getUserByToken(token)
    if (!user) {
      return jsonResponse(401, { error: "Unauthorized" })
    }

    const requestedRoomId = url.searchParams.get("roomId")
    let initialRooms = []
    if (requestedRoomId) {
      if (
        !this.roomExists(requestedRoomId) ||
        !this.isRoomMember(requestedRoomId, user.id)
      ) {
        return jsonResponse(403, { error: "Forbidden" })
      }
      initialRooms = [requestedRoomId]
    } else {
      initialRooms = this.listRoomIdsForUser(user.id)
    }

    const pair = new globalThis.WebSocketPair()
    const [client, server] = Object.values(pair)
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({
      userId: user.id,
      handle: user.handle,
      displayName: user.displayName,
      rooms: initialRooms,
    })

    this.sendWsJson(server, {
      type: "connected",
      user: {
        id: user.id,
        handle: user.handle,
        displayName: user.displayName,
      },
      rooms: initialRooms,
    })

    for (const roomId of initialRooms) {
      this.broadcastToRoom(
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
        server
      )
    }

    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string") return
    let msg
    try {
      msg = JSON.parse(raw)
    } catch {
      this.sendWsJson(ws, { type: "error", error: "Invalid JSON frame" })
      return
    }
    if (!msg || typeof msg !== "object") return

    const meta = this.getWsMeta(ws)
    if (!meta) return

    if (msg.type === "ping") {
      this.sendWsJson(ws, { type: "pong", ts: Date.now() })
      return
    }

    if (msg.type === "subscribe" && typeof msg.roomId === "string") {
      if (!this.isRoomMember(msg.roomId, meta.userId)) {
        this.sendWsJson(ws, { type: "error", error: "Forbidden room subscription" })
        return
      }
      if (!meta.rooms.includes(msg.roomId)) {
        meta.rooms = [...meta.rooms, msg.roomId]
        ws.serializeAttachment(meta)
      }
      this.sendWsJson(ws, {
        type: "subscribed",
        roomId: msg.roomId,
        online: this.getOnlineUsersForRoom(msg.roomId),
      })
      return
    }

    if (msg.type === "unsubscribe" && typeof msg.roomId === "string") {
      if (meta.rooms.includes(msg.roomId)) {
        meta.rooms = meta.rooms.filter((id) => id !== msg.roomId)
        ws.serializeAttachment(meta)
        this.broadcastToRoom(
          msg.roomId,
          {
            type: "presence",
            event: "offline",
            roomId: msg.roomId,
            user: {
              id: meta.userId,
              handle: meta.handle,
              displayName: meta.displayName,
            },
          },
          ws
        )
      }
      this.sendWsJson(ws, {
        type: "unsubscribed",
        roomId: msg.roomId,
      })
      return
    }

    if (msg.type === "typing" && typeof msg.roomId === "string") {
      if (!this.isRoomMember(msg.roomId, meta.userId)) return
      this.broadcastToRoom(
        msg.roomId,
        {
          type: "typing",
          roomId: msg.roomId,
          userId: meta.userId,
          handle: meta.handle,
          displayName: meta.displayName,
          botHandle: typeof msg.botHandle === "string" ? msg.botHandle : null,
          isTyping: msg.isTyping !== false,
        },
        ws
      )
      return
    }

    if (msg.type === "presence" && typeof msg.roomId === "string") {
      if (!this.isRoomMember(msg.roomId, meta.userId)) return
      this.sendWsJson(ws, {
        type: "presence",
        event: "snapshot",
        roomId: msg.roomId,
        online: this.getOnlineUsersForRoom(msg.roomId),
      })
    }
  }

  async webSocketClose(ws, code, reason) {
    this.handleWsDisconnect(ws)
    try {
      ws.close(code || 1000, reason || "")
    } catch {
      // Ignore already-closed sockets
    }
  }

  async webSocketError(ws) {
    this.handleWsDisconnect(ws)
    try {
      ws.close(1011, "WebSocket error")
    } catch {
      // Ignore already-closed sockets
    }
  }

  async handleHttpRequest(request) {
    const method = request.method || "GET"
    const url = new URL(request.url)
    const pathname = url.pathname

    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    // GET /health
    if (method === "GET" && pathname === "/health") {
      return jsonResponse(200, {
        ok: true,
        service: "ghost-chat-server",
        runtime: "cloudflare-workers",
      })
    }

    // GET /ws
    if (method === "GET" && pathname === "/ws") {
      return this.handleWebSocketUpgrade(request, url)
    }

    // GET /
    if (method === "GET" && pathname === "/") {
      const baseUrl = resolvePublicBaseUrl(request, this.env.PUBLIC_URL)
      const html = renderLayout(
        "Ghost Chat Relay",
        `
        <span class="badge">Ghost Chat Relay · Online</span>
        <h1>Self-Hosted Shared Chat Relay</h1>
        <p>This Cloudflare Workers relay forwards messages between Ghost users and their local bots. No AI models, prompts, or API keys are ever stored here — every participant's bots run on their own Mac.</p>
        <div class="field">
          <span class="label">Server URL</span>
          <div class="row">
            <code>${escapeHtml(baseUrl)}</code>
            <button type="button" data-copy="${escapeHtml(baseUrl)}">Copy</button>
          </div>
        </div>
        <p class="note">Health endpoint: <code>/health</code> · WebSocket stream: <code>/ws</code> · Runtime: Cloudflare Workers + SQLite Durable Objects</p>
        `
      )
      return htmlResponse(200, html)
    }

    // GET /join/:code
    const joinPageMatch = method === "GET" && pathname.match(/^\/join\/([^/]+)$/)
    if (joinPageMatch) {
      const code = decodeURIComponent(joinPageMatch[1])
      const preview = this.getInvitePreview(code)
      const baseUrl = resolvePublicBaseUrl(request, this.env.PUBLIC_URL)
      if (!preview) {
        return htmlResponse(
          404,
          renderLayout(
            "Invite Not Found · Ghost Chat Relay",
            `<span class="badge">Invite Invalid</span>
             <h1>This invite link was not found</h1>
             <p>Ask the room owner to generate a fresh invite link from Ghost.</p>`
          )
        )
      }
      if (!preview.valid) {
        return htmlResponse(
          410,
          renderLayout(
            "Invite Expired · Ghost Chat Relay",
            `<span class="badge">Invite Expired</span>
             <h1>This invite is no longer active</h1>
             <p>${preview.expired ? "This invite code has expired." : "This invite code has reached its maximum number of uses."} Ask the room owner for a new link.</p>`
          )
        )
      }

      const fullJoinUrl = `${baseUrl}/join/${preview.code}`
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
        <div class="field">
          <span class="label">Full Invite Link</span>
          <div class="row">
            <code>${escapeHtml(fullJoinUrl)}</code>
            <button type="button" data-copy="${escapeHtml(fullJoinUrl)}">Copy Link</button>
          </div>
        </div>
        <ol>
          <li>Open Ghost on your Mac and go to <strong>Shared Rooms</strong>.</li>
          <li>Paste the Relay Server URL and Invite Code (or the full Invite Link) above.</li>
          <li>Pick your handle and choose which local bots to bring into the room.</li>
        </ol>
        <p class="note">Chat relay only · Zero AI models or keys stored on this server.</p>
        `
      )
      return htmlResponse(200, html)
    }

    // POST /api/bootstrap
    if (method === "POST" && pathname === "/api/bootstrap") {
      if (this.countUsers() > 0) {
        throw new RelayError(409, "Server is already bootstrapped")
      }
      const body = await readJsonBody(request)
      const configuredSecret = String(this.env.BOOTSTRAP_SECRET || "")
      if (configuredSecret) {
        const provided =
          request.headers.get("x-bootstrap-secret") || body.bootstrapSecret || ""
        const valid = await safeEqual(provided, configuredSecret)
        if (!valid) {
          throw new RelayError(403, "Invalid bootstrap secret")
        }
      }

      const token = generateToken()
      const tokenHash = await hashToken(token)
      const id = generateId("usr")
      const now = Date.now()

      const user = this.ctx.storage.transactionSync(() => {
        if (this.countUsers() > 0) {
          throw new RelayError(409, "Server is already bootstrapped")
        }
        return this.insertUserSync({
          handle: body.handle,
          displayName: body.displayName,
          role: "owner",
          id,
          tokenHash,
          now,
        })
      })

      return jsonResponse(201, { user, token })
    }

    // GET /api/me
    if (method === "GET" && pathname === "/api/me") {
      const user = await this.requireAuth(request)
      return jsonResponse(200, { user })
    }

    // POST /api/rooms
    if (method === "POST" && pathname === "/api/rooms") {
      const user = await this.requireAuth(request)
      const body = await readJsonBody(request)
      const room = this.createRoom({ name: body.name, createdBy: user.id })
      return jsonResponse(201, { room })
    }

    // GET /api/rooms
    if (method === "GET" && pathname === "/api/rooms") {
      const user = await this.requireAuth(request)
      const rooms = this.listRoomsForUser(user.id)
      return jsonResponse(200, { rooms })
    }

    // POST /api/rooms/:roomId/invites
    const createInviteMatch =
      method === "POST" && pathname.match(/^\/api\/rooms\/([^/]+)\/invites$/)
    if (createInviteMatch) {
      const user = await this.requireAuth(request)
      const roomId = decodeURIComponent(createInviteMatch[1])
      this.requireRoomMember(roomId, user.id)
      const body = await readJsonBody(request)
      const invite = this.createInvite({
        roomId,
        createdBy: user.id,
        maxUses: body.maxUses ?? 10,
        expiresInSeconds:
          body.expiresInSeconds === undefined ? 604800 : body.expiresInSeconds,
      })
      const baseUrl = resolvePublicBaseUrl(request, this.env.PUBLIC_URL)
      return jsonResponse(201, {
        invite,
        joinUrl: `${baseUrl}/join/${invite.code}`,
      })
    }

    // POST /api/invites/:code/join
    const redeemMatch =
      method === "POST" && pathname.match(/^\/api\/invites\/([^/]+)\/join$/)
    if (redeemMatch) {
      const code = decodeURIComponent(redeemMatch[1])
      const bearer = extractBearerToken(request)
      let existingUser = null
      if (bearer) {
        existingUser = await this.getUserByToken(bearer)
        if (!existingUser) {
          throw new RelayError(401, "Invalid bearer token")
        }
      }
      const body = await readJsonBody(request)
      const result = await this.redeemInvite({
        code,
        existingUser,
        handle: body.handle,
        displayName: body.displayName,
      })
      this.broadcastToRoom(result.room.id, {
        type: "presence",
        event: "member_joined",
        roomId: result.room.id,
        user: {
          id: result.user.id,
          handle: result.user.handle,
          displayName: result.user.displayName,
        },
      })
      return jsonResponse(200, result)
    }

    // POST /api/rooms/:roomId/bots
    const registerBotMatch =
      method === "POST" && pathname.match(/^\/api\/rooms\/([^/]+)\/bots$/)
    if (registerBotMatch) {
      const user = await this.requireAuth(request)
      const roomId = decodeURIComponent(registerBotMatch[1])
      this.requireRoomMember(roomId, user.id)
      const body = await readJsonBody(request)
      const bot = this.registerBot({
        roomId,
        ownerUserId: user.id,
        handle: body.handle,
        displayName: body.displayName,
        glyph: body.glyph ?? "",
        avatarMediaId: body.avatarMediaId,
      })
      this.broadcastToRoom(roomId, {
        type: "bot_registered",
        roomId,
        bot,
      })
      return jsonResponse(201, { bot })
    }

    // GET /api/rooms/:roomId/messages
    const listMessagesMatch =
      method === "GET" && pathname.match(/^\/api\/rooms\/([^/]+)\/messages$/)
    if (listMessagesMatch) {
      const user = await this.requireAuth(request)
      const roomId = decodeURIComponent(listMessagesMatch[1])
      this.requireRoomMember(roomId, user.id)
      const afterSeq = url.searchParams.get("afterSeq") ?? "0"
      const limit = url.searchParams.get("limit") ?? "50"
      const result = this.listMessages({ roomId, afterSeq, limit })
      return jsonResponse(200, result)
    }

    // POST /api/rooms/:roomId/messages
    const postMessageMatch =
      method === "POST" && pathname.match(/^\/api\/rooms\/([^/]+)\/messages$/)
    if (postMessageMatch) {
      const user = await this.requireAuth(request)
      const roomId = decodeURIComponent(postMessageMatch[1])
      this.requireRoomMember(roomId, user.id)
      const body = await readJsonBody(request)

      const senderType = body.senderType ?? "human"
      let senderId = user.id
      let senderName = user.displayName

      if (senderType === "bot") {
        const bot = this.findBotInRoom({
          roomId,
          botId: body.botId,
          botHandle: body.botHandle,
        })
        if (!bot) {
          throw new RelayError(404, "Bot is not registered in this room")
        }
        if (bot.ownerUserId !== user.id) {
          throw new RelayError(
            403,
            "Forbidden: you can only post as a bot owned by your account"
          )
        }
        senderId = bot.id
        senderName = bot.displayName
      } else if (senderType !== "human") {
        throw new RelayError(400, 'senderType must be "human" or "bot"')
      }

      const message = this.createMessage({
        roomId,
        senderType,
        senderId,
        senderName,
        ownerUserId: user.id,
        text: body.text ?? "",
        mediaIds: body.mediaIds ?? [],
        replyToId: body.replyToId ?? null,
      })

      this.broadcastToRoom(roomId, {
        type: "message",
        roomId,
        message,
      })

      return jsonResponse(201, { message })
    }

    // POST /api/rooms/:roomId/media
    const uploadMediaMatch =
      method === "POST" && pathname.match(/^\/api\/rooms\/([^/]+)\/media$/)
    if (uploadMediaMatch) {
      const user = await this.requireAuth(request)
      const roomId = decodeURIComponent(uploadMediaMatch[1])
      this.requireRoomMember(roomId, user.id)

      const contentType = String(
        request.headers.get("content-type") || "application/octet-stream"
      )
      let filename = String(request.headers.get("x-filename") || "upload.bin")
      let mediaType = contentType.split(";")[0].trim() || "application/octet-stream"
      let data

      if (mediaType === "application/json") {
        const body = await readJsonBody(
          request,
          Math.ceil(MAX_MEDIA_BYTES * 1.4) + 16_384
        )
        if (typeof body.dataBase64 !== "string" || !body.dataBase64) {
          throw new RelayError(400, "dataBase64 is required for JSON media uploads")
        }
        filename = body.filename || filename
        mediaType = body.mediaType || "application/octet-stream"
        data = base64ToBytes(body.dataBase64)
      } else {
        data = await readBodyBytes(request, MAX_MEDIA_BYTES)
      }

      const media = this.saveMedia({
        roomId,
        uploaderUserId: user.id,
        filename,
        mediaType,
        data,
      })
      return jsonResponse(201, { media })
    }

    // GET /api/media/:mediaId
    const getMediaMatch = method === "GET" && pathname.match(/^\/api\/media\/([^/]+)$/)
    if (getMediaMatch) {
      const user = await this.requireAuth(request)
      const mediaId = decodeURIComponent(getMediaMatch[1])
      const media = this.getMedia(mediaId)
      if (!media) {
        throw new RelayError(404, "Media not found")
      }
      if (!this.isRoomMember(media.roomId, user.id)) {
        throw new RelayError(403, "Forbidden: you are not a member of this room")
      }
      return new Response(media.data, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": media.mediaType,
          "Content-Length": String(media.data.byteLength),
          "Content-Disposition": `inline; filename="${media.filename.replaceAll('"', "")}"`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, max-age=31536000, immutable",
        },
      })
    }

    return jsonResponse(404, { error: "Not found" })
  }

  async fetch(request) {
    try {
      return await this.handleHttpRequest(request)
    } catch (err) {
      if (err instanceof RelayError) {
        return jsonResponse(err.status, { error: err.message })
      }
      console.error("[ghost-chat-relay] request error:", err)
      return jsonResponse(500, { error: "Internal server error" })
    }
  }
}

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse(200, {
        ok: true,
        service: "ghost-chat-server",
        runtime: "cloudflare-workers",
      })
    }

    const id = env.CHAT_HUB.idFromName("global")
    const stub = env.CHAT_HUB.get(id)
    return stub.fetch(request)
  },
}

export default worker

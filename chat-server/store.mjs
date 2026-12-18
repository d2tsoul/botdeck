import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"

export class StoreError extends Error {
  constructor(status, message) {
    super(message)
    this.name = "StoreError"
    this.status = status
  }
}

export function hashToken(rawToken) {
  return createHash("sha256").update(String(rawToken)).digest("hex")
}

export function generateToken() {
  return `ghost_relay_${randomBytes(24).toString("base64url")}`
}

export function generateId(prefix) {
  return `${prefix}_${randomBytes(8).toString("hex")}`
}

export function generateInviteCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const bytes = randomBytes(10)
  let out = ""
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length]
  }
  return out
}

export function normalizeHandle(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleaned)) {
    throw new StoreError(
      400,
      "Handle must be 1-32 characters using lowercase letters, numbers, '-' or '_'"
    )
  }
  return cleaned
}

export function sanitizeFilename(raw) {
  const base = path.basename(String(raw ?? "file").trim())
  const cleaned = base.replace(/[^\w.\-() ]+/g, "_").slice(0, 128)
  return cleaned || "file"
}

function mapUserRow(row) {
  if (!row) return null
  return {
    id: row.id,
    handle: row.handle,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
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
    createdAt: row.created_at,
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
    createdAt: row.created_at,
  }
}

function mapInviteRow(row) {
  if (!row) return null
  return {
    code: row.code,
    roomId: row.room_id,
    createdBy: row.created_by,
    maxUses: row.max_uses,
    uses: row.uses,
    expiresAt: row.expires_at ?? null,
    createdAt: row.created_at,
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
    sizeBytes: row.size_bytes,
    url: `/api/media/${row.id}`,
    createdAt: row.created_at,
  }
}

export function createStore(dataDir, { maxMediaBytes = 10 * 1024 * 1024 } = {}) {
  const resolvedDataDir = path.resolve(dataDir)
  const mediaDir = path.join(resolvedDataDir, "media")
  fs.mkdirSync(mediaDir, { recursive: true })

  const dbPath = path.join(resolvedDataDir, "chat-relay.db")
  const db = new DatabaseSync(dbPath)

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      handle TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS room_members (
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      max_uses INTEGER NOT NULL DEFAULT 10,
      uses INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS room_bots (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      handle TEXT NOT NULL,
      display_name TEXT NOT NULL,
      glyph TEXT NOT NULL DEFAULT '',
      avatar_media_id TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE (room_id, handle)
    );

    CREATE TABLE IF NOT EXISTS room_messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      sender_type TEXT NOT NULL CHECK (sender_type IN ('human', 'bot')),
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      media_ids TEXT NOT NULL DEFAULT '[]',
      reply_to_id TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_room_messages_room_seq
      ON room_messages (room_id, seq);

    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      uploader_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      media_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_path TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)

  // Migrate existing room_bots tables created before avatar_media_id existed
  const botColumns = db.prepare("PRAGMA table_info(room_bots)").all()
  if (!botColumns.some((col) => col.name === "avatar_media_id")) {
    db.exec("ALTER TABLE room_bots ADD COLUMN avatar_media_id TEXT")
  }

  function withTransaction(fn) {
    db.exec("BEGIN IMMEDIATE")
    try {
      const result = fn()
      db.exec("COMMIT")
      return result
    } catch (err) {
      try {
        db.exec("ROLLBACK")
      } catch {
        // Ignore rollback failure
      }
      throw err
    }
  }

  function countUsers() {
    const row = db.prepare("SELECT COUNT(*) AS count FROM users").get()
    return Number(row?.count ?? 0)
  }

  function getUserByToken(rawToken) {
    if (!rawToken) return null
    const row = db
      .prepare(
        "SELECT id, handle, display_name, role, created_at FROM users WHERE token_hash = ?"
      )
      .get(hashToken(rawToken))
    return mapUserRow(row)
  }

  function getUserByHandle(handle) {
    const normalized = normalizeHandle(handle)
    const row = db
      .prepare(
        "SELECT id, handle, display_name, role, created_at FROM users WHERE handle = ?"
      )
      .get(normalized)
    return mapUserRow(row)
  }

  function createUser({ handle, displayName, role = "member" }) {
    const normalized = normalizeHandle(handle)
    const cleanName = String(displayName ?? "").trim()
    if (!cleanName || cleanName.length > 64) {
      throw new StoreError(400, "Display name must be between 1 and 64 characters")
    }
    if (role !== "owner" && role !== "member") {
      throw new StoreError(400, "Invalid user role")
    }

    const existing = db.prepare("SELECT id FROM users WHERE handle = ?").get(normalized)
    if (existing) {
      throw new StoreError(409, `Handle "@${normalized}" is already taken`)
    }

    const id = generateId("usr")
    const token = generateToken()
    const tokenHash = hashToken(token)
    const now = Date.now()

    db.prepare(
      `INSERT INTO users (id, handle, display_name, token_hash, role, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, normalized, cleanName, tokenHash, role, now)

    return {
      user: {
        id,
        handle: normalized,
        displayName: cleanName,
        role,
        createdAt: now,
      },
      token,
    }
  }

  function hydrateRoom(roomRow) {
    if (!roomRow) return null
    const memberRows = db
      .prepare(
        `SELECT rm.user_id, rm.role, rm.joined_at, u.handle, u.display_name
         FROM room_members rm
         JOIN users u ON u.id = rm.user_id
         WHERE rm.room_id = ?
         ORDER BY rm.joined_at ASC`
      )
      .all(roomRow.id)

    const botRows = db
      .prepare(
        `SELECT id, room_id, owner_user_id, handle, display_name, glyph, avatar_media_id, created_at
         FROM room_bots
         WHERE room_id = ?
         ORDER BY created_at ASC`
      )
      .all(roomRow.id)

    const seqRow = db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) AS last_seq FROM room_messages WHERE room_id = ?"
      )
      .get(roomRow.id)

    return {
      id: roomRow.id,
      name: roomRow.name,
      createdBy: roomRow.created_by,
      createdAt: roomRow.created_at,
      lastSeq: Number(seqRow?.last_seq ?? 0),
      members: memberRows.map((m) => ({
        userId: m.user_id,
        handle: m.handle,
        displayName: m.display_name,
        role: m.role,
        joinedAt: m.joined_at,
      })),
      bots: botRows.map(mapBotRow),
    }
  }

  function getRoom(roomId) {
    const row = db
      .prepare("SELECT id, name, created_by, created_at FROM rooms WHERE id = ?")
      .get(roomId)
    return hydrateRoom(row)
  }

  function roomExists(roomId) {
    return Boolean(db.prepare("SELECT 1 FROM rooms WHERE id = ?").get(roomId))
  }

  function isRoomMember(roomId, userId) {
    return Boolean(
      db
        .prepare("SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?")
        .get(roomId, userId)
    )
  }

  function createRoom({ name, createdBy }) {
    const cleanName = String(name ?? "").trim()
    if (!cleanName || cleanName.length > 80) {
      throw new StoreError(400, "Room name must be between 1 and 80 characters")
    }
    const id = generateId("rm")
    const now = Date.now()
    withTransaction(() => {
      db.prepare(
        "INSERT INTO rooms (id, name, created_by, created_at) VALUES (?, ?, ?, ?)"
      ).run(id, cleanName, createdBy, now)
      db.prepare(
        "INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)"
      ).run(id, createdBy, now)
    })
    return getRoom(id)
  }

  function listRoomsForUser(userId) {
    const rows = db
      .prepare(
        `SELECT r.id, r.name, r.created_by, r.created_at
         FROM rooms r
         JOIN room_members rm ON rm.room_id = r.id
         WHERE rm.user_id = ?
         ORDER BY r.created_at ASC`
      )
      .all(userId)
    return rows.map(hydrateRoom)
  }

  function createInvite({ roomId, createdBy, maxUses = 10, expiresInSeconds = 604800 }) {
    if (!roomExists(roomId)) {
      throw new StoreError(404, "Room not found")
    }
    const parsedMaxUses = Number(maxUses)
    if (!Number.isInteger(parsedMaxUses) || parsedMaxUses < 1 || parsedMaxUses > 1000) {
      throw new StoreError(400, "maxUses must be an integer between 1 and 1000")
    }

    const now = Date.now()
    let expiresAt = null
    if (expiresInSeconds !== null && expiresInSeconds !== undefined) {
      const secs = Number(expiresInSeconds)
      if (!Number.isFinite(secs) || secs <= 0) {
        throw new StoreError(400, "expiresInSeconds must be a positive number")
      }
      expiresAt = now + Math.floor(secs * 1000)
    }

    const code = generateInviteCode()
    db.prepare(
      `INSERT INTO invites (code, room_id, created_by, max_uses, uses, expires_at, created_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)`
    ).run(code, roomId, createdBy, parsedMaxUses, expiresAt, now)

    return mapInviteRow(db.prepare("SELECT * FROM invites WHERE code = ?").get(code))
  }

  function getInvitePreview(code) {
    const cleanCode = String(code ?? "")
      .trim()
      .toUpperCase()
    const row = db
      .prepare(
        `SELECT i.*, r.name AS room_name
         FROM invites i
         JOIN rooms r ON r.id = i.room_id
         WHERE i.code = ?`
      )
      .get(cleanCode)
    if (!row) return null
    const now = Date.now()
    const expired = row.expires_at !== null && row.expires_at <= now
    const exhausted = row.uses >= row.max_uses
    return {
      ...mapInviteRow(row),
      roomName: row.room_name,
      valid: !expired && !exhausted,
      expired,
      exhausted,
    }
  }

  function redeemInvite({ code, existingUser = null, handle, displayName }) {
    const cleanCode = String(code ?? "")
      .trim()
      .toUpperCase()
    return withTransaction(() => {
      const invite = db.prepare("SELECT * FROM invites WHERE code = ?").get(cleanCode)
      if (!invite) {
        throw new StoreError(404, "Invite code not found")
      }
      const now = Date.now()
      if (invite.expires_at !== null && invite.expires_at <= now) {
        throw new StoreError(410, "Invite code has expired")
      }
      if (invite.uses >= invite.max_uses) {
        throw new StoreError(410, "Invite code has reached its maximum uses")
      }

      let user = existingUser
      let token = null
      if (!user) {
        const created = createUser({
          handle,
          displayName,
          role: "member",
        })
        user = created.user
        token = created.token
      }

      const alreadyMember = isRoomMember(invite.room_id, user.id)
      if (!alreadyMember) {
        db.prepare(
          `INSERT INTO room_members (room_id, user_id, role, joined_at)
           VALUES (?, ?, 'member', ?)`
        ).run(invite.room_id, user.id, now)
        db.prepare("UPDATE invites SET uses = uses + 1 WHERE code = ?").run(cleanCode)
      }

      const room = getRoom(invite.room_id)
      return { user, token, room }
    })
  }

  function resolveAvatarMediaId(roomId, avatarMediaId) {
    if (avatarMediaId === undefined) return undefined
    if (avatarMediaId === null || avatarMediaId === "") return null
    if (typeof avatarMediaId !== "string") {
      throw new StoreError(400, "avatarMediaId must be a string or null")
    }
    const cleanId = avatarMediaId.trim()
    if (!cleanId) return null
    if (!/^med_[a-f0-9]+$/.test(cleanId)) {
      throw new StoreError(400, `Invalid avatarMediaId "${cleanId}"`)
    }
    const mediaRow = db
      .prepare("SELECT room_id, media_type FROM media WHERE id = ?")
      .get(cleanId)
    if (!mediaRow || mediaRow.room_id !== roomId) {
      throw new StoreError(400, `Invalid avatarMediaId "${cleanId}" for this room`)
    }
    if (
      !String(mediaRow.media_type || "")
        .toLowerCase()
        .startsWith("image/")
    ) {
      throw new StoreError(400, "Bot avatar media must be an image")
    }
    return cleanId
  }

  function registerBot({
    roomId,
    ownerUserId,
    handle,
    displayName,
    glyph = "",
    avatarMediaId,
  }) {
    if (!roomExists(roomId)) {
      throw new StoreError(404, "Room not found")
    }
    const normalized = normalizeHandle(handle)
    const cleanName = String(displayName ?? "").trim()
    if (!cleanName || cleanName.length > 64) {
      throw new StoreError(400, "Bot displayName must be between 1 and 64 characters")
    }
    const cleanGlyph = String(glyph ?? "")
      .trim()
      .slice(0, 64)
    const resolvedAvatarMediaId = resolveAvatarMediaId(roomId, avatarMediaId)

    const existing = db
      .prepare("SELECT * FROM room_bots WHERE room_id = ? AND handle = ?")
      .get(roomId, normalized)

    if (existing) {
      if (existing.owner_user_id !== ownerUserId) {
        throw new StoreError(
          409,
          `Bot handle "@${normalized}" is already registered by another member in this room`
        )
      }
      const nextAvatarMediaId =
        resolvedAvatarMediaId === undefined
          ? (existing.avatar_media_id ?? null)
          : resolvedAvatarMediaId
      db.prepare(
        "UPDATE room_bots SET display_name = ?, glyph = ?, avatar_media_id = ? WHERE id = ?"
      ).run(cleanName, cleanGlyph, nextAvatarMediaId, existing.id)
      return mapBotRow(
        db.prepare("SELECT * FROM room_bots WHERE id = ?").get(existing.id)
      )
    }

    const id = generateId("bot")
    const now = Date.now()
    db.prepare(
      `INSERT INTO room_bots (id, room_id, owner_user_id, handle, display_name, glyph, avatar_media_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      roomId,
      ownerUserId,
      normalized,
      cleanName,
      cleanGlyph,
      resolvedAvatarMediaId ?? null,
      now
    )

    return mapBotRow(db.prepare("SELECT * FROM room_bots WHERE id = ?").get(id))
  }

  function findBotInRoom({ roomId, botId, botHandle }) {
    if (botId) {
      const row = db
        .prepare("SELECT * FROM room_bots WHERE room_id = ? AND id = ?")
        .get(roomId, botId)
      return row ? mapBotRow(row) : null
    }
    if (botHandle) {
      const normalized = normalizeHandle(botHandle)
      const row = db
        .prepare("SELECT * FROM room_bots WHERE room_id = ? AND handle = ?")
        .get(roomId, normalized)
      return row ? mapBotRow(row) : null
    }
    return null
  }

  function createMessage({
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
    if (Buffer.byteLength(cleanText, "utf8") > 64 * 1024) {
      throw new StoreError(400, "Message text exceeds 64 KB limit")
    }
    const cleanMediaIds = Array.isArray(mediaIds)
      ? mediaIds.map((id) => String(id).trim()).filter(Boolean)
      : []

    if (!cleanText.trim() && cleanMediaIds.length === 0) {
      throw new StoreError(400, "Message must contain text or at least one mediaId")
    }

    for (const mediaId of cleanMediaIds) {
      const mediaRow = db.prepare("SELECT room_id FROM media WHERE id = ?").get(mediaId)
      if (!mediaRow || mediaRow.room_id !== roomId) {
        throw new StoreError(400, `Invalid mediaId "${mediaId}" for this room`)
      }
    }

    const id = generateId("msg")
    const now = Date.now()
    const info = db
      .prepare(
        `INSERT INTO room_messages
         (id, room_id, sender_type, sender_id, sender_name, owner_user_id, text, media_ids, reply_to_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        roomId,
        senderType,
        senderId,
        senderName,
        ownerUserId,
        cleanText,
        JSON.stringify(cleanMediaIds),
        replyToId ? String(replyToId) : null,
        now
      )

    const row = db
      .prepare("SELECT * FROM room_messages WHERE seq = ?")
      .get(Number(info.lastInsertRowid))
    return mapMessageRow(row)
  }

  function listMessages({ roomId, afterSeq = 0, limit = 50 }) {
    const parsedAfter = Math.max(0, Number.parseInt(String(afterSeq ?? 0), 10) || 0)
    const parsedLimit = Math.min(
      200,
      Math.max(1, Number.parseInt(String(limit ?? 50), 10) || 50)
    )

    const rows = db
      .prepare(
        `SELECT * FROM room_messages
         WHERE room_id = ? AND seq > ?
         ORDER BY seq ASC
         LIMIT ?`
      )
      .all(roomId, parsedAfter, parsedLimit + 1)

    const hasMore = rows.length > parsedLimit
    const slice = hasMore ? rows.slice(0, parsedLimit) : rows
    const messages = slice.map(mapMessageRow)
    const lastSeq = messages.length > 0 ? messages[messages.length - 1].seq : parsedAfter

    return { messages, lastSeq, hasMore }
  }

  function saveMedia({ roomId, uploaderUserId, filename, mediaType, data }) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
    if (buf.length === 0) {
      throw new StoreError(400, "Uploaded media cannot be empty")
    }
    if (buf.length > maxMediaBytes) {
      throw new StoreError(413, `Media exceeds maximum size of ${maxMediaBytes} bytes`)
    }

    const id = generateId("med")
    const cleanFilename = sanitizeFilename(filename)
    const cleanMediaType =
      String(mediaType || "application/octet-stream")
        .split(";")[0]
        .trim()
        .slice(0, 128) || "application/octet-stream"

    const storageFilename = `${id}.bin`
    const fullPath = path.join(mediaDir, storageFilename)
    fs.writeFileSync(fullPath, buf)

    const now = Date.now()
    db.prepare(
      `INSERT INTO media
       (id, room_id, uploader_user_id, filename, media_type, size_bytes, storage_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      roomId,
      uploaderUserId,
      cleanFilename,
      cleanMediaType,
      buf.length,
      storageFilename,
      now
    )

    return mapMediaRow(db.prepare("SELECT * FROM media WHERE id = ?").get(id))
  }

  function getMedia(mediaId) {
    if (!/^med_[a-f0-9]+$/.test(String(mediaId ?? ""))) {
      return null
    }
    const row = db.prepare("SELECT * FROM media WHERE id = ?").get(mediaId)
    if (!row) return null

    const fullPath = path.resolve(mediaDir, path.basename(row.storage_path))
    if (!fullPath.startsWith(mediaDir + path.sep)) {
      return null
    }
    return {
      ...mapMediaRow(row),
      fullPath,
    }
  }

  function close() {
    db.close()
  }

  return {
    dataDir: resolvedDataDir,
    mediaDir,
    dbPath,
    countUsers,
    getUserByToken,
    getUserByHandle,
    createUser,
    getRoom,
    roomExists,
    isRoomMember,
    createRoom,
    listRoomsForUser,
    createInvite,
    getInvitePreview,
    redeemInvite,
    registerBot,
    findBotInRoom,
    createMessage,
    listMessages,
    saveMedia,
    getMedia,
    close,
  }
}

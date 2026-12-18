import { createHash, randomBytes } from "node:crypto"
import { EventEmitter } from "node:events"

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

export const OPCODES = {
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
}

export const WS_READY_STATE = {
  OPEN: 1,
  CLOSING: 2,
  CLOSED: 3,
}

export function computeAcceptKey(secWebSocketKey) {
  return createHash("sha1")
    .update(secWebSocketKey + WS_GUID)
    .digest("base64")
}

export function encodeFrame(opcode, payload = Buffer.alloc(0), { masked = false } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const len = data.length

  let headerLen = 2
  if (len >= 126 && len < 65536) {
    headerLen += 2
  } else if (len >= 65536) {
    headerLen += 8
  }
  if (masked) {
    headerLen += 4
  }

  const frame = Buffer.allocUnsafe(headerLen + len)
  frame[0] = 0x80 | (opcode & 0x0f)

  let offset = 2
  const maskBit = masked ? 0x80 : 0x00

  if (len < 126) {
    frame[1] = maskBit | len
  } else if (len < 65536) {
    frame[1] = maskBit | 126
    frame.writeUInt16BE(len, 2)
    offset = 4
  } else {
    frame[1] = maskBit | 127
    frame.writeBigUInt64BE(BigInt(len), 2)
    offset = 10
  }

  if (masked) {
    const maskKey = randomBytes(4)
    maskKey.copy(frame, offset)
    offset += 4
    for (let i = 0; i < len; i++) {
      frame[offset + i] = data[i] ^ maskKey[i & 3]
    }
  } else {
    data.copy(frame, offset)
  }

  return frame
}

export class WebSocketConnection extends EventEmitter {
  constructor(socket, { maxPayloadBytes = 2 * 1024 * 1024, requireMask = true } = {}) {
    super()
    this.socket = socket
    this.maxPayloadBytes = maxPayloadBytes
    this.requireMask = requireMask
    this.readyState = WS_READY_STATE.OPEN
    this.lastPongAt = Date.now()

    this._buffer = Buffer.alloc(0)
    this._fragments = []
    this._fragmentOpcode = null
    this._fragmentBytes = 0
    this._closeSent = false

    socket.setNoDelay(true)

    socket.on("data", (chunk) => {
      this._onData(chunk)
    })

    socket.on("close", () => {
      if (this.readyState !== WS_READY_STATE.CLOSED) {
        this.readyState = WS_READY_STATE.CLOSED
        this.emit("close", 1006, "")
      }
    })

    socket.on("error", (err) => {
      this.emit("error", err)
    })
  }

  feed(head) {
    if (head && head.length > 0) {
      this._onData(head)
    }
  }

  send(text) {
    if (this.readyState !== WS_READY_STATE.OPEN) return false
    const payload = Buffer.from(String(text), "utf8")
    const frame = encodeFrame(OPCODES.TEXT, payload, { masked: !this.requireMask })
    return this.socket.write(frame)
  }

  sendJson(value) {
    return this.send(JSON.stringify(value))
  }

  ping(payload = Buffer.alloc(0)) {
    if (this.readyState !== WS_READY_STATE.OPEN) return false
    const frame = encodeFrame(OPCODES.PING, payload, { masked: !this.requireMask })
    return this.socket.write(frame)
  }

  pong(payload = Buffer.alloc(0)) {
    if (this.readyState !== WS_READY_STATE.OPEN) return false
    const frame = encodeFrame(OPCODES.PONG, payload, { masked: !this.requireMask })
    return this.socket.write(frame)
  }

  close(code = 1000, reason = "") {
    if (this.readyState === WS_READY_STATE.CLOSED) return
    if (!this._closeSent) {
      this._closeSent = true
      this.readyState = WS_READY_STATE.CLOSING
      const reasonBuf = Buffer.from(reason, "utf8").subarray(0, 123)
      const payload = Buffer.allocUnsafe(2 + reasonBuf.length)
      payload.writeUInt16BE(code, 0)
      reasonBuf.copy(payload, 2)
      try {
        this.socket.write(
          encodeFrame(OPCODES.CLOSE, payload, { masked: !this.requireMask })
        )
      } catch {
        // Socket may already be destroyed
      }
    }
    this.readyState = WS_READY_STATE.CLOSED
    this.socket.end()
    this.emit("close", code, reason)
  }

  terminate() {
    this.readyState = WS_READY_STATE.CLOSED
    this.socket.destroy()
  }

  _onData(chunk) {
    if (this.readyState === WS_READY_STATE.CLOSED) return
    this._buffer =
      this._buffer.length === 0 ? chunk : Buffer.concat([this._buffer, chunk])
    this._parseFrames()
  }

  _parseFrames() {
    while (this._buffer.length >= 2) {
      const b0 = this._buffer[0]
      const b1 = this._buffer[1]
      const fin = (b0 & 0x80) !== 0
      const opcode = b0 & 0x0f
      const masked = (b1 & 0x80) !== 0
      let payloadLen = b1 & 0x7f
      let offset = 2

      if (this.requireMask && !masked) {
        this.close(1002, "Client frames must be masked")
        return
      }

      if (payloadLen === 126) {
        if (this._buffer.length < 4) return
        payloadLen = this._buffer.readUInt16BE(2)
        offset = 4
      } else if (payloadLen === 127) {
        if (this._buffer.length < 10) return
        const bigLen = this._buffer.readBigUInt64BE(2)
        if (bigLen > BigInt(this.maxPayloadBytes)) {
          this.close(1009, "Message too big")
          return
        }
        payloadLen = Number(bigLen)
        offset = 10
      }

      if (payloadLen > this.maxPayloadBytes) {
        this.close(1009, "Message too big")
        return
      }

      const maskLen = masked ? 4 : 0
      const totalLen = offset + maskLen + payloadLen
      if (this._buffer.length < totalLen) return

      let payload
      if (masked) {
        const maskKey = this._buffer.subarray(offset, offset + 4)
        const raw = this._buffer.subarray(offset + 4, totalLen)
        payload = Buffer.allocUnsafe(payloadLen)
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = raw[i] ^ maskKey[i & 3]
        }
      } else {
        payload = Buffer.from(this._buffer.subarray(offset, totalLen))
      }

      this._buffer = this._buffer.subarray(totalLen)
      this._handleFrame(fin, opcode, payload)
      if (this.readyState !== WS_READY_STATE.OPEN) return
    }
  }

  _handleFrame(fin, opcode, payload) {
    if (opcode === OPCODES.CLOSE) {
      let code = 1000
      let reason = ""
      if (payload.length >= 2) {
        code = payload.readUInt16BE(0)
        reason = payload.subarray(2).toString("utf8")
      }
      this.close(code, reason)
      return
    }

    if (opcode === OPCODES.PING) {
      this.pong(payload)
      this.emit("ping", payload)
      return
    }

    if (opcode === OPCODES.PONG) {
      this.lastPongAt = Date.now()
      this.emit("pong", payload)
      return
    }

    if (opcode === OPCODES.TEXT || opcode === OPCODES.BINARY) {
      if (fin) {
        this._fragments = []
        this._fragmentOpcode = null
        this._fragmentBytes = 0
        this._emitPayload(opcode, payload)
      } else {
        this._fragments = [payload]
        this._fragmentOpcode = opcode
        this._fragmentBytes = payload.length
      }
      return
    }

    if (opcode === OPCODES.CONTINUATION) {
      if (this._fragmentOpcode === null) {
        this.close(1002, "Unexpected continuation frame")
        return
      }
      this._fragmentBytes += payload.length
      if (this._fragmentBytes > this.maxPayloadBytes) {
        this.close(1009, "Fragmented message too big")
        return
      }
      this._fragments.push(payload)
      if (fin) {
        const full = Buffer.concat(this._fragments)
        const origOpcode = this._fragmentOpcode
        this._fragments = []
        this._fragmentOpcode = null
        this._fragmentBytes = 0
        this._emitPayload(origOpcode, full)
      }
      return
    }

    this.close(1002, "Unsupported opcode")
  }

  _emitPayload(opcode, payload) {
    if (opcode === OPCODES.TEXT) {
      this.emit("message", payload.toString("utf8"))
    } else {
      this.emit("message", payload)
    }
  }
}

export function rejectUpgrade(socket, statusCode, message) {
  const body = JSON.stringify({ error: message })
  const response = [
    `HTTP/1.1 ${statusCode} ${message}`,
    "Content-Type: application/json",
    `Content-Length: ${Buffer.byteLength(body)}`,
    "Connection: close",
    "",
    body,
  ].join("\r\n")
  socket.write(response)
  socket.destroy()
}

export function upgradeWebSocket(req, socket, head, options = {}) {
  const upgrade = String(req.headers.upgrade || "").toLowerCase()
  const key = req.headers["sec-websocket-key"]
  const version = req.headers["sec-websocket-version"]

  if (upgrade !== "websocket" || !key || version !== "13") {
    rejectUpgrade(socket, 400, "Bad Request")
    return null
  }

  const accept = computeAcceptKey(String(key).trim())
  const response = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
    "",
    "",
  ].join("\r\n")

  socket.write(response)
  const conn = new WebSocketConnection(socket, { ...options, requireMask: true })
  if (head && head.length > 0) {
    conn.feed(head)
  }
  return conn
}

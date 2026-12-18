#!/usr/bin/env node
// Zero-dependency stdio MCP server exposing exact conversation history recall
// (`history_search` and `history_read`) backed by Ghost's local HTTP API.

import fs from "node:fs"
import { pathToFileURL } from "node:url"

const DEFAULT_API_URL = "http://127.0.0.1:6796"
const DEFAULT_PROTOCOL_VERSION = "2024-11-05"

export const SERVER_INFO = {
  name: "ghost-history",
  version: "1.0.0",
}

export const TOOLS = [
  {
    name: "history_search",
    description:
      "Search exact past messages in this conversation (or across this agent's threads) using full-text search. Returns snippets and message IDs to pass to history_read.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Keywords or phrase to search for in past messages.",
        },
        threadId: {
          type: "string",
          description:
            "Optional thread ID to scope search (defaults to the current thread).",
        },
        agentId: {
          type: "string",
          description:
            "Optional agent ID to search across all threads for that agent when threadId is omitted.",
        },
        scope: {
          type: "string",
          enum: ["thread", "agent", "all"],
          description: "Optional scope shortcut: 'thread' (default), 'agent', or 'all'.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum number of hits to return (default 10, max 50).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "history_read",
    description:
      "Read exact chronological messages from a conversation thread, either around a specific aroundMessageId or by offset and limit.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: {
          type: "string",
          description: "Thread ID to read from (defaults to the current thread).",
        },
        aroundMessageId: {
          type: "string",
          description: "Message ID to center the returned window around.",
        },
        before: {
          type: "integer",
          minimum: 0,
          maximum: 50,
          description: "Messages to include before aroundMessageId (default 5).",
        },
        after: {
          type: "integer",
          minimum: 0,
          maximum: 50,
          description: "Messages to include after aroundMessageId (default 5).",
        },
        offset: {
          type: "integer",
          description:
            "Starting index when paging (negative counts from the end, default 0).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum number of messages to return when paging (default 20).",
        },
        maxChars: {
          type: "integer",
          minimum: 1,
          maximum: 200000,
          description:
            "Maximum total characters of message text to return (default 24000).",
        },
      },
    },
  },
]

export function resolveApiToken(env = process.env) {
  const direct = env.GHOST_API_TOKEN?.trim()
  if (direct) return direct
  const tokenFile = env.GHOST_API_TOKEN_FILE?.trim()
  if (!tokenFile) return ""
  try {
    return fs.readFileSync(tokenFile, "utf8").trim()
  } catch {
    return ""
  }
}

function resolveApiUrl(env = process.env) {
  return (env.GHOST_API_URL?.trim() || DEFAULT_API_URL).replace(/\/+$/, "")
}

function jsonRpcResult(id, result) {
  return { jsonrpc: "2.0", id, result }
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } }
}

function toolText(text, isError = false) {
  return isError
    ? { content: [{ type: "text", text }], isError: true }
    : { content: [{ type: "text", text }] }
}

async function callGhostApi(pathname, payload, env, fetchImpl) {
  const url = `${resolveApiUrl(env)}${pathname}`
  const headers = { "Content-Type": "application/json" }
  const token = resolveApiToken(env)
  if (token) headers.Authorization = `Bearer ${token}`

  let response
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return toolText(`Failed to reach Ghost history API: ${detail}`, true)
  }

  let data = null
  const raw = await response.text()
  if (raw) {
    try {
      data = JSON.parse(raw)
    } catch {
      data = raw
    }
  }

  if (!response.ok) {
    const message =
      data && typeof data === "object" && typeof data.error === "string"
        ? data.error
        : `Ghost history API returned HTTP ${response.status}.`
    return toolText(message, true)
  }

  return toolText(typeof data === "string" ? data : JSON.stringify(data, null, 2))
}

async function executeToolCall(name, rawArgs, env, fetchImpl) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {}

  if (name === "history_search") {
    const query = typeof args.query === "string" ? args.query.trim() : ""
    if (!query) {
      return toolText("history_search requires a non-empty 'query' string.", true)
    }

    const payload = { query }
    const scope = typeof args.scope === "string" ? args.scope : undefined
    const explicitThreadId = typeof args.threadId === "string" ? args.threadId.trim() : ""
    const explicitAgentId = typeof args.agentId === "string" ? args.agentId.trim() : ""

    if (explicitThreadId) {
      payload.threadId = explicitThreadId
    } else if (scope === "all") {
      // Unscoped search across all non-orphan threads
    } else if (scope === "agent" || explicitAgentId) {
      const resolvedAgentId = explicitAgentId || env.GHOST_AGENT_ID?.trim()
      if (resolvedAgentId) payload.agentId = resolvedAgentId
    } else if (env.GHOST_THREAD_ID?.trim()) {
      payload.threadId = env.GHOST_THREAD_ID.trim()
    } else if (env.GHOST_AGENT_ID?.trim()) {
      payload.agentId = env.GHOST_AGENT_ID.trim()
    }

    if (typeof args.limit === "number") payload.limit = args.limit
    return callGhostApi("/api/history/search", payload, env, fetchImpl)
  }

  if (name === "history_read") {
    const threadId =
      (typeof args.threadId === "string" ? args.threadId.trim() : "") ||
      env.GHOST_THREAD_ID?.trim() ||
      ""
    if (!threadId) {
      return toolText(
        "history_read requires 'threadId' (or GHOST_THREAD_ID in environment).",
        true
      )
    }

    const payload = { threadId }
    if (typeof args.aroundMessageId === "string" && args.aroundMessageId.trim()) {
      payload.aroundMessageId = args.aroundMessageId.trim()
    }
    if (typeof args.before === "number") payload.before = args.before
    if (typeof args.after === "number") payload.after = args.after
    if (typeof args.offset === "number") payload.offset = args.offset
    if (typeof args.limit === "number") payload.limit = args.limit
    if (typeof args.maxChars === "number") payload.maxChars = args.maxChars

    return callGhostApi("/api/history/read", payload, env, fetchImpl)
  }

  return null
}

export async function handleMcpRequest(
  message,
  env = process.env,
  fetchImpl = globalThis.fetch
) {
  if (!message || typeof message !== "object") {
    return jsonRpcError(null, -32600, "Invalid Request")
  }

  const id = Object.prototype.hasOwnProperty.call(message, "id") ? message.id : undefined
  const method = typeof message.method === "string" ? message.method : ""
  const params =
    message.params && typeof message.params === "object" ? message.params : {}

  // Notifications carry no `id` and expect no response.
  if (id === undefined) {
    return null
  }

  if (method === "initialize") {
    const protocolVersion =
      typeof params.protocolVersion === "string" && params.protocolVersion.trim()
        ? params.protocolVersion.trim()
        : DEFAULT_PROTOCOL_VERSION
    return jsonRpcResult(id, {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    })
  }

  if (method === "ping") {
    return jsonRpcResult(id, {})
  }

  if (method === "tools/list") {
    return jsonRpcResult(id, { tools: TOOLS })
  }

  if (method === "tools/call") {
    const toolName = typeof params.name === "string" ? params.name : ""
    const result = await executeToolCall(toolName, params.arguments, env, fetchImpl)
    if (result === null) {
      return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`)
    }
    return jsonRpcResult(id, result)
  }

  return jsonRpcError(id, -32601, `Method not found: ${method}`)
}

// Incrementally parses both newline-delimited JSON-RPC (standard MCP stdio)
// and Content-Length framed JSON-RPC messages from a raw Buffer stream.
function extractFrames(buffer, flushTrailing = false) {
  const frames = []
  let rest = buffer

  while (rest.length > 0) {
    // Skip leading CR/LF between messages
    let skip = 0
    while (skip < rest.length && (rest[skip] === 0x0d || rest[skip] === 0x0a)) {
      skip += 1
    }
    if (skip > 0) rest = rest.subarray(skip)
    if (rest.length === 0) break

    // Content-Length header framing tolerance
    const headPreview = rest.subarray(0, Math.min(rest.length, 32)).toString("ascii")
    if (/^content-length\s*:/i.test(headPreview)) {
      let sepIndex = rest.indexOf("\r\n\r\n")
      let sepLen = 4
      if (sepIndex === -1) {
        sepIndex = rest.indexOf("\n\n")
        sepLen = 2
      }
      if (sepIndex === -1) break

      const headerText = rest.subarray(0, sepIndex).toString("ascii")
      const lengthMatch = headerText.match(/content-length\s*:\s*(\d+)/i)
      if (!lengthMatch) {
        // Malformed header: discard through separator and continue
        rest = rest.subarray(sepIndex + sepLen)
        continue
      }
      const contentLength = Number.parseInt(lengthMatch[1], 10)
      const bodyStart = sepIndex + sepLen
      const bodyEnd = bodyStart + contentLength
      if (rest.length < bodyEnd) break

      frames.push(rest.subarray(bodyStart, bodyEnd).toString("utf8"))
      rest = rest.subarray(bodyEnd)
      continue
    }

    // Standard newline-delimited JSON-RPC
    const nl = rest.indexOf(0x0a)
    if (nl === -1) {
      if (flushTrailing) {
        const trailing = rest.toString("utf8").trim()
        if (trailing) frames.push(trailing)
        rest = Buffer.alloc(0)
      }
      break
    }

    const line = rest.subarray(0, nl).toString("utf8").replace(/\r$/, "").trim()
    rest = rest.subarray(nl + 1)
    if (line) frames.push(line)
  }

  return { frames, rest }
}

export function startStdioServer({
  stdin = process.stdin,
  stdout = process.stdout,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  let buffer = Buffer.alloc(0)
  let queue = Promise.resolve()

  const writeResponse = (response) => {
    if (!response) return
    try {
      stdout.write(`${JSON.stringify(response)}\n`)
    } catch {
      // Ignore EPIPE when host closes the pipe
    }
  }

  const enqueueFrame = (rawFrame) => {
    queue = queue
      .then(async () => {
        let parsed
        try {
          parsed = JSON.parse(rawFrame)
        } catch {
          writeResponse(jsonRpcError(null, -32700, "Parse error"))
          return
        }
        const response = await handleMcpRequest(parsed, env, fetchImpl)
        writeResponse(response)
      })
      .catch((error) => {
        const detail = error instanceof Error ? error.message : String(error)
        process.stderr.write(`[ghost-history-mcp] ${detail}\n`)
      })
  }

  stdout.on("error", () => {
    // Exit quietly if stdout pipe closes
  })

  stdin.on("data", (chunk) => {
    const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8")
    buffer = Buffer.concat([buffer, piece])
    const { frames, rest } = extractFrames(buffer, false)
    buffer = rest
    for (const frame of frames) enqueueFrame(frame)
  })

  stdin.on("end", () => {
    const { frames, rest } = extractFrames(buffer, true)
    buffer = rest
    for (const frame of frames) enqueueFrame(frame)
    void queue
  })
}

function isDirectEntry() {
  if (!process.argv[1]) return false
  try {
    const scriptUrl = pathToFileURL(fs.realpathSync(process.argv[1])).href
    const selfUrl = pathToFileURL(fs.realpathSync(new URL(import.meta.url))).href
    return scriptUrl === selfUrl
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href
  }
}

if (isDirectEntry()) {
  startStdioServer()
}

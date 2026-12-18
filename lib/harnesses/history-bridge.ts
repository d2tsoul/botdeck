import fs from "node:fs"
import path from "node:path"

import { DATA_DIR } from "@/db"
import { LOCAL_API_TOKEN_FILE, localApiToken } from "@/lib/local-api-token"

export const HISTORY_MCP_SERVER_NAME = "ghost-history"

const FALLBACK_API_URL = "http://127.0.0.1:6796"

export type HistoryMcpConfigOptions = {
  threadId: string
  agentId: string
  apiUrl?: string
  token?: string
}

export type HistoryRecallPromptOptions = {
  threadId: string
  apiUrl?: string
  hasMcpTool?: boolean
}

function resolveApiUrl(apiUrl?: string): string {
  return (apiUrl?.trim() || process.env.XIRYN_URL || FALLBACK_API_URL).replace(/\/+$/, "")
}

function safeFileSegment(value: string): string {
  const cleaned = value.trim().replace(/[^A-Za-z0-9_-]/g, "_")
  return cleaned || "default"
}

export function historyMcpScriptPath(): string {
  return path.join(
    /*turbopackIgnore: true*/ process.cwd(),
    "scripts",
    "ghost-history-mcp.mjs"
  )
}

// Writes a per-thread stdio MCP config JSON inside DATA_DIR/mcp with 0600
// permissions. References LOCAL_API_TOKEN_FILE rather than duplicating the
// secret on disk whenever possible.
export function writeHistoryMcpConfig(options: HistoryMcpConfigOptions): string {
  const mcpDir = path.join(DATA_DIR, "mcp")
  fs.mkdirSync(mcpDir, { recursive: true, mode: 0o700 })

  const env: Record<string, string> = {
    GHOST_API_URL: resolveApiUrl(options.apiUrl),
    GHOST_THREAD_ID: options.threadId,
    GHOST_AGENT_ID: options.agentId,
  }

  const explicitToken = options.token?.trim()
  if (explicitToken) {
    let matchesLocalFile = false
    try {
      matchesLocalFile =
        fs.readFileSync(LOCAL_API_TOKEN_FILE, "utf8").trim() === explicitToken
    } catch {
      matchesLocalFile = false
    }
    if (matchesLocalFile) {
      env.GHOST_API_TOKEN_FILE = LOCAL_API_TOKEN_FILE
    } else {
      env.GHOST_API_TOKEN = explicitToken
    }
  } else {
    // Ensure the local token file exists on disk so the MCP process can read it.
    localApiToken()
    env.GHOST_API_TOKEN_FILE = LOCAL_API_TOKEN_FILE
  }

  const config = {
    mcpServers: {
      [HISTORY_MCP_SERVER_NAME]: {
        command: process.execPath,
        args: [historyMcpScriptPath()],
        env,
      },
    },
  }

  const configPath = path.join(
    mcpDir,
    `history-${safeFileSegment(options.threadId)}.json`
  )
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  fs.chmodSync(configPath, 0o600)
  return configPath
}

// Concise prompt instructions guiding the model to verify older turns via
// exact history recall rather than guessing from compacted context.
export function historyRecallPrompt(options: HistoryRecallPromptOptions): string {
  const hasMcpTool = options.hasMcpTool ?? true
  const apiUrl = resolveApiUrl(options.apiUrl)

  if (hasMcpTool) {
    return [
      "# History Recall",
      "Your active context may only include recent turns or a compacted checkpoint. When the owner refers to earlier turns, exact wording, prior decisions, or details missing from your current window:",
      `- Call \`history_search\` with specific keywords to locate matching messages (defaults to thread \`${options.threadId}\`; pass \`scope: "agent"\` to search across your other threads).`,
      "- Call `history_read` with `aroundMessageId` from a search hit (or `offset`/`limit`) to read the exact surrounding turns before answering.",
      "Verify older details with `history_search` and `history_read` instead of guessing.",
    ].join("\n")
  }

  return [
    "# History Recall",
    "Your active context may only include recent turns or a compacted checkpoint. When the owner refers to earlier turns, exact wording, prior decisions, or details missing from your current window:",
    `- If \`history_search\` and \`history_read\` tools are attached, call \`history_search\` with keywords first and then \`history_read\` with \`aroundMessageId\` (or \`offset\`/\`limit\`) for thread \`${options.threadId}\`.`,
    `- Otherwise, you can query the local history endpoints for thread \`${options.threadId}\` at \`${apiUrl}/api/history/search\` and \`${apiUrl}/api/history/read\` with \`Authorization: Bearer $(cat "$GHOST_API_TOKEN_FILE")\` when local API access is available.`,
    "Verify older details from exact history instead of guessing.",
  ].join("\n")
}

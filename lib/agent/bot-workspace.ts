import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import { DATA_DIR } from "@/db"

export const BOT_AGENTS_MD_MAX_CHARS = 8_000
export const DISTILLED_START_MARKER = "<!-- ghost:distilled:start -->"
export const DISTILLED_END_MARKER = "<!-- ghost:distilled:end -->"

const SAFE_AGENT_ID_RE = /^[A-Za-z0-9_-]+$/

function assertSafeAgentId(agentId: string): string {
  if (typeof agentId !== "string" || !SAFE_AGENT_ID_RE.test(agentId)) {
    throw new Error(
      `Invalid agentId "${String(agentId)}": only [A-Za-z0-9_-] characters are allowed.`
    )
  }
  return agentId
}

function capAgentsMd(content: string, maxChars = BOT_AGENTS_MD_MAX_CHARS): string {
  const normalized = content.replace(/\r\n/g, "\n").trim()
  if (normalized.length <= maxChars) return normalized
  const sliced = normalized.slice(0, maxChars)
  const lastNewline = sliced.lastIndexOf("\n")
  if (lastNewline >= Math.floor(maxChars * 0.7)) {
    return sliced.slice(0, lastNewline).trimEnd()
  }
  return sliced.trimEnd()
}

export function botWorkspaceDir(agentId: string, dataDir?: string): string {
  const safeAgentId = assertSafeAgentId(agentId)
  const baseDir = dataDir ?? DATA_DIR
  const botsRoot = path.resolve(baseDir, "bots")
  const dir = path.join(baseDir, "bots", safeAgentId)
  const resolved = path.resolve(dir)
  const rel = path.relative(botsRoot, resolved)
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Resolved workspace path escapes bots directory for "${agentId}".`)
  }
  return dir
}

export function botAgentsMdPath(agentId: string, dataDir?: string): string {
  return path.join(botWorkspaceDir(agentId, dataDir), "AGENTS.md")
}

export function readBotAgentsMd(agentId: string, dataDir?: string): string | null {
  const filePath = botAgentsMdPath(agentId, dataDir)
  let raw: string
  try {
    raw = fs.readFileSync(filePath, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null
    throw error
  }
  const capped = capAgentsMd(raw)
  return capped.length > 0 ? capped : null
}

export function writeBotAgentsMd(
  agentId: string,
  content: string,
  dataDir?: string
): string {
  const filePath = botAgentsMdPath(agentId, dataDir)
  const dir = path.dirname(filePath)
  const capped = capAgentsMd(content)

  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = path.join(
    dir,
    `.AGENTS.md.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`
  )
  try {
    fs.writeFileSync(tmpPath, capped ? `${capped}\n` : "", "utf8")
    fs.renameSync(tmpPath, filePath)
  } catch (error) {
    try {
      fs.rmSync(tmpPath, { force: true })
    } catch {
      // ignore cleanup error
    }
    throw error
  }
  return capped
}

export function buildInitialBotAgentsMd(agent: {
  id: string
  name: string
  role?: string | null
}): string {
  const name = agent.name.trim() || agent.id
  const role = agent.role?.trim()
  const lines = [`# ${name} — Workspace Notes`]
  if (role) {
    lines.push("", `Role: ${role}`)
  }
  lines.push(
    "",
    "## Durable Notes",
    "Add persistent instructions, conventions, or workspace notes for this bot here. Content outside the auto-managed distilled block is preserved.",
    "",
    DISTILLED_START_MARKER,
    DISTILLED_END_MARKER
  )
  return lines.join("\n")
}

export function ensureBotAgentsMd(
  agent: { id: string; name: string; role?: string | null },
  dataDir?: string
): string {
  const existing = readBotAgentsMd(agent.id, dataDir)
  if (existing !== null) return existing
  const initial = buildInitialBotAgentsMd(agent)
  return writeBotAgentsMd(agent.id, initial, dataDir)
}

export function botAgentsMdPromptSection(
  agentId: string,
  dataDir?: string
): string | null {
  const content = readBotAgentsMd(agentId, dataDir)
  if (!content) return null
  return `# Bot Workspace Notes (AGENTS.md)\n${content}`
}

import { eq } from "drizzle-orm"
import { nanoid } from "nanoid"

import { db } from "@/db"
import { agents, memories, messages, threads, type Agent } from "@/db/schema"
import { resolveHarness } from "@/lib/agent/runtime"
import { runHarnessTurn } from "@/lib/harnesses/runner"
import {
  formatCallDuration,
  formatUsd,
  historyTranscript,
  parseVoiceHistory,
  voiceChatMarker,
  type VoiceTurn,
} from "@/lib/voice/elevenlabs"

const MAX_BULLETS = 4
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

type Summary = { bullets: string[]; facts: string[] }

// Without a harness: a few lines on what the user brought up, never the transcript
function fallbackSummary(history: VoiceTurn[]): Summary {
  const said = history.filter((turn) => turn.role === "user").map((turn) => turn.text)
  if (said.length === 0)
    return { bullets: ["A short call; nothing was discussed."], facts: [] }
  const topics = said.slice(0, 3).map((text) => `You brought up: ${clip(text, 120)}`)
  if (said.length > 3) topics.push(`…and ${said.length - 3} more points.`)
  return { bullets: topics, facts: [] }
}

const bulletLines = (block: string | undefined) =>
  (block ?? "")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean)

function parseSummary(text: string): Summary | null {
  const match = /BRIEF:\s*([\s\S]*?)(?:\n\s*FACTS:\s*([\s\S]*))?$/i.exec(text.trim())
  if (!match) return null
  const bullets = bulletLines(match[1]).slice(0, MAX_BULLETS)
  if (bullets.length === 0) return null
  const facts = bulletLines(match[2]).filter((fact) => !/^none\.?$/i.test(fact))
  return { bullets, facts: facts.slice(0, 5) }
}

async function summarize(agent: Agent, history: VoiceTurn[], signal: AbortSignal) {
  const fallback = fallbackSummary(history)
  if (!history.some((turn) => turn.role === "user")) return fallback
  const harness = resolveHarness(agent)
  if (!harness) return fallback
  try {
    const result = await runHarnessTurn({
      harness: harness.harness,
      model: harness.model,
      permissionMode: agent.permissionMode,
      systemPrompt: `You write the brief that closes a voice call between the user and ${agent.name}. Write in the language of the call.`,
      prompt: `Call transcript:
${historyTranscript(history, agent.name)}

Answer in exactly this format and nothing else:
BRIEF:
- 2 to 4 short bullets: what was discussed, decided, or left to do. Never quote the whole transcript.
FACTS:
- Lasting facts about the user worth remembering, or "none".`,
      signal,
    })
    return parseSummary(result.text) ?? fallback
  } catch {
    return fallback
  }
}

// Closes a call: one assistant message in the thread with the
// "Voice chat · MM:SS" marker and a concise brief, plus a bot memory note
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const agentId = typeof body?.agentId === "string" ? body.agentId : ""
  const threadId = typeof body?.threadId === "string" ? body.threadId : ""
  if (!agentId || !threadId) {
    return Response.json({ error: "agentId and threadId are required." }, { status: 400 })
  }
  const number = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0
  const durationSec = Math.round(number(body?.durationSec))
  const totalChars = Math.round(number(body?.totalChars))
  const totalCostUsd = number(body?.totalCostUsd)
  const history = parseVoiceHistory(body?.history)

  const agent = db.select().from(agents).where(eq(agents.id, agentId)).get()
  if (!agent) return Response.json({ error: "Bot not found." }, { status: 404 })
  const thread = db.select().from(threads).where(eq(threads.id, threadId)).get()
  if (!thread) return Response.json({ error: "Thread not found." }, { status: 404 })

  const summary = await summarize(agent, history, request.signal)
  const marker = voiceChatMarker(durationSec)
  const lines = summary.bullets.map((bullet) => `- ${bullet}`)
  if (totalCostUsd > 0) {
    lines.push("", `Voice cost: ${formatUsd(totalCostUsd)} · ${totalChars} characters`)
  }
  const brief = lines.join("\n")

  const now = new Date()
  db.transaction((tx) => {
    tx.insert(messages)
      .values({
        id: nanoid(),
        threadId,
        role: "assistant",
        parts: [{ type: "text", text: brief }],
        metadata: {
          agentId,
          voiceCall: {
            durationMs: durationSec * 1000,
            marker,
            characters: totalChars,
            costUsd: totalCostUsd,
          },
        },
        createdAt: now,
      })
      .run()
    tx.update(threads)
      .set({ preview: clip(`${marker}: ${summary.bullets[0]}`, 140), activeAt: now })
      .where(eq(threads.id, threadId))
      .run()
    if (history.some((turn) => turn.role === "user")) {
      const notes = summary.facts.length > 0 ? summary.facts : summary.bullets
      tx.insert(memories)
        .values({
          agentId,
          scope: "bot",
          content: `Voice call on ${now.toISOString().slice(0, 10)} (${formatCallDuration(durationSec)}): ${notes.join("; ")}`,
        })
        .run()
    }
  })

  return Response.json({ brief, marker })
}

import { eq } from "drizzle-orm"

import { db } from "@/db"
import { agents, type Agent } from "@/db/schema"
import { memoryPrompt } from "@/lib/agent/instructions"
import { resolveHarness } from "@/lib/agent/runtime"
import { runHarnessTurn } from "@/lib/harnesses/runner"
import {
  estimateElevenLabsCost,
  historyTranscript,
  parseVoiceHistory,
  toSpokenText,
  type VoiceLanguage,
} from "@/lib/voice/elevenlabs"

const LANGUAGE_RULE: Record<VoiceLanguage, string> = {
  auto: "Answer in the language the user speaks (Ukrainian, Russian, or English).",
  en: "Answer in English.",
  ru: "Отвечай по-русски.",
  uk: "Відповідай українською.",
}

function voiceSystemPrompt(agent: Agent, language: VoiceLanguage) {
  return [
    `You are ${agent.name}, ${agent.role}. You are on a live voice call with the user.`,
    agent.instructions?.trim(),
    memoryPrompt(agent.id),
    `# Voice call
Your reply is read aloud by a text-to-speech voice.
- Keep it short and natural: one to three spoken sentences.
- No markdown, lists, headings, code, links or emoji.
- ${LANGUAGE_RULE[language]}`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

// One spoken turn on the bot's harness (`claude` / `agy`). The call's own
// history is passed along; nothing is written to the main thread.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    agentId?: unknown
    text?: unknown
    history?: unknown
    language?: unknown
  } | null
  const agentId = typeof body?.agentId === "string" ? body.agentId : ""
  const text = typeof body?.text === "string" ? body.text.trim().slice(0, 2000) : ""
  if (!agentId || !text) {
    return Response.json({ error: "agentId and text are required." }, { status: 400 })
  }
  const language: VoiceLanguage =
    body?.language === "en" || body?.language === "ru" || body?.language === "uk"
      ? body.language
      : "auto"

  const agent = db.select().from(agents).where(eq(agents.id, agentId)).get()
  if (!agent) return Response.json({ error: "Bot not found." }, { status: 404 })

  const harness = resolveHarness(agent)
  if (!harness) {
    return Response.json(
      {
        error:
          "Voice calls run on the claude or agy CLI. Install one, or pick it for this bot.",
      },
      { status: 409 }
    )
  }

  const history = historyTranscript(parseVoiceHistory(body?.history, 20), agent.name)
  const prompt = `${history ? `Call so far:\n${history}\n\n` : ""}User just said: ${text}\n\nReply out loud.`

  try {
    const result = await runHarnessTurn({
      harness: harness.harness,
      model: harness.model,
      permissionMode: agent.permissionMode,
      prompt,
      systemPrompt: voiceSystemPrompt(agent, language),
      signal: request.signal,
    })
    const reply = toSpokenText(result.text)
    if (!reply) {
      return Response.json(
        { error: result.error ?? "The bot had nothing to say." },
        { status: 502 }
      )
    }
    return Response.json({
      reply,
      characters: reply.length,
      costUsd: estimateElevenLabsCost(reply.length),
    })
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 502 }
    )
  }
}

import { eq } from "drizzle-orm"

import { db } from "@/db"
import { settings } from "@/db/schema"
import {
  estimateElevenLabsCost,
  MAX_SPEECH_CHARS,
  resolveElevenLabsKey,
  resolveVoiceId,
  streamElevenLabsSpeech,
  toSpokenText,
} from "@/lib/voice/elevenlabs"

const BROWSER_HINT = "Add an ElevenLabs key in Settings → Voice for a natural voice."

function readSetting(key: string) {
  return db.select().from(settings).where(eq(settings.key, key)).get()?.value
}

function browserFallback(characters: number, status = 200, error?: string) {
  return Response.json(
    {
      fallback: "browser",
      characters,
      costUsd: 0,
      hint: BROWSER_HINT,
      ...(error && { error }),
    },
    { status }
  )
}

// Speaks one reply: MP3 streamed from ElevenLabs Flash v2.5, or a JSON
// answer telling the call bar to use the browser's own speech
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    text?: unknown
    voice?: unknown
    voiceId?: unknown
  } | null
  const text =
    typeof body?.text === "string"
      ? toSpokenText(body.text).slice(0, MAX_SPEECH_CHARS)
      : ""
  if (!text) return Response.json({ error: "Nothing to say." }, { status: 400 })
  const characters = text.length

  const apiKey = resolveElevenLabsKey(readSetting("elevenlabs_api_key"))
  if (!apiKey) return browserFallback(characters)

  const voiceId = resolveVoiceId({
    voice: typeof body?.voice === "string" ? body.voice : null,
    voiceId: typeof body?.voiceId === "string" ? body.voiceId : null,
    override: readSetting("elevenlabs_voice_id"),
  })

  let upstream: Response
  try {
    upstream = await streamElevenLabsSpeech({
      text,
      voiceId,
      apiKey,
      signal: request.signal,
    })
  } catch {
    return browserFallback(characters, 502, "ElevenLabs could not be reached.")
  }
  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => "")
    return browserFallback(
      characters,
      502,
      `ElevenLabs answered ${upstream.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`
    )
  }

  return new Response(upstream.body, {
    headers: {
      "content-type": "audio/mpeg",
      "cache-control": "no-store",
      "X-Voice-Provider": "elevenlabs",
      "X-Voice-Characters": String(characters),
      "X-Voice-Cost-Usd": String(estimateElevenLabsCost(characters)),
    },
  })
}

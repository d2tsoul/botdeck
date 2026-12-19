import { eq } from "drizzle-orm"

import { db } from "@/db"
import { settings } from "@/db/schema"
import { resolveCloudSttConfig } from "@/lib/voice/cloud-stt"
import {
  createGrokSttSession,
  getGrokSttSession,
  type GrokSttServerEvent,
} from "@/lib/voice/grok-stt-stream"
import { isWhisperLanguage, type WhisperLanguage } from "@/lib/voice/whisper"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const CALL_LANGUAGE_TO_WHISPER: Record<string, WhisperLanguage> = {
  Auto: "auto",
  English: "en",
  Russian: "ru",
  Ukrainian: "uk",
}

function readSetting(key: string): string | undefined {
  try {
    if (!db || typeof db.select !== "function") return undefined
    return db.select().from(settings).where(eq(settings.key, key)).get()?.value
  } catch {
    return undefined
  }
}

function readActiveXaiStt() {
  const config = resolveCloudSttConfig({
    provider: readSetting("ghost.stt_provider"),
    model: readSetting("ghost.stt_model"),
    xaiKey: readSetting("xai_api_key"),
    xaiProviderKey: readSetting("provider.xai.apiKey"),
  })
  return config?.provider === "xai" ? config : null
}

function defaultLanguage(): WhisperLanguage {
  const configured = readSetting("ghost.call_language")
  return (configured ? CALL_LANGUAGE_TO_WHISPER[configured] : undefined) ?? "auto"
}

// Opens an authenticated server-side WebSocket session to wss://api.grok.com/v1/stt
// and streams session/ready/transcript/error/done events back as SSE.
export async function GET(request: Request) {
  const xai = readActiveXaiStt()
  if (!xai) {
    return Response.json(
      { error: "Grok Streaming STT is not configured." },
      { status: 409 }
    )
  }

  const languageParam = new URL(request.url).searchParams.get("language")
  const language = languageParam ?? defaultLanguage()
  if (!isWhisperLanguage(language)) {
    return Response.json(
      { error: "language must be auto, ru, uk or en" },
      { status: 400 }
    )
  }

  const encoder = new TextEncoder()
  let closeSession = () => {}

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let streamClosed = false
      let heartbeat: ReturnType<typeof setInterval> | null = null

      const closeController = () => {
        if (heartbeat) {
          clearInterval(heartbeat)
          heartbeat = null
        }
        if (streamClosed) return
        streamClosed = true
        try {
          controller.close()
        } catch {}
      }

      const sendRaw = (line: string) => {
        if (streamClosed) return
        try {
          controller.enqueue(encoder.encode(line))
        } catch {
          closeSession()
        }
      }

      const sendEvent = (event: GrokSttServerEvent) => {
        sendRaw(`data: ${JSON.stringify(event)}\n\n`)
      }

      const session = createGrokSttSession({
        apiKey: xai.apiKey,
        model: xai.model,
        language,
        onEvent: sendEvent,
        onClose: closeController,
      })

      closeSession = () => {
        session.close()
        closeController()
      }

      heartbeat = setInterval(() => sendRaw(": keep-alive\n\n"), 15_000)

      request.signal.addEventListener("abort", () => {
        closeSession()
      })
    },
    cancel() {
      closeSession()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  })
}

// Appends a 16 kHz Int16 LE PCM audio chunk to an active Grok streaming session,
// or flushes & finalizes the session when ?action=finish is sent.
export async function POST(request: Request) {
  const url = new URL(request.url)
  const sessionId = url.searchParams.get("sessionId")?.trim()
  if (!sessionId) {
    return Response.json({ error: "sessionId is required." }, { status: 400 })
  }

  const session = getGrokSttSession(sessionId)
  if (!session) {
    return Response.json({ error: "Streaming session not found." }, { status: 404 })
  }

  const action = url.searchParams.get("action")
  const contentType = request.headers.get("content-type") ?? ""
  if (action === "finish" || contentType.includes("application/json")) {
    let resolvedAction = action
    if (!resolvedAction && contentType.includes("application/json")) {
      const body = (await request.json().catch(() => null)) as {
        action?: unknown
      } | null
      if (body?.action === "finish") resolvedAction = "finish"
    }
    if (resolvedAction === "finish") {
      session.finish()
      return Response.json({ ok: true })
    }
    return Response.json({ error: "Unsupported action." }, { status: 400 })
  }

  const bytes = await request.arrayBuffer()
  if (bytes.byteLength % 2 !== 0) {
    return Response.json(
      { error: "Audio must be 16-bit signed little-endian PCM." },
      { status: 400 }
    )
  }

  if (bytes.byteLength > 0) {
    session.sendAudio(new Uint8Array(bytes))
  }
  return new Response(null, { status: 204 })
}

// Immediately cancels an active Grok streaming session.
export async function DELETE(request: Request) {
  const sessionId = new URL(request.url).searchParams.get("sessionId")?.trim()
  if (!sessionId) {
    return Response.json({ error: "sessionId is required." }, { status: 400 })
  }
  getGrokSttSession(sessionId)?.close()
  return new Response(null, { status: 204 })
}

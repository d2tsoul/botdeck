import {
  ensureWhisperModel,
  getWhisperStatus,
  isWhisperLanguage,
  MAX_WHISPER_SAMPLES,
  transcribePcm16k,
  type WhisperLanguage,
} from "@/lib/voice/whisper"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Status of the local Whisper model; `?ensure=1` starts the download in the
// background without waiting for it
export async function GET(request: Request) {
  const ensure = new URL(request.url).searchParams.get("ensure") === "1"
  const { state } = getWhisperStatus()
  if (ensure && (state === "idle" || state === "error")) {
    void ensureWhisperModel().catch(() => {})
  }
  return Response.json(getWhisperStatus())
}

function badRequest(error: string) {
  return Response.json({ error }, { status: 400 })
}

async function readAudio(
  request: Request
): Promise<{ pcm: Float32Array; language: WhisperLanguage } | string> {
  const type = request.headers.get("content-type") ?? ""
  if (type.includes("application/octet-stream")) {
    const language = new URL(request.url).searchParams.get("language") ?? "auto"
    if (!isWhisperLanguage(language)) return "language must be auto, ru or en"
    const bytes = await request.arrayBuffer()
    if (bytes.byteLength % 4 !== 0) return "Audio must be 32-bit float PCM."
    return { pcm: new Float32Array(bytes), language }
  }

  const body = (await request.json().catch(() => null)) as {
    samples?: unknown
    language?: unknown
  } | null
  const language = body?.language ?? "auto"
  if (!isWhisperLanguage(language)) return "language must be auto, ru or en"
  const samples = body?.samples
  if (!Array.isArray(samples)) return "Send 16 kHz PCM samples."
  if (samples.length > MAX_WHISPER_SAMPLES) return "Audio is longer than 10 minutes."
  if (!samples.every((sample) => typeof sample === "number" && Number.isFinite(sample))) {
    return "Samples must be numbers."
  }
  return { pcm: Float32Array.from(samples as number[]), language }
}

// Transcribes 16 kHz mono PCM: a raw Float32Array body
// (application/octet-stream, ?language=auto|ru|en) or JSON { samples, language }
export async function POST(request: Request) {
  const audio = await readAudio(request)
  if (typeof audio === "string") return badRequest(audio)
  if (audio.pcm.length === 0) return badRequest("No audio was sent.")
  if (audio.pcm.length > MAX_WHISPER_SAMPLES) {
    return badRequest("Audio is longer than 10 minutes.")
  }
  try {
    return Response.json(await transcribePcm16k(audio.pcm, { language: audio.language }))
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Transcription failed.",
        status: getWhisperStatus(),
      },
      { status: 500 }
    )
  }
}

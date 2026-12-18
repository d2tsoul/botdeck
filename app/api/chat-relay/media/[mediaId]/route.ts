import { ChatRelayClient, ChatRelayError } from "@/lib/chat-relay/client"
import { getSetting } from "@/lib/config"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const RELAY_MEDIA_ID_RE = /^med_[a-f0-9]+$/
const SAFE_INLINE_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
])

function safeFilename(raw: string | null): string {
  const cleaned = (raw ?? "media").replace(/[^\w.\-() ]+/g, "_").slice(0, 128)
  return cleaned || "media"
}

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ mediaId: string }> }
) {
  const { mediaId } = await ctx.params
  const cleanId = mediaId?.trim() ?? ""
  if (!RELAY_MEDIA_ID_RE.test(cleanId)) {
    return Response.json({ error: "Invalid media id." }, { status: 400 })
  }

  const serverUrl = getSetting("chatRelay.serverUrl")?.trim()
  const token = getSetting("chatRelay.token")?.trim()
  if (!serverUrl || !token) {
    return Response.json(
      { error: "Chat relay server URL and token must be configured first." },
      { status: 400 }
    )
  }

  try {
    const client = new ChatRelayClient({ serverUrl, token })
    const media = await client.downloadMedia(cleanId)
    const normalizedType =
      media.mediaType.split(";")[0]?.trim().toLowerCase() || "application/octet-stream"
    const isSafeInlineImage = SAFE_INLINE_IMAGE_TYPES.has(normalizedType)
    const filename = safeFilename(media.filename)

    const bytes = new Uint8Array(media.data.byteLength)
    bytes.set(media.data)

    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": isSafeInlineImage ? normalizedType : "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `${isSafeInlineImage ? "inline" : "attachment"}; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": isSafeInlineImage
          ? "private, max-age=31536000, immutable"
          : "private, no-store",
      },
    })
  } catch (error) {
    if (error instanceof ChatRelayError) {
      const status = error.status >= 400 && error.status < 600 ? error.status : 502
      return Response.json({ error: error.message }, { status })
    }
    return Response.json(
      {
        error:
          error instanceof Error ? error.message : "Chat relay media request failed.",
      },
      { status: 500 }
    )
  }
}

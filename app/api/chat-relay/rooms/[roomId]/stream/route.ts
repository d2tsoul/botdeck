import { ChatRelayClient, type RelayServerEvent } from "@/lib/chat-relay/client"
import { getSetting } from "@/lib/config"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const FORWARDED_EVENT_TYPES = new Set<RelayServerEvent["type"]>([
  "message",
  "typing",
  "presence",
  "bot_registered",
  "subscribed",
  "connected",
  "error",
])

export async function GET(
  request: Request,
  ctx: { params: Promise<{ roomId: string }> }
) {
  const { roomId } = await ctx.params
  if (!roomId?.trim()) {
    return Response.json({ error: "Room id is required." }, { status: 400 })
  }

  const serverUrl = getSetting("chatRelay.serverUrl")?.trim()
  const token = getSetting("chatRelay.token")?.trim()
  if (!serverUrl || !token) {
    return Response.json(
      { error: "Chat relay server URL and token must be configured first." },
      { status: 400 }
    )
  }

  const encoder = new TextEncoder()
  let cleanup = () => {}

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      let wasOpen = false
      let keepaliveTimer: ReturnType<typeof setInterval> | null = null
      let unsubEvent: (() => void) | null = null
      let unsubState: (() => void) | null = null

      const client = new ChatRelayClient({
        serverUrl,
        token,
        autoReconnect: false,
      })

      cleanup = () => {
        if (closed) return
        closed = true
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer)
          keepaliveTimer = null
        }
        if (unsubEvent) {
          unsubEvent()
          unsubEvent = null
        }
        if (unsubState) {
          unsubState()
          unsubState = null
        }
        client.disconnect()
        try {
          controller.close()
        } catch {
          // Controller may already be closed
        }
      }

      const sendRaw = (chunk: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          cleanup()
        }
      }

      const sendEvent = (event: RelayServerEvent) => {
        sendRaw(`data: ${JSON.stringify(event)}\n\n`)
      }

      if (request.signal.aborted) {
        cleanup()
        return
      }

      request.signal.addEventListener("abort", cleanup, { once: true })

      sendRaw("retry: 3000\n\n")

      keepaliveTimer = setInterval(() => {
        sendRaw(": keepalive\n\n")
      }, 20_000)
      if (typeof keepaliveTimer === "object" && "unref" in keepaliveTimer) {
        keepaliveTimer.unref()
      }

      unsubEvent = client.onEvent((event) => {
        if (closed) return
        if (!FORWARDED_EVENT_TYPES.has(event.type)) return
        if ("roomId" in event && event.roomId !== roomId) return
        sendEvent(event)
      })

      unsubState = client.onStateChange((state) => {
        if (state === "open") {
          wasOpen = true
        } else if (state === "closed" && wasOpen && !closed) {
          sendEvent({
            type: "error",
            error: "Chat relay stream disconnected",
          })
          cleanup()
        }
      })

      void client
        .connectWs({ roomId })
        .then(() => {
          if (closed) return
          client.subscribeRoom(roomId)
        })
        .catch((error) => {
          if (closed) return
          sendEvent({
            type: "error",
            error:
              error instanceof Error
                ? error.message
                : "Failed to connect to chat relay stream",
          })
          cleanup()
        })
    },
    cancel() {
      cleanup()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}

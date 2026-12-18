import { getChatRelayStatus } from "@/lib/chat-relay/bridge"
import { ChatRelayClient } from "@/lib/chat-relay/client"
import { parseRoomIds, type ChatRelayRoomsPayload } from "@/lib/chat-relay/invite-url"
import { getSetting } from "@/lib/config"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET() {
  const serverUrl = getSetting("chatRelay.serverUrl")?.trim() ?? ""
  const token = getSetting("chatRelay.token")?.trim() ?? ""
  const bridgeStatus = getChatRelayStatus()
  const bridgedRoomIds =
    bridgeStatus.running && bridgeStatus.rooms.length > 0
      ? bridgeStatus.rooms
      : parseRoomIds(getSetting("chatRelay.roomIds"))

  if (!serverUrl || !token) {
    const payload: ChatRelayRoomsPayload = {
      configured: false,
      connected: false,
      me: null,
      rooms: [],
      bridgedRoomIds: [],
    }
    return Response.json(payload)
  }

  try {
    const client = new ChatRelayClient({ serverUrl, token })
    const [meRes, rooms] = await Promise.all([client.me(), client.listRooms()])
    const payload: ChatRelayRoomsPayload = {
      configured: true,
      connected: bridgeStatus.connected,
      me: meRes.user,
      rooms,
      bridgedRoomIds,
    }
    return Response.json(payload)
  } catch (error) {
    const payload: ChatRelayRoomsPayload = {
      configured: true,
      connected: false,
      me: null,
      rooms: [],
      bridgedRoomIds,
      error:
        error instanceof Error ? error.message : "Failed to reach chat relay server.",
    }
    return Response.json(payload)
  }
}

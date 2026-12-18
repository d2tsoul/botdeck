import { RoomView } from "@/components/rooms/room-view"

function safeDecodeRoomId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export default async function RoomPage({
  params,
}: {
  params: Promise<{ roomId: string }>
}) {
  const { roomId } = await params
  return <RoomView roomId={safeDecodeRoomId(roomId)} />
}

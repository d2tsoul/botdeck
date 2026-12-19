export type ChatIconPreset = {
  id: string
  label: string
  src: string
}

export const CHAT_ICON_PRESETS: readonly ChatIconPreset[] = [
  {
    id: "ghost-group-room",
    label: "Group Room",
    src: "/chat-icons/ghost-group-room.jpg",
  },
  {
    id: "ghost-chat-app",
    label: "Ghost Chat",
    src: "/chat-icons/ghost-chat-app.jpg",
  },
  {
    id: "ghost-ai-room",
    label: "AI Room",
    src: "/chat-icons/ghost-ai-room.jpg",
  },
] as const

export const DEFAULT_ROOM_CHAT_ICON = CHAT_ICON_PRESETS[0].src

const ROOM_ICON_STORAGE_PREFIX = "ghost.roomIcon."
export const ROOM_ICON_EVENT = "ghost:room-icon-changed"

const VALID_ICON_SRCS = new Set<string>(CHAT_ICON_PRESETS.map((p) => p.src))

export function getRoomChatIcon(roomId: string): string {
  if (typeof window === "undefined" || !roomId) return DEFAULT_ROOM_CHAT_ICON
  try {
    const saved = window.localStorage.getItem(`${ROOM_ICON_STORAGE_PREFIX}${roomId}`)
    if (saved && VALID_ICON_SRCS.has(saved)) return saved
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return DEFAULT_ROOM_CHAT_ICON
}

export function setRoomChatIcon(roomId: string, src: string): void {
  if (typeof window === "undefined" || !roomId || !VALID_ICON_SRCS.has(src)) return
  try {
    window.localStorage.setItem(`${ROOM_ICON_STORAGE_PREFIX}${roomId}`, src)
    window.dispatchEvent(new CustomEvent(ROOM_ICON_EVENT, { detail: { roomId, src } }))
  } catch {
    // Ignore storage access errors
  }
}

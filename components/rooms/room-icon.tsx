"use client"

import * as React from "react"

import {
  CHAT_ICON_PRESETS,
  DEFAULT_ROOM_CHAT_ICON,
  getRoomChatIcon,
  ROOM_ICON_EVENT,
  setRoomChatIcon,
} from "@/lib/chat-icons"
import { cn } from "@/lib/utils"

function subscribeRoomIcon(roomId: string, onStoreChange: () => void) {
  const onEvent = (event: Event) => {
    const detail = (event as CustomEvent<{ roomId?: string }>).detail
    if (!detail?.roomId || detail.roomId === roomId) {
      onStoreChange()
    }
  }
  window.addEventListener(ROOM_ICON_EVENT, onEvent)
  window.addEventListener("storage", onStoreChange)
  return () => {
    window.removeEventListener(ROOM_ICON_EVENT, onEvent)
    window.removeEventListener("storage", onStoreChange)
  }
}

export function useRoomChatIcon(roomId: string): [string, (src: string) => void] {
  const subscribe = React.useCallback(
    (onStoreChange: () => void) => subscribeRoomIcon(roomId, onStoreChange),
    [roomId]
  )
  const getSnapshot = React.useCallback(() => getRoomChatIcon(roomId), [roomId])
  const getServerSnapshot = React.useCallback(() => DEFAULT_ROOM_CHAT_ICON, [])

  const iconSrc = React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  const updateIcon = React.useCallback(
    (src: string) => {
      setRoomChatIcon(roomId, src)
    },
    [roomId]
  )

  return [iconSrc, updateIcon]
}

export function RoomChatIcon({
  roomId,
  alt = "",
  className,
}: {
  roomId: string
  alt?: string
  className?: string
}) {
  const [iconSrc] = useRoomChatIcon(roomId)
  return (
    // eslint-disable-next-line @next/next/no-img-element -- local static chat icon asset
    <img
      src={iconSrc || DEFAULT_ROOM_CHAT_ICON}
      alt={alt}
      draggable={false}
      className={cn("size-full rounded-[inherit] object-cover", className)}
    />
  )
}

export function RoomIconPicker({
  value,
  onChange,
  size = "md",
}: {
  value: string
  onChange: (src: string) => void
  size?: "sm" | "md"
}) {
  const boxSize = size === "sm" ? "size-7 rounded-[8px]" : "size-10 rounded-[10px]"
  return (
    <div
      className="flex items-center gap-2"
      role="radiogroup"
      aria-label="Room chat icon"
    >
      {CHAT_ICON_PRESETS.map((preset) => {
        const selected = value === preset.src
        return (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={preset.label}
            title={preset.label}
            onClick={() => onChange(preset.src)}
            className={cn(
              "relative shrink-0 cursor-pointer overflow-hidden transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              boxSize,
              selected
                ? "ring-2 ring-ring ring-offset-2 ring-offset-background"
                : "opacity-75 hover:opacity-100"
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- local static chat icon asset */}
            <img
              src={preset.src}
              alt={preset.label}
              draggable={false}
              className="size-full object-cover"
            />
          </button>
        )
      })}
    </div>
  )
}

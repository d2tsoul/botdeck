"use client"

import { RoomDialog } from "@/components/dialogs/room-dialog"
import { useWorkspace } from "@/components/workspace/context"

export function WorkspaceRoomDialog() {
  const { roomDialog, closeDialog, refreshRelayRooms } = useWorkspace()

  return (
    <RoomDialog
      open={roomDialog.open}
      initialMode={roomDialog.mode}
      onOpenChange={(open) => {
        if (!open) closeDialog()
      }}
      onJoinedOrCreated={() => {
        void refreshRelayRooms()
      }}
    />
  )
}

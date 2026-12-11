"use client"

import { PlusIcon } from "lucide-react"

import { useWorkspace } from "@/components/workspace/context"

// Ghost "A · Quiet" empty state, shown on `/` only when no bots exist yet
export function EmptyWorkspace() {
  const { openAgentDialog } = useWorkspace()
  return (
    <div
      data-slot="empty-workspace"
      data-variant="A · Quiet"
      className="flex min-h-0 flex-1 items-center justify-center bg-[#0E0E10] p-6 font-['Helvetica_Neue',Helvetica,Arial,sans-serif]"
    >
      <div className="flex w-full max-w-[360px] flex-col items-center gap-4 rounded-[20px] bg-[#1A1A1D] px-8 py-10 text-center">
        <h1 className="text-[17px] font-medium text-white">Create your first bot</h1>
        <p className="text-[13px] text-white/55">
          Your conversations will open here as soon as you have a bot.
        </p>
        <button
          type="button"
          onClick={() => openAgentDialog()}
          className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-[13px] font-medium text-[#0E0E10] transition-opacity hover:opacity-90"
        >
          <PlusIcon className="size-3.5" />
          New bot
        </button>
      </div>
    </div>
  )
}

"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { MessageCircleIcon, PlusIcon } from "lucide-react"
import { nanoid } from "nanoid"

import { createAgent } from "@/actions/agents"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useWorkspace } from "@/components/workspace/context"
import type { SystemStatus } from "@/queries/workspace"

const CLAUDE_MODEL = "harness:claude/claude-opus-5-5"
const AGY_MODEL = "harness:agy/gemini-4-neon-medium"

// Claude when installed (or when nothing is installed yet, so the chat offers
// its 1-click installer straight away); Antigravity only when it's the sole CLI
export function pickStarterModel(harnesses: SystemStatus["harnesses"]) {
  return !harnesses.claude && harnesses.agy ? AGY_MODEL : CLAUDE_MODEL
}

function Readiness({
  label,
  value,
  ready,
}: {
  label: string
  value: string
  ready: boolean
}) {
  return (
    <li
      data-slot="readiness"
      data-ready={ready}
      className="flex items-center justify-between gap-3 text-[12px]"
    >
      <span className="flex items-center gap-2 text-white/70">
        <span className={`size-1.5 rounded-full ${ready ? "bg-white" : "bg-white/25"}`} />
        {label}
      </span>
      <span className={ready ? "text-white/80" : "text-white/40"}>{value}</span>
    </li>
  )
}

// Ghost "A · Quiet" empty state, shown on `/` only when no bots exist yet
export function EmptyWorkspace() {
  const { openAgentDialog, status } = useWorkspace()
  const router = useRouter()
  const [creating, setCreating] = React.useState(false)
  const { claude, agy } = status.harnesses

  const startChatting = async () => {
    if (creating) return
    setCreating(true)
    try {
      const { agent, threadId } = await createAgent({
        name: "Ghost",
        role: "Personal assistant",
        instructions: "",
        model: pickStarterModel(status.harnesses),
        glyph: nanoid(10),
        voice: "Female · English",
        avatarUrl: null,
        keepOnDesktop: false,
      })
      router.push(`/a/${agent.id}/${threadId}`)
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't start the chat",
        description: error instanceof Error ? error.message : undefined,
      })
      setCreating(false)
    }
  }

  return (
    <div
      data-slot="empty-workspace"
      data-variant="A · Quiet"
      className="flex min-h-0 flex-1 items-center justify-center bg-[#0E0E10] p-6 font-['Helvetica_Neue',Helvetica,Arial,sans-serif]"
    >
      <div className="flex w-full max-w-[360px] flex-col items-center gap-4 rounded-[20px] bg-[#1A1A1D] px-8 py-10 text-center">
        <h1 className="text-[17px] font-medium text-white">Create your first bot</h1>
        <p className="text-[13px] text-white/55">
          One click and you&apos;re chatting. Anything missing installs right in the chat.
        </p>
        <ul className="flex w-full flex-col gap-2 rounded-[12px] bg-white/[0.04] px-4 py-3">
          <Readiness
            label="Claude Code"
            value={claude ? "Ready" : "Install in chat"}
            ready={claude}
          />
          <Readiness
            label="Antigravity"
            value={agy ? "Ready" : "Install in chat"}
            ready={agy}
          />
          <Readiness label="Local Voice (Whisper)" value="Built-in" ready />
        </ul>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={startChatting}
            disabled={creating}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-[13px] font-medium text-[#0E0E10] transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {creating ? (
              <Spinner className="size-3.5" />
            ) : (
              <MessageCircleIcon className="size-3.5" />
            )}
            Start chatting
          </button>
          <button
            type="button"
            onClick={() => openAgentDialog()}
            disabled={creating}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-white/15 disabled:opacity-60"
          >
            <PlusIcon className="size-3.5" />
            New bot
          </button>
        </div>
      </div>
    </div>
  )
}

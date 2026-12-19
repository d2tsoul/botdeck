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
      <span className="flex items-center gap-2 text-foreground/80">
        <span
          className={`size-1.5 rounded-full ${ready ? "bg-foreground" : "bg-muted-foreground/40"}`}
        />
        {label}
      </span>
      <span className={ready ? "text-foreground/90" : "text-muted-foreground"}>
        {value}
      </span>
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
      className="flex min-h-0 flex-1 items-center justify-center bg-background p-6 font-sans"
    >
      <div className="flex w-full max-w-[360px] flex-col items-center gap-4 rounded-2xl border border-border bg-card px-8 py-10 text-center text-card-foreground">
        <h1 className="text-[17px] font-medium text-foreground">Create your first bot</h1>
        <p className="text-[13px] text-muted-foreground">
          One click and you&apos;re chatting. Anything missing installs right in the chat.
        </p>
        <ul className="flex w-full flex-col gap-2 rounded-xl bg-muted/60 px-4 py-3">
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
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-[13px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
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
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-secondary px-4 py-2 text-[13px] font-medium text-secondary-foreground transition-colors hover:bg-secondary/80 disabled:opacity-60"
          >
            <PlusIcon className="size-3.5" />
            New bot
          </button>
        </div>
      </div>
    </div>
  )
}

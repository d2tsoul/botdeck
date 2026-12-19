"use client"

import * as React from "react"
import { CheckIcon, XIcon } from "lucide-react"

import {
  startSignInPoll,
  type SignInPollHandle,
} from "@/components/settings/coding-agents"
import { Spinner } from "@/components/ui/spinner"
import type { HarnessId } from "@/db/schema"
import {
  CLAUDE_LOGIN_OPTIONS,
  HARNESS_INSTALL_INFO,
  isHarnessId,
  type ClaudeLoginMethod,
  type HarnessStatusEntry,
} from "@/lib/harnesses/models"

// Ghost's in-chat offer to sign in to an installed CLI harness (Claude Code
// `claude` or Antigravity `agy`), in the shared bubble style.

const POLL_INTERVAL_MS = 2_000
const POLL_TIMEOUT_MS = 5 * 60 * 1_000
// Brief beat so "Signed in" is visibly rendered before the parent clears the
// card and resends the waiting message
const SIGNED_IN_HANDOFF_MS = 600

const PRIMARY_BUTTON =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-[12.5px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-70"

const SECONDARY_BUTTON =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-secondary px-3 text-[12.5px] text-secondary-foreground transition-colors hover:bg-secondary/80 disabled:opacity-70"

type SignInState =
  { kind: "idle"; error?: string } | { kind: "waiting" } | { kind: "signed-in" }

async function fetchHarnessStatuses(): Promise<Partial<
  Record<HarnessId, HarnessStatusEntry>
> | null> {
  try {
    const response = await fetch("/api/harnesses/status", { cache: "no-store" })
    if (!response.ok) return null
    const body = (await response.json()) as { harnesses?: HarnessStatusEntry[] }
    const next: Partial<Record<HarnessId, HarnessStatusEntry>> = {}
    for (const entry of body.harnesses ?? []) {
      if (isHarnessId(entry.id)) {
        next[entry.id] = entry
      }
    }
    return next
  } catch {
    return null
  }
}

export function HarnessSignInCard({
  harness,
  botName,
  onSignedIn,
  onDismiss,
}: {
  harness: HarnessId
  botName: string
  onSignedIn: (harness: HarnessId) => void
  onDismiss: () => void
}) {
  const info = HARNESS_INSTALL_INFO[harness]
  const [state, setState] = React.useState<SignInState>({ kind: "idle" })
  const pollRef = React.useRef<SignInPollHandle | null>(null)
  const handoffTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = React.useRef(true)
  const attemptRef = React.useRef(0)
  const onSignedInRef = React.useRef(onSignedIn)
  React.useEffect(() => {
    onSignedInRef.current = onSignedIn
  }, [onSignedIn])

  const stopPolling = React.useCallback(() => {
    attemptRef.current += 1
    pollRef.current?.stop()
    pollRef.current = null
    if (handoffTimerRef.current !== null) {
      clearTimeout(handoffTimerRef.current)
      handoffTimerRef.current = null
    }
  }, [])

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopPolling()
    }
  }, [stopPolling])

  const startSignIn = async (method?: ClaudeLoginMethod) => {
    stopPolling()
    const attempt = attemptRef.current
    setState({ kind: "waiting" })
    try {
      const response = await fetch("/api/harnesses/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(method ? { harness, method } : { harness }),
      })
      if (!mountedRef.current || attemptRef.current !== attempt) return
      if (!response.ok) {
        setState({ kind: "idle", error: "Couldn't open sign-in. Try again." })
        return
      }
      pollRef.current = startSignInPoll({
        intervalMs: POLL_INTERVAL_MS,
        timeoutMs: POLL_TIMEOUT_MS,
        fetchStatuses: fetchHarnessStatuses,
        isSignedIn: (fresh) => Boolean(fresh[harness]?.signedIn),
        onStatuses: () => {},
        onSignedIn: () => {
          pollRef.current = null
          if (!mountedRef.current || attemptRef.current !== attempt) return
          setState({ kind: "signed-in" })
          handoffTimerRef.current = setTimeout(() => {
            handoffTimerRef.current = null
            if (!mountedRef.current || attemptRef.current !== attempt) return
            onSignedInRef.current(harness)
          }, SIGNED_IN_HANDOFF_MS)
        },
        onTimeout: () => {
          pollRef.current = null
          if (!mountedRef.current || attemptRef.current !== attempt) return
          setState({ kind: "idle", error: "Sign-in didn't finish in time." })
        },
      })
    } catch {
      if (!mountedRef.current || attemptRef.current !== attempt) return
      setState({ kind: "idle", error: "Couldn't open sign-in. Try again." })
    }
  }

  const cancel = () => {
    stopPolling()
    setState({ kind: "idle" })
  }

  const dismiss = () => {
    stopPolling()
    onDismiss()
  }

  return (
    <div
      role="region"
      aria-label={`Sign in to ${info.name}`}
      className="flex w-full flex-col gap-2.5 rounded-2xl border border-border bg-card px-4 py-3.5 text-[15px] leading-[1.6] text-card-foreground"
    >
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-medium">
            Sign in to {info.name} to talk to {botName}
          </span>
          {state.kind === "idle" && state.error && (
            <span className="text-destructive">{state.error}</span>
          )}
        </div>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={dismiss}
          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>

      {state.kind === "waiting" ? (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner className="size-3.5 text-muted-foreground" />
          <span>Finish signing in in your browser…</span>
          <button
            type="button"
            onClick={cancel}
            className="ml-1 cursor-pointer text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
          >
            Cancel
          </button>
        </div>
      ) : state.kind === "signed-in" ? (
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <CheckIcon className="size-3.5 text-foreground" />
          Signed in
        </span>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {harness === "claude" ? (
            CLAUDE_LOGIN_OPTIONS.map((option, index) => (
              <button
                key={option.id}
                type="button"
                onClick={() => void startSignIn(option.id)}
                className={index === 0 ? PRIMARY_BUTTON : SECONDARY_BUTTON}
              >
                {option.label}
              </button>
            ))
          ) : (
            <button
              type="button"
              onClick={() => void startSignIn()}
              className={PRIMARY_BUTTON}
            >
              Sign in with Google
            </button>
          )}
        </div>
      )}
    </div>
  )
}

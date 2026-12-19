"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { ChevronDownIcon } from "lucide-react"

import type { HarnessId } from "@/db/schema"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  CLAUDE_LOGIN_OPTIONS,
  HARNESS_INSTALL_INFO,
  type ClaudeLoginMethod,
  type HarnessSimulationMode,
  type HarnessStatusEntry,
} from "@/lib/harnesses/models"

const HARNESS_IDS: readonly HarnessId[] = ["claude", "agy"]
const POLL_INTERVAL_MS = 2_000
const POLL_TIMEOUT_MS = 5 * 60 * 1_000

const PRIMARY_BTN =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 active:bg-primary/80 disabled:cursor-default disabled:opacity-75"

const SECONDARY_BTN =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-secondary px-3 text-[12px] text-secondary-foreground transition-colors hover:bg-secondary/80 active:bg-accent disabled:cursor-default disabled:opacity-40"

type RowUiState = {
  installing: boolean
  installError: string | null
  signingIn: boolean
  signInError: string | null
  copied: boolean
}

const INITIAL_ROW_UI: RowUiState = {
  installing: false,
  installError: null,
  signingIn: false,
  signInError: null,
  copied: false,
}

export function formatPlanLabel(plan: string | null | undefined): string | null {
  const trimmed = plan?.trim()
  if (!trimmed) return null
  return trimmed[0].toUpperCase() + trimmed.slice(1)
}

export function installCommandForPlatform(
  harness: HarnessId,
  platform: string = typeof navigator !== "undefined"
    ? `${navigator.platform} ${navigator.userAgent}`
    : ""
): string {
  const info = HARNESS_INSTALL_INFO[harness]
  return /Win/i.test(platform) ? info.commandWindows : info.commandMacLinux
}

export function readySubtitle(entry: HarnessStatusEntry): string {
  const plan = entry.id === "claude" ? formatPlanLabel(entry.plan) : null
  return [entry.version, "Signed in", plan].filter(Boolean).join(" · ")
}

function statusUrl(simulateHarnesses?: HarnessSimulationMode | null): string {
  return simulateHarnesses
    ? `/api/harnesses/status?simulateHarnesses=${encodeURIComponent(simulateHarnesses)}`
    : "/api/harnesses/status"
}

export type SignInPollHandle = {
  stop: () => void
}

export function startSignInPoll({
  intervalMs,
  timeoutMs,
  fetchStatuses,
  isSignedIn,
  onStatuses,
  onSignedIn,
  onTimeout,
}: {
  intervalMs: number
  timeoutMs: number
  fetchStatuses: () => Promise<Partial<Record<HarnessId, HarnessStatusEntry>> | null>
  isSignedIn: (statuses: Partial<Record<HarnessId, HarnessStatusEntry>>) => boolean
  onStatuses: (statuses: Partial<Record<HarnessId, HarnessStatusEntry>>) => boolean | void
  onSignedIn: () => void
  onTimeout: () => void
}): SignInPollHandle {
  let stopped = false
  let inFlight = false

  const stop = () => {
    if (stopped) return
    stopped = true
    clearInterval(interval)
    clearTimeout(timeout)
  }

  const check = async () => {
    if (stopped || inFlight) return
    inFlight = true
    try {
      const fresh = await fetchStatuses()
      if (stopped || !fresh) return
      if (onStatuses(fresh) === false) return
      if (isSignedIn(fresh)) {
        stop()
        onSignedIn()
      }
    } finally {
      inFlight = false
    }
  }

  const interval = setInterval(() => {
    void check()
  }, intervalMs)
  const timeout = setTimeout(() => {
    stop()
    onTimeout()
  }, timeoutMs)

  return { stop }
}

export function CodingAgentsSection({
  simulateHarnesses = null,
}: {
  simulateHarnesses?: HarnessSimulationMode | null
}) {
  const router = useRouter()
  const [loading, setLoading] = React.useState(true)
  const [statuses, setStatuses] = React.useState<
    Partial<Record<HarnessId, HarnessStatusEntry>>
  >({})
  const [ui, setUi] = React.useState<Record<HarnessId, RowUiState>>({
    claude: INITIAL_ROW_UI,
    agy: INITIAL_ROW_UI,
  })

  const pollHandles = React.useRef<Partial<Record<HarnessId, SignInPollHandle>>>({})
  const copyTimers = React.useRef<Partial<Record<HarnessId, number>>>({})
  const statusSeq = React.useRef(0)
  const lastAppliedStatusSeq = React.useRef(0)

  const applyStatuses = React.useCallback(
    (seq: number, next: Partial<Record<HarnessId, HarnessStatusEntry>>) => {
      if (seq < lastAppliedStatusSeq.current) return false
      lastAppliedStatusSeq.current = seq
      setStatuses(next)
      return true
    },
    []
  )

  const patchRow = React.useCallback((id: HarnessId, patch: Partial<RowUiState>) => {
    setUi((current) => ({
      ...current,
      [id]: { ...current[id], ...patch },
    }))
  }, [])

  const stopPolling = React.useCallback((id: HarnessId) => {
    const active = pollHandles.current[id]
    if (!active) return
    active.stop()
    delete pollHandles.current[id]
  }, [])

  const fetchStatuses = React.useCallback(async (): Promise<Partial<
    Record<HarnessId, HarnessStatusEntry>
  > | null> => {
    try {
      const response = await fetch(statusUrl(simulateHarnesses), { cache: "no-store" })
      if (!response.ok) return null
      const body = (await response.json()) as { harnesses?: HarnessStatusEntry[] }
      const next: Partial<Record<HarnessId, HarnessStatusEntry>> = {}
      for (const entry of body.harnesses ?? []) {
        if (entry.id === "claude" || entry.id === "agy") {
          next[entry.id] = entry
        }
      }
      return next
    } catch {
      return null
    }
  }, [simulateHarnesses])

  React.useEffect(() => {
    let cancelled = false
    async function load() {
      const seq = ++statusSeq.current
      const next = await fetchStatuses()
      if (cancelled) return
      if (next) applyStatuses(seq, next)
      setLoading(false)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [applyStatuses, fetchStatuses])

  React.useEffect(() => {
    const activePolls = pollHandles.current
    const activeCopies = copyTimers.current
    return () => {
      for (const id of HARNESS_IDS) {
        const active = activePolls[id]
        if (active) {
          active.stop()
          delete activePolls[id]
        }
        const copyTimer = activeCopies[id]
        if (copyTimer !== undefined) window.clearTimeout(copyTimer)
      }
    }
  }, [])

  const handleInstall = async (id: HarnessId) => {
    patchRow(id, { installing: true, installError: null })
    try {
      const response = await fetch("/api/harnesses/install", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ harness: id }),
      })
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean
        installed?: boolean
        version?: string | null
      } | null
      if (!response.ok || !body?.ok) {
        patchRow(id, {
          installing: false,
          installError: `Couldn't install ${HARNESS_INSTALL_INFO[id].name}.`,
        })
        return
      }
      const seq = ++statusSeq.current
      const fresh = await fetchStatuses()
      if (fresh?.[id]?.installed) {
        applyStatuses(seq, fresh)
      } else {
        lastAppliedStatusSeq.current = ++statusSeq.current
        setStatuses((current) => ({
          ...current,
          [id]: {
            id,
            installed: true,
            version: body.version ?? null,
            signedIn: false,
            plan: null,
          },
        }))
      }
      patchRow(id, { installing: false, installError: null })
      router.refresh()
    } catch {
      patchRow(id, {
        installing: false,
        installError: `Couldn't install ${HARNESS_INSTALL_INFO[id].name}.`,
      })
    }
  }

  const handleCopyCommand = async (id: HarnessId) => {
    const command = installCommandForPlatform(id)
    try {
      await navigator.clipboard.writeText(command)
      patchRow(id, { copied: true })
      const prev = copyTimers.current[id]
      if (prev !== undefined) window.clearTimeout(prev)
      copyTimers.current[id] = window.setTimeout(() => {
        patchRow(id, { copied: false })
        delete copyTimers.current[id]
      }, 1500)
    } catch {
      toast.add({ type: "error", title: "Couldn't copy the command" })
    }
  }

  const handleSignIn = async (id: HarnessId, method?: ClaudeLoginMethod) => {
    stopPolling(id)
    patchRow(id, { signingIn: true, signInError: null })
    try {
      const response = await fetch("/api/harnesses/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(method ? { harness: id, method } : { harness: id }),
      })
      if (!response.ok) {
        patchRow(id, {
          signingIn: false,
          signInError: "Couldn't open sign-in. Try again.",
        })
        return
      }

      let reqSeq = 0
      pollHandles.current[id] = startSignInPoll({
        intervalMs: POLL_INTERVAL_MS,
        timeoutMs: POLL_TIMEOUT_MS,
        fetchStatuses: () => {
          reqSeq = ++statusSeq.current
          return fetchStatuses()
        },
        isSignedIn: (fresh) => Boolean(fresh[id]?.signedIn),
        onStatuses: (fresh) => applyStatuses(reqSeq, fresh),
        onSignedIn: () => {
          delete pollHandles.current[id]
          patchRow(id, { signingIn: false, signInError: null })
          router.refresh()
        },
        onTimeout: () => {
          delete pollHandles.current[id]
          patchRow(id, {
            signingIn: false,
            signInError: "Sign-in didn't finish in time.",
          })
        },
      })
    } catch {
      patchRow(id, {
        signingIn: false,
        signInError: "Couldn't open sign-in. Try again.",
      })
    }
  }

  return (
    <section aria-label="Coding agents" className="flex flex-col">
      <h2 className="m-0 flex min-h-[32px] items-center text-[12px] font-normal text-muted-foreground">
        Coding agents
      </h2>
      <Card className="gap-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card py-0 text-[13px] text-inherit ring-0">
        {HARNESS_IDS.map((id) => {
          const info = HARNESS_INSTALL_INFO[id]
          const entry = statuses[id]
          const rowUi = ui[id]

          let subtitle = "Checking\u2026"
          if (!loading && entry) {
            if (!entry.installed) {
              subtitle = rowUi.installError ?? "Not installed"
            } else if (entry.signedIn) {
              subtitle = readySubtitle(entry)
            } else if (rowUi.signingIn) {
              subtitle = "Finish signing in in your browser"
            } else if (rowUi.signInError) {
              subtitle = rowUi.signInError
            } else {
              subtitle = entry.version ?? "Installed"
            }
          }

          const signInLabel = rowUi.signInError ? "Sign in again" : "Sign in"

          return (
            <div
              key={id}
              data-testid={`coding-agent-row-${id}`}
              className="flex min-h-[56px] items-center justify-between gap-4 bg-card px-4 py-[10px]"
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-[13px] font-medium text-foreground">
                  {info.name}
                </span>
                <span
                  className={
                    rowUi.installError || rowUi.signInError
                      ? "text-[12px] text-destructive"
                      : "text-[12px] text-muted-foreground"
                  }
                >
                  {subtitle}
                </span>
              </span>

              <div className="flex shrink-0 items-center gap-2">
                {loading || !entry ? (
                  <Spinner className="size-3.5 text-muted-foreground" />
                ) : !entry.installed ? (
                  rowUi.installing ? (
                    <button
                      type="button"
                      disabled
                      aria-busy="true"
                      className={PRIMARY_BTN}
                    >
                      <Spinner className="size-3" />
                      Installing&#x2026;
                    </button>
                  ) : rowUi.installError ? (
                    <>
                      <button
                        type="button"
                        className={SECONDARY_BTN}
                        onClick={() => void handleCopyCommand(id)}
                      >
                        {rowUi.copied ? "Copied" : "Copy command"}
                      </button>
                      <button
                        type="button"
                        className={PRIMARY_BTN}
                        onClick={() => void handleInstall(id)}
                      >
                        Try again
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={PRIMARY_BTN}
                      onClick={() => void handleInstall(id)}
                    >
                      Download
                    </button>
                  )
                ) : entry.signedIn ? (
                  <Badge
                    variant="ghost"
                    data-state="on"
                    className="h-auto gap-2 rounded-none border-0 bg-transparent px-0 py-0 text-[12px] font-normal text-muted-foreground hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent"
                  >
                    <span
                      aria-hidden="true"
                      className="size-1.5 rounded-full bg-emerald-500"
                    />
                    Ready
                  </Badge>
                ) : rowUi.signingIn ? (
                  <Spinner className="size-3.5 text-muted-foreground" />
                ) : id === "claude" ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger className={SECONDARY_BTN}>
                      {signInLabel}
                      <ChevronDownIcon
                        aria-hidden="true"
                        className="size-3.5 text-muted-foreground"
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="w-auto min-w-[240px] border border-border bg-popover p-1 text-popover-foreground ring-0"
                    >
                      {CLAUDE_LOGIN_OPTIONS.map((option) => (
                        <DropdownMenuItem
                          key={option.id}
                          className="cursor-pointer rounded-md px-2.5 py-1.5 text-[12px]"
                          onClick={() => void handleSignIn("claude", option.id)}
                        >
                          {option.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <button
                    type="button"
                    className={SECONDARY_BTN}
                    onClick={() => void handleSignIn("agy")}
                  >
                    {signInLabel}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </Card>
    </section>
  )
}

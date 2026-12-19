"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon } from "lucide-react"

import { createAgent } from "@/actions/agents"
import { completeFirstRunSetup, type FirstRunSetupResult } from "@/actions/onboarding"
import {
  BOT_VOICES,
  buildBotInput,
  DEFAULT_BOT_PERMISSION_MODE,
} from "@/components/dialogs/agent-dialog"
import {
  startSignInPoll,
  type SignInPollHandle,
} from "@/components/settings/coding-agents"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import type { HarnessId } from "@/db/schema"
import {
  CLAUDE_LOGIN_OPTIONS,
  HARNESS_INSTALL_INFO,
  isHarnessId,
  type ClaudeLoginMethod,
  type HarnessSimulationMode,
  type HarnessStatusEntry,
} from "@/lib/harnesses/models"

export type SetupStep = "choose" | "install" | "signin" | "bot"

export const DEFAULT_BOT_NAME = "Ghost"

const POLL_INTERVAL_MS = 2_000
const POLL_TIMEOUT_MS = 5 * 60 * 1_000
// Brief beat so "Signed in" is visibly rendered before advancing to the bot step
const SIGNED_IN_HANDOFF_MS = 600

export type SetupChoice = {
  id: HarnessId
  title: string
  subtitle: string
  description: string
  testId: string
}

export const SETUP_CHOICES: readonly SetupChoice[] = [
  {
    id: "claude",
    title: "Claude",
    subtitle: "Claude Code",
    description: "Anthropic's coding assistant, powered by Claude Code.",
    testId: "setup-choice-claude",
  },
  {
    id: "agy",
    title: "Gemini",
    subtitle: "Antigravity",
    description: "Google's coding assistant, powered by Antigravity.",
    testId: "setup-choice-agy",
  },
]

type SignInState =
  | { kind: "idle" }
  | { kind: "waiting" }
  | { kind: "not-signed-in" }
  | { kind: "signed-in" }

const PRIMARY_BLUE_BTN =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-[10px] bg-[#2563EB] px-5 text-[14px] font-medium text-white shadow-sm transition-colors hover:bg-[#1D4ED8] active:bg-[#1E40AF] disabled:cursor-default disabled:opacity-75"

const SECONDARY_BTN =
  "inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[10px] bg-[#272729] px-4 text-[14px] font-medium text-[#F2F2F3] transition-colors hover:bg-[#303034] active:bg-[#3D3D3F] disabled:cursor-default disabled:opacity-40"

export function installFailureMessage(harness: HarnessId): string {
  return `Couldn't install ${HARNESS_INSTALL_INFO[harness].name}. Check your internet connection and try again.`
}

function statusUrl(simulateHarnesses?: HarnessSimulationMode | null): string {
  return simulateHarnesses
    ? `/api/harnesses/status?simulateHarnesses=${encodeURIComponent(simulateHarnesses)}`
    : "/api/harnesses/status"
}

export function FirstRunSetup({
  simulateHarnesses = null,
}: {
  simulateHarnesses?: HarnessSimulationMode | null
} = {}) {
  const router = useRouter()
  const [step, setStep] = React.useState<SetupStep>("choose")
  const [selected, setSelected] = React.useState<HarnessId>("claude")
  const [statuses, setStatuses] = React.useState<
    Partial<Record<HarnessId, HarnessStatusEntry>>
  >({})
  const [installing, setInstalling] = React.useState(false)
  const [installError, setInstallError] = React.useState<string | null>(null)
  const [checkingStatus, setCheckingStatus] = React.useState(false)
  const [signInState, setSignInState] = React.useState<SignInState>({ kind: "idle" })
  const [botName, setBotName] = React.useState(DEFAULT_BOT_NAME)
  const [saving, setSaving] = React.useState(false)

  const mountedRef = React.useRef(true)
  const statusPromiseRef = React.useRef<Promise<Partial<
    Record<HarnessId, HarnessStatusEntry>
  > | null> | null>(null)
  const pollRef = React.useRef<SignInPollHandle | null>(null)
  const handoffTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const attemptRef = React.useRef(0)
  const focusCheckActiveRef = React.useRef(false)
  const botNameInputRef = React.useRef<HTMLInputElement>(null)

  const fetchStatuses = React.useCallback(async (): Promise<Partial<
    Record<HarnessId, HarnessStatusEntry>
  > | null> => {
    try {
      const response = await fetch(statusUrl(simulateHarnesses), {
        cache: "no-store",
      })
      if (!response.ok) return null
      const data = (await response.json().catch(() => null)) as {
        harnesses?: HarnessStatusEntry[]
      } | null
      const next: Partial<Record<HarnessId, HarnessStatusEntry>> = {}
      for (const entry of data?.harnesses ?? []) {
        if (isHarnessId(entry.id)) {
          next[entry.id] = entry
        }
      }
      return next
    } catch {
      return null
    }
  }, [simulateHarnesses])

  const stopPolling = React.useCallback(() => {
    attemptRef.current += 1
    focusCheckActiveRef.current = false
    pollRef.current?.stop()
    pollRef.current = null
    if (handoffTimerRef.current !== null) {
      clearTimeout(handoffTimerRef.current)
      handoffTimerRef.current = null
    }
  }, [])

  React.useEffect(() => {
    mountedRef.current = true
    let active = true
    statusPromiseRef.current = fetchStatuses().then((next) => {
      if (active && next) setStatuses(next)
      return next
    })
    return () => {
      active = false
      mountedRef.current = false
      stopPolling()
    }
  }, [fetchStatuses, stopPolling])

  const completeSignIn = React.useCallback(() => {
    pollRef.current?.stop()
    pollRef.current = null
    focusCheckActiveRef.current = false
    if (handoffTimerRef.current !== null) {
      clearTimeout(handoffTimerRef.current)
    }
    const handoffAttempt = ++attemptRef.current
    setSignInState({ kind: "signed-in" })
    handoffTimerRef.current = setTimeout(() => {
      handoffTimerRef.current = null
      if (!mountedRef.current || attemptRef.current !== handoffAttempt) return
      setSignInState({ kind: "idle" })
      setStep("bot")
    }, SIGNED_IN_HANDOFF_MS)
  }, [])

  React.useEffect(() => {
    if (step !== "signin" || signInState.kind !== "waiting") return
    const onFocus = () => {
      if (!focusCheckActiveRef.current) return
      const attempt = attemptRef.current
      void fetchStatuses().then((fresh) => {
        if (!mountedRef.current || attemptRef.current !== attempt) return
        if (fresh) setStatuses(fresh)
        if (fresh?.[selected]?.signedIn) {
          completeSignIn()
        } else {
          stopPolling()
          setSignInState({ kind: "not-signed-in" })
        }
      })
    }
    window.addEventListener("focus", onFocus)
    return () => window.removeEventListener("focus", onFocus)
  }, [step, signInState.kind, selected, fetchStatuses, completeSignIn, stopPolling])

  React.useEffect(() => {
    if (step === "bot") {
      botNameInputRef.current?.focus()
    }
  }, [step])

  const advanceAfterInstalled = async (harness: HarnessId) => {
    setCheckingStatus(true)
    try {
      const fresh = await fetchStatuses()
      if (!mountedRef.current) return
      if (fresh) setStatuses(fresh)
      if (fresh?.[harness]?.signedIn) {
        setStep("bot")
      } else {
        setSignInState({ kind: "idle" })
        setStep("signin")
      }
    } finally {
      if (mountedRef.current) setCheckingStatus(false)
    }
  }

  const chooseHarness = async (harness: HarnessId) => {
    if (saving || checkingStatus) return
    setSelected(harness)
    setInstallError(null)
    const current =
      statuses[harness] !== undefined
        ? statuses
        : ((await statusPromiseRef.current) ?? statuses)
    if (!mountedRef.current) return
    if (current[harness]?.installed) {
      await advanceAfterInstalled(harness)
    } else {
      setStep("install")
    }
  }

  const runInstall = async () => {
    if (installing || saving || checkingStatus) return
    setInstalling(true)
    setInstallError(null)
    try {
      const response = await fetch("/api/harnesses/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ harness: selected }),
      })
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean
        version?: string | null
      } | null
      if (!response.ok || !result?.ok) {
        setInstallError(installFailureMessage(selected))
        return
      }
      setStatuses((prev) => ({
        ...prev,
        [selected]: {
          id: selected,
          installed: true,
          version: result.version ?? null,
          signedIn: prev[selected]?.signedIn ?? false,
          plan: prev[selected]?.plan ?? null,
        },
      }))
      await advanceAfterInstalled(selected)
    } catch {
      setInstallError(installFailureMessage(selected))
    } finally {
      if (mountedRef.current) setInstalling(false)
    }
  }

  const startSignIn = async (method?: ClaudeLoginMethod) => {
    if (saving) return
    stopPolling()
    const attempt = attemptRef.current
    setSignInState({ kind: "waiting" })
    try {
      const response = await fetch("/api/harnesses/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          method ? { harness: selected, method } : { harness: selected }
        ),
      })
      if (!mountedRef.current || attemptRef.current !== attempt) return
      if (!response.ok) {
        setSignInState({ kind: "not-signed-in" })
        return
      }
      focusCheckActiveRef.current = true
      pollRef.current = startSignInPoll({
        intervalMs: POLL_INTERVAL_MS,
        timeoutMs: POLL_TIMEOUT_MS,
        fetchStatuses,
        isSignedIn: (fresh) => Boolean(fresh[selected]?.signedIn),
        onStatuses: (fresh) => {
          if (mountedRef.current) setStatuses(fresh)
        },
        onSignedIn: () => {
          if (!mountedRef.current || attemptRef.current !== attempt) return
          completeSignIn()
        },
        onTimeout: () => {
          pollRef.current = null
          focusCheckActiveRef.current = false
          if (!mountedRef.current || attemptRef.current !== attempt) return
          setSignInState({ kind: "not-signed-in" })
        },
      })
    } catch {
      if (!mountedRef.current || attemptRef.current !== attempt) return
      setSignInState({ kind: "not-signed-in" })
    }
  }

  const resetSignIn = () => {
    stopPolling()
    setSignInState({ kind: "idle" })
  }

  const goBackToChoose = () => {
    stopPolling()
    setInstallError(null)
    setSignInState({ kind: "idle" })
    setStep("choose")
  }

  const startBot = async () => {
    const trimmed = botName.trim()
    if (!trimmed || saving) return
    setSaving(true)
    try {
      const { agent } = await createAgent(
        buildBotInput({
          name: trimmed,
          model: selected,
          voice: BOT_VOICES[0],
          avatarUrl: null,
          permissionMode: DEFAULT_BOT_PERMISSION_MODE,
        })
      )
      await completeFirstRunSetup("done")
      router.push(`/a/${agent.id}?welcome=1`)
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't create your assistant",
        description: error instanceof Error ? error.message : undefined,
      })
      setSaving(false)
    }
  }

  const finish = async (result: FirstRunSetupResult) => {
    if (saving) return
    stopPolling()
    setSaving(true)
    try {
      await completeFirstRunSetup(result)
      router.refresh()
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't save setup",
        description: error instanceof Error ? error.message : undefined,
      })
      setSaving(false)
    }
  }

  const selectedInfo = HARNESS_INSTALL_INFO[selected]
  const selectedChoice =
    SETUP_CHOICES.find((choice) => choice.id === selected) ?? SETUP_CHOICES[0]

  return (
    <div
      data-slot="first-run-setup"
      data-step={step}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0E0E10] p-6 font-['Helvetica_Neue',Helvetica,Arial,sans-serif] text-[#F2F2F3]"
    >
      <div
        aria-hidden
        className="gh-drag pointer-events-none absolute inset-x-0 top-0 h-8"
      />
      <Card className="w-full max-w-[540px] gap-6 rounded-[22px] border border-[#2B2B2E] bg-[#1A1A1D] p-8 text-[13px] text-inherit shadow-2xl ring-0">
        {step === "choose" && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5 text-center">
              <h1 className="text-[22px] font-medium tracking-[-0.01em] text-white">
                Which assistant do you want?
              </h1>
              <p className="text-[14px] text-[#9A9AA0]">
                Pick the coding assistant Ghost will use. You can add the other one later
                in Settings.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {SETUP_CHOICES.map((choice) => {
                const installed = statuses[choice.id]?.installed === true
                return (
                  <Card
                    key={choice.id}
                    render={
                      <button
                        type="button"
                        disabled={saving || checkingStatus}
                        onClick={() => void chooseHarness(choice.id)}
                      />
                    }
                    data-testid={choice.testId}
                    className="group items-start gap-3 rounded-[16px] border border-[#2B2B2E] bg-[#141416] p-5 text-left text-[13px] text-inherit ring-0 transition-colors hover:border-[#3F3F46] hover:bg-[#1E1E22] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:opacity-60"
                  >
                    <div className="flex w-full items-start justify-between gap-2">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[17px] font-medium text-white">
                          {choice.title}
                        </span>
                        <span className="text-[12px] text-[#9A9AA0]">
                          {choice.subtitle}
                        </span>
                      </div>
                      {installed ? (
                        <Badge
                          variant="secondary"
                          className="h-auto rounded-full border-0 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white"
                        >
                          <CheckIcon className="size-3" />
                          Installed
                        </Badge>
                      ) : (
                        <ChevronRightIcon className="mt-1 size-4 shrink-0 text-[#6F6F76] transition-transform group-hover:translate-x-0.5 group-hover:text-[#F2F2F3]" />
                      )}
                    </div>
                    <p className="text-[13px] leading-relaxed text-[#9A9AA0]">
                      {choice.description}
                    </p>
                  </Card>
                )
              })}
            </div>
          </div>
        )}

        {step === "install" && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <h1 className="text-[22px] font-medium tracking-[-0.01em] text-white">
                Install {selectedInfo.name}
              </h1>
              <p className="text-[14px] text-[#9A9AA0]">
                Ghost will download and install {selectedInfo.name} for you right here.
              </p>
            </div>

            {installing && (
              <div
                role="status"
                className="flex items-center gap-3 rounded-[12px] bg-[#141416] px-4 py-3 text-[13px] text-[#D4D4D8]"
              >
                <Spinner className="size-4 shrink-0 text-white" />
                <span>Installing {selectedInfo.name}… this can take a few minutes.</span>
              </div>
            )}

            {installError && !installing && (
              <p
                role="alert"
                className="rounded-[12px] border border-[#3F2A2A] bg-[#241616] px-4 py-3 text-[13px] text-[#FCA5A5]"
              >
                {installError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void runInstall()}
                disabled={installing || saving || checkingStatus}
                className={PRIMARY_BLUE_BTN}
              >
                {installing && <Spinner className="size-4" />}
                {installError ? "Try again" : "Install"}
              </button>
              <button
                type="button"
                onClick={goBackToChoose}
                disabled={installing || saving || checkingStatus}
                className={SECONDARY_BTN}
              >
                <ArrowLeftIcon className="size-4" />
                Back
              </button>
            </div>
          </div>
        )}

        {step === "signin" && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <h1 className="text-[22px] font-medium tracking-[-0.01em] text-white">
                Sign in to {selectedInfo.name}
              </h1>
              <p className="text-[14px] text-[#9A9AA0]">
                Connect your account so Ghost can talk to {selectedChoice.title}.
              </p>
            </div>

            {signInState.kind === "waiting" && (
              <>
                <div
                  role="status"
                  className="flex items-center gap-3 rounded-[12px] bg-[#141416] px-4 py-3 text-[13px] text-[#D4D4D8]"
                >
                  <Spinner className="size-4 shrink-0 text-white" />
                  <span>Finish signing in in your browser…</span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={resetSignIn}
                    disabled={saving}
                    className={SECONDARY_BTN}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={goBackToChoose}
                    disabled={saving}
                    className={SECONDARY_BTN}
                  >
                    <ArrowLeftIcon className="size-4" />
                    Back
                  </button>
                </div>
              </>
            )}

            {signInState.kind === "signed-in" && (
              <div
                role="status"
                className="flex items-center gap-2.5 rounded-[12px] bg-[#141416] px-4 py-3 text-[14px] font-medium text-white"
              >
                <CheckIcon className="size-4 shrink-0 text-white" />
                <span>Signed in</span>
              </div>
            )}

            {signInState.kind === "not-signed-in" && (
              <>
                <p
                  role="alert"
                  className="rounded-[12px] border border-[#3F2A2A] bg-[#241616] px-4 py-3 text-[13px] text-[#FCA5A5]"
                >
                  Not signed in yet
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={resetSignIn}
                    disabled={saving}
                    className={PRIMARY_BLUE_BTN}
                  >
                    Try again
                  </button>
                  <button
                    type="button"
                    onClick={goBackToChoose}
                    disabled={saving}
                    className={SECONDARY_BTN}
                  >
                    <ArrowLeftIcon className="size-4" />
                    Back
                  </button>
                </div>
              </>
            )}

            {signInState.kind === "idle" && (
              <>
                <div className="flex flex-col gap-2.5">
                  {selected === "claude" ? (
                    CLAUDE_LOGIN_OPTIONS.map((option, index) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => void startSignIn(option.id)}
                        disabled={saving}
                        className={
                          index === 0
                            ? `${PRIMARY_BLUE_BTN} w-full`
                            : `${SECONDARY_BTN} w-full`
                        }
                      >
                        {option.label}
                      </button>
                    ))
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startSignIn()}
                      disabled={saving}
                      className={`${PRIMARY_BLUE_BTN} w-full`}
                    >
                      Sign in with Google
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={goBackToChoose}
                    disabled={saving}
                    className={SECONDARY_BTN}
                  >
                    <ArrowLeftIcon className="size-4" />
                    Back
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {step === "bot" && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void startBot()
            }}
            className="flex flex-col gap-5"
          >
            <div className="flex flex-col gap-1.5">
              <h1 className="text-[22px] font-medium tracking-[-0.01em] text-white">
                Name your assistant
              </h1>
              <p className="text-[14px] text-[#9A9AA0]">
                Give your first assistant a name. You can change it or add more later.
              </p>
            </div>

            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="setup-bot-name"
                  className="text-[12.5px] font-medium text-[#9A9AA0]"
                >
                  Name
                </label>
                <input
                  id="setup-bot-name"
                  ref={botNameInputRef}
                  data-testid="setup-bot-name"
                  type="text"
                  value={botName}
                  onChange={(event) => setBotName(event.target.value)}
                  maxLength={40}
                  disabled={saving}
                  placeholder="Assistant name"
                  className="h-10 w-full rounded-[10px] border border-[#2B2B2E] bg-[#141416] px-3.5 text-[14px] text-white placeholder:text-[#6F6F76] focus:border-[#2563EB] focus:outline-none disabled:opacity-60"
                />
              </div>

              <Card className="flex-row items-center justify-between gap-0 rounded-[12px] border border-[#2B2B2E] bg-[#141416] px-4 py-3 text-[13px] text-inherit ring-0">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[12px] text-[#9A9AA0]">Model</span>
                  <span className="text-[14px] font-medium text-white">
                    {selectedChoice.title}
                  </span>
                </div>
                <Badge
                  variant="secondary"
                  className="h-auto rounded-full border-0 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white"
                >
                  <CheckIcon className="size-3" />
                  Selected
                </Badge>
              </Card>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                disabled={!botName.trim() || saving}
                className={PRIMARY_BLUE_BTN}
              >
                {saving && <Spinner className="size-4" />}
                Start
              </button>
              <button
                type="button"
                onClick={goBackToChoose}
                disabled={saving}
                className={SECONDARY_BTN}
              >
                <ArrowLeftIcon className="size-4" />
                Back
              </button>
            </div>
          </form>
        )}

        <div className="flex items-center justify-center border-t border-[#2B2B2E] pt-4">
          <button
            type="button"
            onClick={() => void finish("skipped")}
            disabled={saving}
            className="text-[13px] text-[#9A9AA0] transition-colors hover:text-white disabled:opacity-50"
          >
            Skip for now
          </button>
        </div>
      </Card>
    </div>
  )
}

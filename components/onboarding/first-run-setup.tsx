"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon } from "lucide-react"

import { completeFirstRunSetup, type FirstRunSetupResult } from "@/actions/onboarding"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import type { HarnessId } from "@/db/schema"
import {
  HARNESS_INSTALL_INFO,
  type HarnessSimulationMode,
  type HarnessStatusEntry,
} from "@/lib/harnesses/models"

export type SetupStep = "choose" | "install" | "next"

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
  const [saving, setSaving] = React.useState(false)
  const statusPromiseRef = React.useRef<Promise<
    Partial<Record<HarnessId, HarnessStatusEntry>>
  > | null>(null)

  React.useEffect(() => {
    let active = true
    const load = async (): Promise<Partial<Record<HarnessId, HarnessStatusEntry>>> => {
      try {
        const response = await fetch(statusUrl(simulateHarnesses), {
          cache: "no-store",
        })
        if (!response.ok) return {}
        const data = (await response.json().catch(() => null)) as {
          harnesses?: HarnessStatusEntry[]
        } | null
        const next: Partial<Record<HarnessId, HarnessStatusEntry>> = {}
        for (const entry of data?.harnesses ?? []) {
          next[entry.id] = entry
        }
        if (active) setStatuses(next)
        return next
      } catch {
        return {}
      }
    }
    statusPromiseRef.current = load()
    return () => {
      active = false
    }
  }, [simulateHarnesses])

  const chooseHarness = async (harness: HarnessId) => {
    if (saving) return
    setSelected(harness)
    setInstallError(null)
    const current =
      statuses[harness] !== undefined
        ? statuses
        : ((await statusPromiseRef.current) ?? statuses)
    if (current[harness]?.installed) {
      setStep("next")
    } else {
      setStep("install")
    }
  }

  const runInstall = async () => {
    if (installing || saving) return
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
      setStep("next")
    } catch {
      setInstallError(installFailureMessage(selected))
    } finally {
      setInstalling(false)
    }
  }

  const finish = async (result: FirstRunSetupResult) => {
    if (saving) return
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
      <div className="flex w-full max-w-[540px] flex-col gap-6 rounded-[22px] border border-[#2B2B2E] bg-[#1A1A1D] p-8 shadow-2xl">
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
                  <button
                    key={choice.id}
                    type="button"
                    data-testid={choice.testId}
                    disabled={saving}
                    onClick={() => void chooseHarness(choice.id)}
                    className="group flex flex-col items-start gap-3 rounded-[16px] border border-[#2B2B2E] bg-[#141416] p-5 text-left transition-colors hover:border-[#3F3F46] hover:bg-[#1E1E22] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:opacity-60"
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
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white">
                          <CheckIcon className="size-3" />
                          Installed
                        </span>
                      ) : (
                        <ChevronRightIcon className="mt-1 size-4 shrink-0 text-[#6F6F76] transition-transform group-hover:translate-x-0.5 group-hover:text-[#F2F2F3]" />
                      )}
                    </div>
                    <p className="text-[13px] leading-relaxed text-[#9A9AA0]">
                      {choice.description}
                    </p>
                  </button>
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
                disabled={installing || saving}
                className={PRIMARY_BLUE_BTN}
              >
                {installing && <Spinner className="size-4" />}
                {installError ? "Try again" : "Install"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setInstallError(null)
                  setStep("choose")
                }}
                disabled={installing || saving}
                className={SECONDARY_BTN}
              >
                <ArrowLeftIcon className="size-4" />
                Back
              </button>
            </div>
          </div>
        )}

        {step === "next" && (
          // Step 3 (sign-in, first bot): next issue in this wave
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <div className="inline-flex size-10 items-center justify-center rounded-full bg-white/10 text-white">
                <CheckIcon className="size-5" />
              </div>
              <h1 className="mt-2 text-[22px] font-medium tracking-[-0.01em] text-white">
                {selectedInfo.name} is ready
              </h1>
              <p className="text-[14px] text-[#9A9AA0]">
                You&apos;re all set to start using Ghost with {selectedInfo.name}.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => void finish("done")}
                disabled={saving}
                className={PRIMARY_BLUE_BTN}
              >
                {saving && <Spinner className="size-4" />}
                Continue
              </button>
            </div>
          </div>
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
      </div>
    </div>
  )
}

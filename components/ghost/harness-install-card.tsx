"use client"

import * as React from "react"
import { CheckIcon, CopyIcon, ExternalLinkIcon, XIcon } from "lucide-react"

import type { HarnessId } from "@/db/schema"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { HARNESS_INSTALL_INFO } from "@/lib/harnesses/models"

// Ghost's in-chat offer to install a missing CLI harness (Claude Code `claude`
// or Antigravity `agy`), in the "A · Quiet" monochrome style.

type InstallState =
  | { kind: "idle" }
  | { kind: "installing" }
  | { kind: "installed"; version: string | null }
  | { kind: "failed"; message: string }

const SECONDARY_BUTTON =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-secondary px-3 text-[12px] text-secondary-foreground transition-colors hover:bg-secondary/80"

// One readable line: no stack traces, no installer noise
export function readableInstallError(value: unknown): string {
  const raw = typeof value === "string" ? value : ""
  const line = raw
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part && !part.startsWith("at "))
  return (line ?? "").slice(0, 240) || "The installer didn't finish."
}

export function HarnessInstallCard({
  harness,
  modelLabel,
  onInstalled,
  onDismiss,
}: {
  harness: HarnessId
  modelLabel?: string
  onInstalled: (harness: HarnessId) => void
  onDismiss: () => void
}) {
  const info = HARNESS_INSTALL_INFO[harness]
  const [state, setState] = React.useState<InstallState>({ kind: "idle" })

  const install = async () => {
    setState({ kind: "installing" })
    try {
      const response = await fetch("/api/harnesses/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ harness }),
      })
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean
        version?: string | null
        error?: string | null
      } | null
      if (!response.ok || !result?.ok) {
        setState({ kind: "failed", message: readableInstallError(result?.error) })
        return
      }
      setState({ kind: "installed", version: result.version ?? null })
      onInstalled(harness)
    } catch (error) {
      setState({
        kind: "failed",
        message: readableInstallError(error instanceof Error ? error.message : null),
      })
    }
  }

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(info.commandMacLinux)
      toast.add({ type: "success", title: "Install command copied" })
    } catch {
      toast.add({ type: "error", title: "Couldn't copy to the clipboard" })
    }
  }

  const installing = state.kind === "installing"

  return (
    <div
      role="region"
      aria-label={`Install ${info.name}`}
      className="flex w-full flex-col gap-2.5 rounded-2xl border border-border bg-card px-4 py-3.5 text-card-foreground"
    >
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[14px] font-medium">
            {state.kind === "installed"
              ? `${info.name} installed${state.version ? ` (${state.version})` : ""}`
              : `Install ${info.name}${modelLabel ? ` to use ${modelLabel}` : ""}`}
          </span>
          <span className="text-[13px] text-muted-foreground">
            {state.kind === "installed" ? (
              info.signInHint
            ) : (
              <>
                The <code className="font-mono">{info.binary}</code> CLI isn&apos;t
                installed on this Mac yet. Install it right here with one click.
              </>
            )}
          </span>
        </div>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>

      {state.kind === "failed" && (
        <div className="flex flex-col gap-1.5 text-[12.5px]">
          <span className="text-foreground">Install failed: {state.message}</span>
          <span className="text-muted-foreground">Or run this in Terminal:</span>
          <code className="rounded-lg bg-muted px-3 py-2 font-mono text-[12px] break-all text-foreground">
            {info.commandMacLinux}
          </code>
        </div>
      )}

      {state.kind === "installed" ? (
        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
          <CheckIcon className="size-3.5 text-foreground" />
          Ready. Send your message again.
        </span>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void install()}
            disabled={installing}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-[12.5px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-70"
          >
            {installing && <Spinner className="size-3.5" />}
            {installing
              ? "Installing…"
              : state.kind === "failed"
                ? "Retry"
                : `Install ${info.name}`}
          </button>
          <button
            type="button"
            onClick={() => void copyCommand()}
            className={SECONDARY_BUTTON}
          >
            <CopyIcon className="size-3.5" />
            Copy command
          </button>
          <a
            href={info.docsUrl}
            target="_blank"
            rel="noreferrer"
            className={SECONDARY_BUTTON}
          >
            <ExternalLinkIcon className="size-3.5" />
            Setup guide
          </a>
        </div>
      )}
    </div>
  )
}

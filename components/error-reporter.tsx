"use client"

import * as React from "react"
import { CheckIcon, CopyIcon } from "lucide-react"

import { writeClipboard } from "@/components/ghost/markdown-cards"
import { Button } from "@/components/ui/button"
import { logWindowError } from "@/lib/error-report"
import { cn } from "@/lib/utils"

const COPIED_MS = 1500

// Sends uncaught window errors and unhandled rejections to the desktop log.
// In a plain browser logWindowError does nothing.
export function ErrorReporter() {
  React.useEffect(() => {
    const onError = (event: ErrorEvent) =>
      logWindowError(event.error ?? event.message, "error")
    const onRejection = (event: PromiseRejectionEvent) =>
      logWindowError(event.reason, "unhandledrejection")
    window.addEventListener("error", onError)
    window.addEventListener("unhandledrejection", onRejection)
    return () => {
      window.removeEventListener("error", onError)
      window.removeEventListener("unhandledrejection", onRejection)
    }
  }, [])
  return null
}

// The Copy button every error the owner sees carries
export function CopyErrorButton({
  getText,
  className,
}: {
  getText: () => string
  className?: string
}) {
  const [copied, setCopied] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const copy = async () => {
    if (!(await writeClipboard(getText()))) return
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_MS)
  }
  return (
    <Button
      variant="outline"
      size="xs"
      className={cn("shrink-0", className)}
      onClick={() => void copy()}
      aria-label="Copy error"
    >
      {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </Button>
  )
}

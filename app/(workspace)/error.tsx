"use client"

import { useEffect } from "react"
import { RotateCcwIcon, TriangleAlertIcon } from "lucide-react"

import { CopyErrorButton } from "@/components/error-reporter"
import { Button } from "@/components/ui/button"

export default function WorkspaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  const message = error.message || "Unknown error"

  return (
    <div className="grid flex-1 place-items-center p-6">
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <TriangleAlertIcon className="size-6 text-betelgeuse" />
        <div className="flex flex-col gap-1.5">
          <span className="label-mono">{"// runtime error"}</span>
          <h1 className="text-lg font-semibold">Something broke on this screen.</h1>
          <p className="font-mono text-[12px] break-words text-muted-foreground">
            <span data-testid="error-message">{message}</span>
            {error.digest && (
              <span className="block text-faint">digest {error.digest}</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span data-testid="error-copy" className="inline-flex">
            <CopyErrorButton
              getText={() =>
                error.digest ? `${message}\ndigest ${error.digest}` : message
              }
            />
          </span>
          <Button size="sm" variant="outline" onClick={reset}>
            <RotateCcwIcon data-icon="inline-start" />
            Try again
          </Button>
        </div>
      </div>
    </div>
  )
}

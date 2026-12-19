"use client"

import "./globals.css"
import * as React from "react"

import { writeClipboard } from "@/components/ghost/markdown-cards"
import { Button } from "@/components/ui/button"
import { formatErrorReport, logWindowError } from "@/lib/error-report"

// The root layout itself crashed, so this replaces it (own <html> and <body>)
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  React.useEffect(() => logWindowError(error, "global"), [error])

  return (
    <html lang="en" className="dark">
      <body className="bg-background text-foreground">
        <main className="flex min-h-svh items-center justify-center p-6 text-foreground">
          <div className="flex w-full max-w-2xl flex-col gap-4">
            <h1 className="text-lg font-medium">Ghost hit an error</h1>
            <pre className="max-h-[60vh] overflow-auto rounded-lg border border-destructive/30 bg-destructive/5 p-3 font-mono text-xs break-words whitespace-pre-wrap text-muted-foreground">
              {formatErrorReport(error)}
            </pre>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => void writeClipboard(formatErrorReport(error))}
              >
                Copy
              </Button>
              <Button onClick={() => window.location.reload()}>Reload</Button>
            </div>
          </div>
        </main>
      </body>
    </html>
  )
}

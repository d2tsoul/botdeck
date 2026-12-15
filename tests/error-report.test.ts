import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { formatErrorReport, logWindowError } from "../lib/error-report"

describe("formatErrorReport", () => {
  it("includes the name, message and stack once", () => {
    const error = new TypeError("boom")
    const report = formatErrorReport(error)
    expect(report.startsWith("TypeError: boom\n")).toBe(true)
    expect(report).toContain(error.stack!.split("\n")[1])
    expect(report.match(/TypeError: boom/g)).toHaveLength(1)
  })

  it("includes Next's digest when present", () => {
    const error = Object.assign(new Error("server failed"), { digest: "123456" })
    expect(formatErrorReport(error)).toContain("Digest: 123456")
  })

  it("falls back to String() for non-errors", () => {
    expect(formatErrorReport("plain")).toBe("plain")
    expect(formatErrorReport(42)).toBe("42")
    expect(formatErrorReport(null)).toBe("null")
  })

  it("keeps a custom stack that does not repeat the message", () => {
    const error = new Error("x")
    error.stack = "at a\nat b"
    expect(formatErrorReport(error)).toBe("Error: x\nat a\nat b")
  })
})

describe("logWindowError", () => {
  it("does nothing without a window (server, tests)", () => {
    expect(() => logWindowError(new Error("x"))).not.toThrow()
  })
})

describe("crash screens", () => {
  for (const file of ["app/error.tsx", "app/global-error.tsx"]) {
    it(`${file} logs the error and offers Copy and Reload`, () => {
      const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8")
      expect(source).toContain("writeClipboard(formatErrorReport(")
      expect(source).toContain("logWindowError(error")
      expect(source).toMatch(/>\s*Copy\s*<\/Button>/)
      expect(source).toMatch(/>Reload<\/Button>/)
    })
  }

  it("mounts the error reporter in the root layout", () => {
    const layout = fs.readFileSync(path.join(__dirname, "../app/layout.tsx"), "utf8")
    expect(layout).toContain("<ErrorReporter />")
  })

  it("puts a Copy button on error toasts, failed turns and tool errors", () => {
    const read = (file: string) =>
      fs.readFileSync(path.join(__dirname, "..", file), "utf8")
    expect(read("components/ui/toast.tsx")).toMatch(
      /toastItem\.type === "error" && \(\s*<CopyErrorButton/
    )
    expect(read("components/thread/thread-view.tsx")).toContain(
      "getText={() => `The turn failed\\n${errorText(error)}`}"
    )
    expect(read("components/thread/tool-call.tsx")).toContain("<CopyErrorButton")
  })
})

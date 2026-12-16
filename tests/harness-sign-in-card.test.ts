import fs from "node:fs"
import path from "node:path"

import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { HarnessSignInCard } from "@/components/ghost/harness-sign-in-card"
import {
  isHarnessRefusalError,
  signInHarnessOfError,
} from "@/components/thread/thread-view"
import { CLAUDE_LOGIN_OPTIONS } from "@/lib/harnesses/models"

const root = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8")

describe("signInHarnessOfError", () => {
  it("extracts valid harness ids from turn 428 JSON errors", () => {
    expect(
      signInHarnessOfError(
        new Error(
          JSON.stringify({
            error: "Sign in to Claude Code to continue.",
            signInHarness: "claude",
          })
        )
      )
    ).toBe("claude")
    expect(
      signInHarnessOfError(
        new Error(
          JSON.stringify({
            error: "Sign in to Antigravity to continue.",
            signInHarness: "agy",
          })
        )
      )
    ).toBe("agy")
  })

  it("returns null for undefined, non-JSON, missing, or unknown harness values", () => {
    expect(signInHarnessOfError(undefined)).toBeNull()
    expect(signInHarnessOfError(new Error("Plain error message"))).toBeNull()
    expect(signInHarnessOfError(new Error("{}"))).toBeNull()
    expect(
      signInHarnessOfError(new Error(JSON.stringify({ missingHarness: "claude" })))
    ).toBeNull()
    expect(
      signInHarnessOfError(new Error(JSON.stringify({ signInHarness: "codex" })))
    ).toBeNull()
    expect(
      signInHarnessOfError(new Error(JSON.stringify({ signInHarness: 123 })))
    ).toBeNull()
  })

  it("identifies only 428 harness refusal errors for skipping onFinish refresh", () => {
    expect(
      isHarnessRefusalError(new Error(JSON.stringify({ signInHarness: "claude" })))
    ).toBe(true)
    expect(
      isHarnessRefusalError(new Error(JSON.stringify({ missingHarness: "agy" })))
    ).toBe(true)
    expect(isHarnessRefusalError(new Error("Internal Server Error"))).toBe(false)
    expect(
      isHarnessRefusalError(new Error(JSON.stringify({ error: "Model failed" })))
    ).toBe(false)
    expect(isHarnessRefusalError(undefined)).toBe(false)
  })
})

describe("HarnessSignInCard", () => {
  it("renders the Claude Code title, region, styling, and three login options", () => {
    const html = renderToStaticMarkup(
      React.createElement(HarnessSignInCard, {
        harness: "claude",
        botName: "Scout",
        onSignedIn: () => {},
        onDismiss: () => {},
      })
    )
    expect(html).toContain('role="region"')
    expect(html).toContain('aria-label="Sign in to Claude Code"')
    expect(html).toContain("Sign in to Claude Code to talk to Scout")
    for (const option of CLAUDE_LOGIN_OPTIONS) {
      expect(html).toContain(`${option.label}</button>`)
    }
    expect(html).toContain("Claude account (Pro, Max, Team)")
    expect(html).toContain("Anthropic Console (pay per use)")
    expect(html).toContain("Single sign-on (SSO)")
    expect(html).not.toContain("Sign in with Google")
    expect(html).toContain("rounded-[20px]")
    expect(html).toContain("border-[#2B2B2E]")
    expect(html).toContain("bg-[#1A1A1D]")
    expect(html).toContain("text-[length:var(--message-text)]")
    expect(html).not.toMatch(/token|email/i)
  })

  it("renders the Antigravity title, region, styling, and Google sign-in button", () => {
    const html = renderToStaticMarkup(
      React.createElement(HarnessSignInCard, {
        harness: "agy",
        botName: "Scout",
        onSignedIn: () => {},
        onDismiss: () => {},
      })
    )
    expect(html).toContain('role="region"')
    expect(html).toContain('aria-label="Sign in to Antigravity"')
    expect(html).toContain("Sign in to Antigravity to talk to Scout")
    expect(html).toContain("Sign in with Google</button>")
    expect(html).not.toContain("Anthropic Console (pay per use)")
    expect(html).toContain("rounded-[20px]")
    expect(html).toContain("border-[#2B2B2E]")
    expect(html).toContain("bg-[#1A1A1D]")
    expect(html).toContain("text-[length:var(--message-text)]")
    expect(html).not.toMatch(/token|email/i)
  })

  it("wires polling, resend via regenerate, and post-install sign-in check", () => {
    const cardSource = read("components/ghost/harness-sign-in-card.tsx")
    expect(cardSource).toContain("startSignInPoll")
    expect(cardSource).toContain("attemptRef")
    expect(cardSource).toContain('fetch("/api/harnesses/login"')
    expect(cardSource).toContain('fetch("/api/harnesses/status"')
    expect(cardSource).toContain("Finish signing in in your browser")
    expect(cardSource).toContain("Couldn't open sign-in. Try again.")
    expect(cardSource).toContain("Sign-in didn't finish in time.")
    expect(cardSource).toContain("Signed in")
    expect(cardSource).toContain("SIGNED_IN_HANDOFF_MS")
    expect(cardSource).toContain("handoffTimerRef")

    const threadSource = read("components/thread/thread-view.tsx")
    expect(threadSource).toContain("<HarnessSignInCard")
    expect(threadSource).toContain("regenerate({ body: turnBody })")
    expect(threadSource).toContain("isHarnessRefusalError")
    expect(threadSource).toContain('fetch("/api/harnesses/status"')
    expect(threadSource).toContain("resyncThreadMessages")
    expect(threadSource).toContain("resendWaitingMessage")
  })
})

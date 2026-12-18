import { spawn } from "node:child_process"

import { z } from "zod"

import { clearHarnessAuthCache, HARNESS_LABELS, installEnv } from "@/lib/harnesses/detect"
import { CLAUDE_LOGIN_METHODS, type ClaudeLoginMethod } from "@/lib/harnesses/models"
import { findHarnessBinary } from "@/lib/harnesses/runner"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const CLAUDE_LOGIN_ARGV: Record<ClaudeLoginMethod, readonly string[]> = {
  claudeai: ["auth", "login", "--claudeai"],
  console: ["auth", "login", "--console"],
  sso: ["auth", "login", "--sso"],
}

const AGY_LOGIN_ARGV: readonly string[] = ["login"]

const bodySchema = z.discriminatedUnion("harness", [
  z.object({
    harness: z.literal("claude"),
    method: z.enum(CLAUDE_LOGIN_METHODS),
  }),
  z.object({
    harness: z.literal("agy"),
    method: z.unknown().optional(),
  }),
])

// Starts the interactive browser sign-in flow for an installed CLI harness.
// Only fixed allowlisted argv arrays are spawned; no request string reaches argv.
export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: "Invalid harness or sign-in method." }, { status: 400 })
  }

  const { harness } = parsed.data
  const binary = findHarnessBinary(harness)
  if (!binary) {
    return Response.json(
      { error: `${HARNESS_LABELS[harness]} is not installed.` },
      { status: 409 }
    )
  }

  const argv =
    parsed.data.harness === "claude"
      ? [...CLAUDE_LOGIN_ARGV[parsed.data.method]]
      : [...AGY_LOGIN_ARGV]

  try {
    const child = spawn(binary, argv, {
      detached: true,
      stdio: "ignore",
      env: installEnv(),
      windowsHide: true,
    })

    await new Promise<void>((resolve, reject) => {
      const onSpawn = () => {
        child.off?.("error", onError)
        // Keep a no-op listener after spawn so any late error cannot crash the process.
        child.on?.("error", () => {})
        resolve()
      }
      const onError = (err: Error) => {
        child.off?.("spawn", onSpawn)
        reject(err)
      }
      child.once("spawn", onSpawn)
      child.once("error", onError)
    })

    child.unref()
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Couldn't start sign-in.",
      },
      { status: 500 }
    )
  }

  clearHarnessAuthCache(harness)
  return Response.json({ ok: true, harness })
}

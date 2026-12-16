import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
  revalidatePath: vi.fn(),
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  DB_PATH: ":memory:",
  DATA_DIR: "/tmp",
}))
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => current.revalidatePath(...args),
}))

const { getSetting, isSettingKey, isWritableSetting } = await import("@/lib/config")
const { saveSettings } = await import("@/actions/settings")
const { completeFirstRunSetup } = await import("@/actions/onboarding")
const { parseHarnessSimulation } = await import("@/lib/harnesses/models")
const { DEFAULT_BOT_NAME, installFailureMessage, SETUP_CHOICES } =
  await import("@/components/onboarding/first-run-setup")

const ROOT = path.resolve(import.meta.dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8")

describe("onboarding.setup setting", () => {
  beforeEach(() => {
    current.conn = openTestDb()
    current.revalidatePath.mockClear()
  })

  afterEach(() => {
    current.conn?.sqlite.close()
    current.conn = null
  })

  it("is an internal setting key and cannot be written through saveSettings", async () => {
    expect(isSettingKey("onboarding.setup")).toBe(true)
    expect(isWritableSetting("onboarding.setup")).toBe(false)
    await expect(saveSettings({ "onboarding.setup": "done" })).rejects.toThrow(
      /Unknown setting: onboarding\.setup/
    )
    expect(getSetting("onboarding.setup")).toBeUndefined()
  })

  it("completeFirstRunSetup stores valid results and revalidates the root layout", async () => {
    await completeFirstRunSetup("done")
    expect(getSetting("onboarding.setup")).toBe("done")
    expect(current.revalidatePath).toHaveBeenCalledWith("/", "layout")

    current.revalidatePath.mockClear()
    await completeFirstRunSetup("skipped")
    expect(getSetting("onboarding.setup")).toBe("skipped")
    expect(current.revalidatePath).toHaveBeenCalledWith("/", "layout")
  })

  it("completeFirstRunSetup rejects values other than done and skipped", async () => {
    for (const invalid of ["", "yes", "true", "pending", null, undefined]) {
      await expect(
        completeFirstRunSetup(invalid as unknown as "done" | "skipped")
      ).rejects.toThrow(/done.*skipped/i)
    }
    expect(getSetting("onboarding.setup")).toBeUndefined()
    expect(current.revalidatePath).not.toHaveBeenCalled()
  })
})

describe("home page first-run setup branch", () => {
  it("chooses <FirstRunSetup /> only when there is no home href and onboarding.setup is unset", () => {
    const page = read("app/(workspace)/page.tsx")
    const resolveIdx = page.indexOf("resolveHomeHref(db, rawView)")
    const redirectIdx = page.indexOf("if (href) redirect(href)")
    const settingIdx = page.indexOf('if (!getSetting("onboarding.setup"))')
    const setupIdx = page.indexOf("<FirstRunSetup")
    const emptyIdx = page.indexOf("<EmptyWorkspace />")

    expect(resolveIdx).toBeGreaterThan(-1)
    expect(redirectIdx).toBeGreaterThan(resolveIdx)
    expect(settingIdx).toBeGreaterThan(redirectIdx)
    expect(setupIdx).toBeGreaterThan(settingIdx)
    expect(emptyIdx).toBeGreaterThan(setupIdx)
  })
})

describe("FirstRunSetup component", () => {
  const source = read("components/onboarding/first-run-setup.tsx")

  it("covers the window with data-slot and data-step attributes", () => {
    expect(source).toContain('data-slot="first-run-setup"')
    expect(source).toContain("data-step={step}")
    expect(source).toContain("fixed inset-0")
  })

  it("offers Claude (Claude Code) and Gemini (Antigravity) with status lookup", () => {
    expect(source).toContain("Which assistant do you want?")
    expect(source).toContain("/api/harnesses/status")
    expect(source).toContain("Installed")
    expect(SETUP_CHOICES.map((c) => c.testId)).toEqual([
      "setup-choice-claude",
      "setup-choice-agy",
    ])
    expect(SETUP_CHOICES[0]).toMatchObject({ title: "Claude", subtitle: "Claude Code" })
    expect(SETUP_CHOICES[1]).toMatchObject({ title: "Gemini", subtitle: "Antigravity" })
  })

  it("installs missing harnesses via /api/harnesses/install with the #2563EB button and plain-language errors", () => {
    expect(source).toContain("/api/harnesses/install")
    expect(source).toContain("bg-[#2563EB]")
    expect(source).toContain("this can take a few minutes.")
    expect(source).toContain("Try again")
    expect(source).toContain("Back")
    expect(installFailureMessage("claude")).toBe(
      "Couldn't install Claude Code. Check your internet connection and try again."
    )
    expect(installFailureMessage("agy")).toBe(
      "Couldn't install Antigravity. Check your internet connection and try again."
    )
  })

  it("removes the next placeholder and implements the signin and bot steps", () => {
    expect(source).toContain(
      'export type SetupStep = "choose" | "install" | "signin" | "bot"'
    )
    expect(source).not.toContain(
      "// Step 3 (sign-in, first bot): next issue in this wave"
    )
    expect(source).not.toContain("is ready")
    expect(source).not.toContain("Continue")
    expect(source).toContain('step === "signin"')
    expect(source).toContain('step === "bot"')
    expect(source).toContain("Skip for now")
    expect(source).toContain("completeFirstRunSetup(result)")
  })

  it("uses /api/harnesses/login, CLAUDE_LOGIN_OPTIONS, startSignInPoll, and Not signed in yet / Try again copy", () => {
    expect(source).toContain("/api/harnesses/login")
    expect(source).toContain("CLAUDE_LOGIN_OPTIONS")
    expect(source).toContain("Sign in with Google")
    expect(source).toContain("Finish signing in in your browser…")
    expect(source).toContain("startSignInPoll")
    expect(source).toContain("Signed in")
    expect(source).toContain("Not signed in yet")
    expect(source).toContain("Try again")
    expect(source).toContain("Cancel")
    expect(source).toContain('window.addEventListener("focus"')
  })

  it("creates the first bot, marks setup done, then pushes ?welcome=1 in order", () => {
    expect(source).toContain("Name your assistant")
    expect(DEFAULT_BOT_NAME.trim().length).toBeGreaterThan(0)
    const createIdx = source.indexOf("await createAgent(")
    const buildIdx = source.indexOf("buildBotInput(", createIdx)
    const doneIdx = source.indexOf('await completeFirstRunSetup("done")')
    const pushIdx = source.indexOf("router.push(`/a/${agent.id}?welcome=1`)")

    expect(createIdx).toBeGreaterThan(-1)
    expect(buildIdx).toBeGreaterThan(createIdx)
    expect(doneIdx).toBeGreaterThan(buildIdx)
    expect(pushIdx).toBeGreaterThan(doneIdx)
  })
})

describe("harness simulation ready mode", () => {
  it("parses ready alongside missing and signed-out", () => {
    expect(parseHarnessSimulation("ready")).toBe("ready")
    expect(parseHarnessSimulation("READY")).toBe("ready")
    expect(parseHarnessSimulation("missing")).toBe("missing")
    expect(parseHarnessSimulation("signed-out")).toBe("signed-out")
    expect(parseHarnessSimulation("invalid")).toBeNull()
  })

  it("returns installed and signedIn for simulateHarnesses=ready only when XIRYN_WALKTHROUGH=1", async () => {
    const { GET } = await import("@/app/api/harnesses/status/route")
    vi.stubEnv("XIRYN_WALKTHROUGH", "1")
    try {
      const response = await GET(
        new Request("http://127.0.0.1/api/harnesses/status?simulateHarnesses=ready")
      )
      expect(response.status).toBe(200)
      const body = (await response.json()) as {
        harnesses: Array<{ id: string; installed: boolean; signedIn: boolean }>
      }
      expect(body.harnesses.length).toBeGreaterThanOrEqual(2)
      for (const entry of body.harnesses) {
        expect(entry.installed).toBe(true)
        expect(entry.signedIn).toBe(true)
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe("welcome query param on bot thread page", () => {
  it("focuses the composer, uses the Say hi placeholder, and strips welcome via router.replace", () => {
    const threadView = read("components/thread/thread-view.tsx")
    const composer = read("components/thread/composer.tsx")

    expect(threadView).toContain('searchParams.get("welcome") === "1"')
    expect(threadView).toContain("Say hi to ${props.owner.name}")
    expect(threadView).toContain('next.delete("welcome")')
    expect(threadView).toContain("router.replace(")
    expect(threadView).toContain("autoFocus={welcome}")
    expect(composer).toContain("autoFocus={autoFocus}")
  })
})

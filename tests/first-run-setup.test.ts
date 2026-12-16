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
}))
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => current.revalidatePath(...args),
}))

const { getSetting, isSettingKey, isWritableSetting } = await import("@/lib/config")
const { saveSettings } = await import("@/actions/settings")
const { completeFirstRunSetup } = await import("@/actions/onboarding")
const { installFailureMessage, SETUP_CHOICES } =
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

  it("includes the step-3 placeholder comment, Continue, and Skip for now", () => {
    expect(source).toContain("// Step 3 (sign-in, first bot): next issue in this wave")
    expect(source).toContain("is ready")
    expect(source).toContain("Continue")
    expect(source).toContain("Skip for now")
    expect(source).toContain("completeFirstRunSetup(result)")
  })
})

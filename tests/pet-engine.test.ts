import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET, POST } from "@/app/api/pets/route"
import { Glyph } from "@/components/glyph"
import * as schema from "@/db/schema"
import {
  animationCycleMs,
  computeLookDirection,
  createInitialRoamState,
  PET_ANIMATIONS,
  selectSpriteFrame,
  stepPetRoam,
  type PetRoamState,
} from "@/lib/pet-engine"
import { ensurePetBot, getPetActivityState, listPets } from "@/lib/pets"
import { agentTemplates } from "@/lib/templates"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
}))

/* ───────────────────────────── sprites ───────────────────────────── */

describe("PET_ANIMATIONS", () => {
  it("matches the Codex Pet v2 row map and frame durations", () => {
    expect(PET_ANIMATIONS).toEqual({
      idle: { row: 0, durations: [250, 180, 110, 95, 110, 230] },
      running_right: { row: 1, durations: Array(8).fill(85) },
      running_left: { row: 2, durations: Array(8).fill(85) },
      waving: { row: 3, durations: [180, 135, 150, 190] },
      jumping: { row: 4, durations: [240, 130, 160, 130, 240] },
      failed: { row: 5, durations: [135, 110, 95, 105, 115, 130, 150, 210] },
      waiting: { row: 6, durations: [230, 210, 175, 210, 200, 235] },
      running: { row: 7, durations: [130, 115, 100, 130, 110, 165] },
      review: { row: 8, durations: [230, 175, 150, 140, 170, 245] },
    })
  })
})

describe("selectSpriteFrame", () => {
  it("returns the first frame at time zero with 192×208 source rects", () => {
    expect(selectSpriteFrame("idle", 0)).toEqual({
      row: 0,
      col: 0,
      sx: 0,
      sy: 0,
      sw: 192,
      sh: 208,
    })
  })

  it("advances frames on their per-frame durations", () => {
    expect(selectSpriteFrame("idle", 249).col).toBe(0)
    expect(selectSpriteFrame("idle", 250).col).toBe(1)
    expect(selectSpriteFrame("idle", 430).col).toBe(2)
    expect(selectSpriteFrame("idle", 974).col).toBe(5)
  })

  it("computes source offsets from row and column", () => {
    const frame = selectSpriteFrame("review", 230 + 175)
    expect(frame).toMatchObject({ row: 8, col: 2, sx: 2 * 192, sy: 8 * 208 })
  })

  it("loops once the cycle ends", () => {
    const cycle = animationCycleMs("waving")
    expect(cycle).toBe(655)
    expect(selectSpriteFrame("waving", cycle)).toEqual(selectSpriteFrame("waving", 0))
    expect(selectSpriteFrame("running_right", 85 * 8 + 90).col).toBe(1)
  })

  it("treats negative or non-finite time as the start", () => {
    expect(selectSpriteFrame("failed", -50).col).toBe(0)
    expect(selectSpriteFrame("failed", Number.NaN).col).toBe(0)
  })

  it("maps look directions onto rows 9 and 10 when idle", () => {
    expect(selectSpriteFrame("idle", 500, 0)).toMatchObject({
      row: 9,
      col: 0,
      sy: 9 * 208,
    })
    expect(selectSpriteFrame("idle", 500, 7)).toMatchObject({ row: 9, col: 7 })
    expect(selectSpriteFrame("idle", 500, 8)).toMatchObject({ row: 10, col: 0 })
    expect(selectSpriteFrame("idle", 500, 15)).toMatchObject({
      row: 10,
      col: 7,
      sx: 7 * 192,
    })
  })

  it("ignores look directions outside idle or out of range", () => {
    expect(selectSpriteFrame("running", 0, 3).row).toBe(7)
    expect(selectSpriteFrame("idle", 0, null).row).toBe(0)
    expect(selectSpriteFrame("idle", 0, 16).row).toBe(0)
    expect(selectSpriteFrame("idle", 0, 2.5).row).toBe(0)
  })
})

describe("computeLookDirection", () => {
  it("counts clockwise from straight up in 22.5° steps", () => {
    expect(computeLookDirection(0, -100)).toBe(0)
    expect(computeLookDirection(100, -100)).toBe(2)
    expect(computeLookDirection(100, 0)).toBe(4)
    expect(computeLookDirection(0, 100)).toBe(8)
    expect(computeLookDirection(-100, 0)).toBe(12)
    expect(computeLookDirection(-100, -100)).toBe(14)
  })

  it("rounds to the nearest direction and wraps near 360°", () => {
    const at = (deg: number) => {
      const rad = (deg * Math.PI) / 180
      return computeLookDirection(Math.sin(rad) * 100, -Math.cos(rad) * 100)
    }
    expect(at(22.5)).toBe(1)
    expect(at(30)).toBe(1)
    expect(at(337.5)).toBe(15)
    expect(at(355)).toBe(0)
  })

  it("returns null inside the deadzone", () => {
    expect(computeLookDirection(0, 0)).toBeNull()
    expect(computeLookDirection(10, 10)).toBeNull()
    expect(computeLookDirection(10, 10, 5)).toBe(6)
    expect(computeLookDirection(30, 0, 50)).toBeNull()
    expect(computeLookDirection(Number.NaN, 0)).toBeNull()
  })
})

/* ───────────────────────────── roaming ───────────────────────────── */

const bounds = { minX: 0, maxX: 100 }
const walking = (patch: Partial<PetRoamState> = {}): PetRoamState => ({
  x: 50,
  direction: 1,
  mode: "walking",
  modeElapsedMs: 0,
  modeDurationMs: 60_000,
  animation: "running_right",
  animationElapsedMs: 0,
  ...patch,
})

describe("createInitialRoamState", () => {
  it("starts idle in the middle of the bounds", () => {
    expect(createInitialRoamState(bounds)).toMatchObject({
      x: 50,
      mode: "idle",
      animation: "idle",
      animationElapsedMs: 0,
    })
  })

  it("tolerates reversed bounds", () => {
    expect(createInitialRoamState({ minX: 200, maxX: 100 }).x).toBe(150)
  })
})

describe("stepPetRoam", () => {
  it("walks right at the given speed", () => {
    const next = stepPetRoam(walking(), 500, bounds, { speed: 40 })
    expect(next.x).toBe(70)
    expect(next.animation).toBe("running_right")
    expect(next.animationElapsedMs).toBe(500)
  })

  it("bounces off the right edge and turns to walk left", () => {
    const next = stepPetRoam(walking({ x: 95 }), 1000, bounds, { speed: 20 })
    expect(next.x).toBe(85)
    expect(next.direction).toBe(-1)
    expect(next.animation).toBe("running_left")
    expect(next.animationElapsedMs).toBe(0)
  })

  it("bounces off the left edge and turns to walk right", () => {
    const next = stepPetRoam(
      walking({ x: 3, direction: -1, animation: "running_left" }),
      100,
      bounds,
      { speed: 100 }
    )
    expect(next.x).toBe(7)
    expect(next.direction).toBe(1)
    expect(next.animation).toBe("running_right")
  })

  it("stays within bounds on huge steps", () => {
    const next = stepPetRoam(walking(), 10_000, bounds, { speed: 1000 })
    expect(next.x).toBeGreaterThanOrEqual(0)
    expect(next.x).toBeLessThanOrEqual(100)
  })

  it("clamps a pet that starts outside the bounds", () => {
    const next = stepPetRoam(walking({ x: 500, mode: "idle" }), 16, bounds)
    expect(next.x).toBe(100)
  })

  it("pauses in idle or waves after a walk ends", () => {
    const tired = walking({ modeElapsedMs: 0, modeDurationMs: 100 })
    const idle = stepPetRoam(tired, 100, bounds, { random: () => 0.9 })
    expect(idle).toMatchObject({ mode: "idle", animation: "idle" })
    const wave = stepPetRoam(tired, 100, bounds, { random: () => 0 })
    expect(wave).toMatchObject({ mode: "waving", animation: "waving" })
    expect(wave.modeDurationMs).toBe(animationCycleMs("waving") * 2)
  })

  it("starts walking again after a pause", () => {
    const resting = { ...createInitialRoamState(bounds), modeDurationMs: 100 }
    const left = stepPetRoam(resting, 100, bounds, { random: () => 0.1 })
    expect(left).toMatchObject({
      mode: "walking",
      direction: -1,
      animation: "running_left",
    })
    const right = stepPetRoam(resting, 100, bounds, { random: () => 0.9 })
    expect(right).toMatchObject({
      mode: "walking",
      direction: 1,
      animation: "running_right",
    })
  })

  it("does not move while idle", () => {
    const idle = createInitialRoamState(bounds)
    const next = stepPetRoam(idle, 50, bounds)
    expect(next.x).toBe(idle.x)
    expect(next.animationElapsedMs).toBe(50)
  })

  it.each(["running", "review", "failed", "waiting"] as const)(
    "holds still in the %s activity pose",
    (activity) => {
      const next = stepPetRoam(walking(), 500, bounds, { activity })
      expect(next.x).toBe(50)
      expect(next.animation).toBe(activity)
      expect(next.animationElapsedMs).toBe(0)
      const later = stepPetRoam(next, 100, bounds, { activity })
      expect(later.animationElapsedMs).toBe(100)
      expect(later.modeElapsedMs).toBe(0)
    }
  )

  it("jumps while dragged or petted, over any activity", () => {
    for (const opts of [{ dragging: true }, { petting: true }]) {
      const next = stepPetRoam(walking(), 500, bounds, { ...opts, activity: "failed" })
      expect(next.animation).toBe("jumping")
      expect(next.x).toBe(50)
    }
  })

  it("resumes roaming once overrides clear", () => {
    const held = stepPetRoam(walking(), 100, bounds, { dragging: true })
    const next = stepPetRoam(held, 500, bounds, { speed: 40 })
    expect(next).toMatchObject({
      x: 70,
      animation: "running_right",
      animationElapsedMs: 0,
    })
  })

  it("ignores negative or non-finite time steps", () => {
    const start = walking()
    expect(stepPetRoam(start, -100, bounds).x).toBe(50)
    expect(stepPetRoam(start, Number.NaN, bounds).x).toBe(50)
  })
})

/* ───────────────────────────── catalog ───────────────────────────── */

let tmpDirs: string[] = []

function petFixture(manifests: Record<string, unknown>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pets-"))
  tmpDirs.push(dir)
  for (const [folder, manifest] of Object.entries(manifests)) {
    fs.mkdirSync(path.join(dir, folder))
    fs.writeFileSync(
      path.join(dir, folder, "pet.json"),
      typeof manifest === "string" ? manifest : JSON.stringify(manifest)
    )
  }
  return dir
}

const manifest = (id: string) => ({
  id,
  displayName: id.toUpperCase(),
  description: `${id} pet`,
  spriteVersionNumber: 2,
  spritesheetPath: "spritesheet.webp",
})

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn?.sqlite.close()
  current.conn = null
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
  tmpDirs = []
})

describe("listPets", () => {
  it("lists the bundled pets with Verdia first", () => {
    const pets = listPets()
    expect(pets.map((pet) => pet.id)).toEqual(["verdia", "gpt-chan"])
    expect(pets[0]).toEqual({
      id: "verdia",
      displayName: "Verdia",
      description: "A horned emerald-haired forest spirit companion for BotDeck.",
      spriteVersionNumber: 2,
      spritesheetUrl: "/pets/verdia/spritesheet.webp",
      avatarUrl: "/pets/verdia/avatar.png",
    })
  })

  it("orders custom pets after the built-ins and skips invalid manifests", () => {
    const dir = petFixture({
      zed: manifest("zed"),
      "gpt-chan": manifest("gpt-chan"),
      alpha: manifest("alpha"),
      verdia: manifest("verdia"),
      mismatch: manifest("other"),
      v1: { ...manifest("v1"), spriteVersionNumber: 1 },
      escape: { ...manifest("escape"), spritesheetPath: "../secret.webp" },
      broken: "{not json",
      Upper: manifest("Upper"),
    })
    expect(listPets(dir).map((pet) => pet.id)).toEqual([
      "verdia",
      "gpt-chan",
      "alpha",
      "zed",
    ])
  })

  it("returns an empty list when the folder is missing", () => {
    expect(listPets(path.join(os.tmpdir(), "no-such-pets-dir-xyz"))).toEqual([])
  })
})

describe("getPetActivityState", () => {
  const db = () => current.conn!.db

  it("is idle on an empty database", () => {
    expect(getPetActivityState()).toBe("idle")
  })

  it("reports running for issues in progress and review for issues in review", () => {
    db()
      .insert(schema.issues)
      .values({ identifier: "BOT-1", title: "A", status: "in_review" })
      .run()
    expect(getPetActivityState()).toBe("review")
    db()
      .insert(schema.issues)
      .values({ identifier: "BOT-2", title: "B", status: "in_progress" })
      .run()
    expect(getPetActivityState()).toBe("running")
  })

  it("reports failed when the latest turn failed", () => {
    db().insert(schema.turns).values({ model: "x/y", status: "failed" }).run()
    expect(getPetActivityState()).toBe("failed")
  })

  it("reports running while a routine run is in flight", () => {
    const routine = db()
      .insert(schema.routines)
      .values({ name: "R", prompt: "p", schedule: { kind: "hourly", every: 1 } })
      .returning()
      .get()
    db()
      .insert(schema.routineRuns)
      .values({ routineId: routine.id, trigger: "manual", status: "running" })
      .run()
    expect(getPetActivityState()).toBe("running")
  })

  it("falls back to idle when the database errors", () => {
    current.conn!.sqlite.close()
    expect(getPetActivityState()).toBe("idle")
    current.conn = openTestDb()
  })
})

describe("ensurePetBot", () => {
  it("creates the agent from its template with a pet glyph and a thread", () => {
    const bot = ensurePetBot("verdia")!
    expect(bot.href).toBe(`/a/${bot.agentId}/${bot.threadId}`)
    const agent = current.conn!.db.select().from(schema.agents).get()!
    expect(agent).toMatchObject({
      id: bot.agentId,
      name: "Verdia",
      role: "Desktop companion — emerald forest spirit & coding partner",
      glyph: "pet:verdia",
    })
    const thread = current.conn!.db.select().from(schema.threads).get()!
    expect(thread).toMatchObject({ id: bot.threadId, agentId: bot.agentId })
  })

  it("reuses the existing agent and thread", () => {
    const first = ensurePetBot("gpt-chan")!
    const second = ensurePetBot("gpt-chan")!
    expect(second).toEqual(first)
    expect(current.conn!.db.select().from(schema.agents).all()).toHaveLength(1)
    expect(current.conn!.db.select().from(schema.threads).all()).toHaveLength(1)
  })

  it("adds a thread to an existing pet agent that has none", () => {
    const agent = current
      .conn!.db.insert(schema.agents)
      .values({ name: "Mine", role: "Pet", glyph: "pet:verdia" })
      .returning()
      .get()
    const bot = ensurePetBot("verdia")!
    expect(bot.agentId).toBe(agent.id)
    expect(current.conn!.db.select().from(schema.threads).all()).toHaveLength(1)
  })

  it("creates custom pets from their manifest", () => {
    const dir = petFixture({ mochi: manifest("mochi") })
    ensurePetBot("mochi", dir)
    expect(current.conn!.db.select().from(schema.agents).get()).toMatchObject({
      name: "MOCHI",
      role: "mochi pet",
      glyph: "pet:mochi",
    })
  })

  it("returns null for unknown or invalid pet ids", () => {
    expect(ensurePetBot("nope")).toBeNull()
    expect(ensurePetBot("../etc")).toBeNull()
    expect(current.conn!.db.select().from(schema.agents).all()).toHaveLength(0)
  })
})

/* ──────────────────────────── /api/pets ──────────────────────────── */

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/pets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  )
}

describe("GET /api/pets", () => {
  it("lists pets with the default and activity state", async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.defaultPetId).toBe("verdia")
    expect(body.activityState).toBe("idle")
    expect(body.pets.map((pet: { id: string }) => pet.id)).toEqual(["verdia", "gpt-chan"])
    expect(body.pets[1]).toEqual({
      id: "gpt-chan",
      displayName: "GPT-chan",
      description: "A silver-haired dragon girl companion for Codex.",
      spriteVersionNumber: 2,
      spritesheetUrl: "/pets/gpt-chan/spritesheet.webp",
      avatarUrl: "/pets/gpt-chan/avatar.png",
      agentId: null,
      threadHref: null,
    })
  })

  it("includes the bot behind a pet once it exists", async () => {
    const bot = ensurePetBot("verdia")!
    const body = await (await GET()).json()
    expect(body.pets[0]).toMatchObject({ agentId: bot.agentId, threadHref: bot.href })
  })
})

describe("POST /api/pets", () => {
  it("ensures the bot and returns where to go", async () => {
    const res = await post({ action: "ensure_bot", petId: "verdia" })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({
      agentId: expect.any(String),
      threadId: expect.any(String),
      href: `/a/${body.agentId}/${body.threadId}`,
    })
  })

  it("returns 404 for an unknown pet", async () => {
    const res = await post({ action: "ensure_bot", petId: "unknown-pet" })
    expect(res.status).toBe(404)
  })

  it.each([
    ["bad JSON", "{"],
    ["a missing action", { petId: "verdia" }],
    ["an unknown action", { action: "delete", petId: "verdia" }],
    ["an invalid pet id", { action: "ensure_bot", petId: "../verdia" }],
    ["a missing pet id", { action: "ensure_bot" }],
  ])("returns 400 for %s", async (_label, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toEqual(expect.any(String))
  })
})

/* ───────────────────────── templates & glyph ─────────────────────── */

describe("pet templates", () => {
  it("puts Verdia and GPT-chan first with pet glyphs", () => {
    expect(agentTemplates.slice(0, 2)).toMatchObject([
      {
        id: "verdia",
        name: "Verdia",
        role: "Desktop companion — emerald forest spirit & coding partner",
        glyph: "pet:verdia",
      },
      {
        id: "gpt-chan",
        name: "GPT-chan",
        role: "Desktop companion — silver dragon coding partner",
        glyph: "pet:gpt-chan",
      },
    ])
  })
})

describe("Glyph", () => {
  const render = (seed: string) => renderToStaticMarkup(createElement(Glyph, { seed }))

  it("renders a pet portrait for pet seeds", () => {
    const html = render("pet:verdia")
    expect(html).toContain("<img ")
    expect(html).not.toContain("<svg")
    expect(html).toContain('src="/pets/verdia/avatar.png"')
    expect(html).toContain('alt=""')
  })

  it("keeps the constellation for other seeds", () => {
    for (const seed of ["atlas-5", "pet:", "pet:../x", "pet:Verdia", "xpet:verdia"]) {
      const html = render(seed)
      expect(html).toMatch(/^<svg /)
      expect(html).not.toContain("<img")
    }
  })
})

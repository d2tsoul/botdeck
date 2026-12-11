import fs from "node:fs"
import path from "node:path"

import { desc, eq, inArray } from "drizzle-orm"
import { z } from "zod"

import { db } from "@/db"
import { agents, issues, routineRuns, threads, turns, workerSessions } from "@/db/schema"
import type { PetActivityState } from "@/lib/pet-engine"
import { getAgentTemplate } from "@/lib/templates"

// Codex Pet v2 companions, read from public/pets/<id>/pet.json. Each pet can
// be backed by a BotDeck agent whose glyph is "pet:<id>".

export const PET_ID_PATTERN = /^[a-z0-9-]+$/
export const DEFAULT_PET_ID = "verdia"
// Built-in pets come first, in this order; any others follow by id
const PET_ORDER = [DEFAULT_PET_ID, "gpt-chan"]

export const petIdSchema = z.string().max(40).regex(PET_ID_PATTERN)

const manifestSchema = z.object({
  id: petIdSchema,
  displayName: z.string().trim().min(1).max(40),
  description: z.string().trim().max(200).default(""),
  spriteVersionNumber: z.literal(2),
  // A plain file name inside the pet's folder
  spritesheetPath: z.string().regex(/^[A-Za-z0-9._-]+\.(webp|png)$/),
})

export type Pet = {
  id: string
  displayName: string
  description: string
  spriteVersionNumber: 2
  spritesheetUrl: string
  avatarUrl: string
}

export function petsDir() {
  return path.join(process.cwd(), "public", "pets")
}

function readManifest(dir: string, id: string): Pet | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, id, "pet.json"), "utf8"))
    const parsed = manifestSchema.safeParse(raw)
    if (!parsed.success || parsed.data.id !== id) return null
    const m = parsed.data
    return {
      id: m.id,
      displayName: m.displayName,
      description: m.description,
      spriteVersionNumber: m.spriteVersionNumber,
      spritesheetUrl: `/pets/${m.id}/${m.spritesheetPath}`,
      avatarUrl: `/pets/${m.id}/avatar.png`,
    }
  } catch {
    return null
  }
}

function orderOf(id: string) {
  const i = PET_ORDER.indexOf(id)
  return i === -1 ? PET_ORDER.length : i
}

export function listPets(dir: string = petsDir()): Pet[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isDirectory() && PET_ID_PATTERN.test(entry.name))
    .map((entry) => readManifest(dir, entry.name))
    .filter((pet): pet is Pet => pet !== null)
    .sort((a, b) => orderOf(a.id) - orderOf(b.id) || a.id.localeCompare(b.id))
}

export function getPet(id: string, dir?: string): Pet | undefined {
  if (!petIdSchema.safeParse(id).success) return undefined
  return listPets(dir).find((pet) => pet.id === id)
}

export function petGlyph(id: string) {
  return `pet:${id}`
}

export type PetActivity = PetActivityState | "idle"

// What the pet should be doing, from what the agents are doing: a failed
// latest turn or run first, then work in flight (runs, worker sessions,
// in-progress issues), then work awaiting review.
export function getPetActivityState(): PetActivity {
  try {
    const lastTurn = db
      .select({ status: turns.status })
      .from(turns)
      .orderBy(desc(turns.createdAt))
      .limit(1)
      .get()
    const lastRun = db
      .select({ status: routineRuns.status })
      .from(routineRuns)
      .orderBy(desc(routineRuns.startedAt))
      .limit(1)
      .get()
    if (lastTurn?.status === "failed" || lastRun?.status === "failed") return "failed"
    if (lastRun?.status === "running") return "running"

    const working = db
      .select({ id: workerSessions.id })
      .from(workerSessions)
      .where(eq(workerSessions.status, "working"))
      .limit(1)
      .get()
    if (working) return "running"

    const open = db
      .select({ status: issues.status })
      .from(issues)
      .where(inArray(issues.status, ["in_progress", "in_review"]))
      .all()
    if (open.some((issue) => issue.status === "in_progress")) return "running"
    if (open.length > 0) return "review"
    return "idle"
  } catch {
    return "idle"
  }
}

export type PetBot = { agentId: string; threadId: string; href: string }

function threadHref(agentId: string, threadId: string) {
  return `/a/${agentId}/${threadId}`
}

// The agent already backing a pet and its latest thread, if any
export function findPetBot(
  petId: string
): { agentId: string; threadHref: string | null } | null {
  const agent = db
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.glyph, petGlyph(petId)))
    .orderBy(agents.createdAt)
    .limit(1)
    .get()
  if (!agent) return null
  const thread = db
    .select({ id: threads.id })
    .from(threads)
    .where(eq(threads.agentId, agent.id))
    .orderBy(desc(threads.activeAt))
    .limit(1)
    .get()
  return {
    agentId: agent.id,
    threadHref: thread ? threadHref(agent.id, thread.id) : null,
  }
}

// Finds or creates the agent behind a pet, and a thread to talk to it in.
// Returns null for an unknown pet.
export function ensurePetBot(petId: string, dir?: string): PetBot | null {
  const pet = getPet(petId, dir)
  if (!pet) return null
  const template = getAgentTemplate(pet.id)

  return db.transaction((tx) => {
    const glyph = petGlyph(pet.id)
    let agentId = tx
      .select({ id: agents.id })
      .from(agents)
      .where(eq(agents.glyph, glyph))
      .orderBy(agents.createdAt)
      .limit(1)
      .get()?.id
    if (!agentId) {
      agentId = tx
        .insert(agents)
        .values({
          name: template?.name ?? pet.displayName,
          role: template?.role ?? (pet.description || "Desktop companion"),
          instructions: template?.instructions ?? null,
          glyph,
        })
        .returning({ id: agents.id })
        .get().id
    }

    let threadId = tx
      .select({ id: threads.id })
      .from(threads)
      .where(eq(threads.agentId, agentId))
      .orderBy(desc(threads.activeAt))
      .limit(1)
      .get()?.id
    if (!threadId) {
      threadId = tx
        .insert(threads)
        .values({ agentId })
        .returning({ id: threads.id })
        .get().id
    }

    return { agentId, threadId, href: threadHref(agentId, threadId) }
  })
}

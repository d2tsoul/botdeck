"use server"

import { eq, inArray, notExists, or } from "drizzle-orm"
import { nanoid } from "nanoid"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/db"
import {
  agentInputSchema,
  agents,
  messages,
  modelSpecSchema,
  squadMembers,
  squads,
  threads,
  type AgentInput,
} from "@/db/schema"
import { greetingText } from "@/lib/agent/instructions"
import { stopRunAndWait } from "@/lib/agent/runtime"
import { syncLocalChatRelay } from "@/lib/chat-relay/local-sync"
import { getSetting } from "@/lib/config"
import { parseHarnessSpec } from "@/lib/harnesses/runner"
import { engineSnapshot } from "@/lib/docker"
import { ensureCanonicalAgentThread } from "@/lib/workers"
import { deleteWorkstation } from "@/lib/workstation"

// A model is "provider/model" or a native harness ("harness:claude[/model]")
const agentSchema = agentInputSchema.extend({
  model: z
    .union([
      modelSpecSchema,
      z
        .string()
        .trim()
        .refine((value) => !!parseHarnessSpec(value), "Unknown harness."),
      z.literal(""),
    ])
    .nullish(),
})

function normalize(values: AgentInput) {
  const data = agentSchema.parse(values)
  return {
    ...data,
    instructions: data.instructions?.trim() || null,
    model: data.model?.trim() || null,
  }
}

const DEFAULT_HARNESS_MODEL = "harness:claude"

// A new agent runs on Claude Code unless told otherwise, and comes with
// its first thread, where it opens by asking what to work on
export async function createAgent(values: AgentInput) {
  const data = normalize(values)
  const agent = db
    .insert(agents)
    .values({ ...data, model: data.model ?? DEFAULT_HARNESS_MODEL })
    .returning()
    .get()
  const thread = ensureCanonicalAgentThread(agent.id)
  const greeting = greetingText(agent.name)
  db.insert(messages)
    .values({
      id: nanoid(),
      threadId: thread.id,
      role: "assistant",
      parts: [{ type: "text", text: greeting }],
      metadata: { agentId: agent.id },
    })
    .run()
  db.update(threads).set({ preview: greeting }).where(eq(threads.id, thread.id)).run()
  revalidatePath("/", "layout")
  return { agent, threadId: thread.id }
}

const harnessOf = (model: string | null) => parseHarnessSpec(model)?.harness ?? null

export async function updateAgent(agentId: string, values: AgentInput) {
  const data = normalize(values)
  const before = db
    .select({
      model: agents.model,
      name: agents.name,
      glyph: agents.glyph,
      avatarUrl: agents.avatarUrl,
    })
    .from(agents)
    .where(eq(agents.id, agentId))
    .get()
  if (!before) throw new Error("Agent not found")
  const agent = db.transaction((tx) => {
    const row = tx
      .update(agents)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(agents.id, agentId))
      .returning()
      .get()
    // claude and agy can't resume each other's sessions
    if (harnessOf(before.model) !== harnessOf(row.model)) {
      tx.update(threads)
        .set({ externalSessionId: null })
        .where(eq(threads.agentId, agentId))
        .run()
    }
    return row
  })
  const relayProfileChanged =
    before.name !== agent.name ||
    before.glyph !== agent.glyph ||
    (before.avatarUrl ?? null) !== (agent.avatarUrl ?? null)
  if (relayProfileChanged && getSetting("chatRelay.enabled") === "1") {
    void syncLocalChatRelay().catch((error) =>
      console.error("[xiryn] chat-relay: agent profile sync failed:", error)
    )
  }
  revalidatePath("/", "layout")
  return agent
}

// Deletes the agent, its threads, its memory — and its workstation. Errors
// come back as values: a production build hides thrown messages.
export async function deleteAgent(agentId: string) {
  const agent = db.select().from(agents).where(eq(agents.id, agentId)).get()
  if (!agent) return { ok: false as const, error: "That agent no longer exists." }

  // Its own threads, and its squads' threads (a squad can hand it the turn).
  // Each run is stopped and has saved its last row before anything goes.
  const busy = db
    .select({ id: threads.id })
    .from(threads)
    .where(
      or(
        eq(threads.agentId, agentId),
        inArray(
          threads.squadId,
          db
            .select({ id: squadMembers.squadId })
            .from(squadMembers)
            .where(eq(squadMembers.agentId, agentId))
        )
      )
    )
    .all()
  await Promise.all(busy.map((thread) => stopRunAndWait(thread.id)))

  db.transaction((tx) => {
    tx.delete(agents).where(eq(agents.id, agentId)).run()
    // A squad left with nobody in it has nothing to show
    tx.delete(squads)
      .where(
        notExists(
          tx.select().from(squadMembers).where(eq(squadMembers.squadId, squads.id))
        )
      )
      .run()
  })
  revalidatePath("/", "layout")

  // Then the machine and its files. With Docker stopped, or if removing it
  // fails, the cleanup that runs in the background removes them later.
  let machine: "removed" | "later" = "later"
  if (engineSnapshot()?.state === "ready") {
    try {
      await deleteWorkstation(agentId)
      machine = "removed"
    } catch (error) {
      console.error(`[xiryn] couldn't remove ${agent.name}'s machine yet:`, error)
    }
  }
  return { ok: true as const, machine }
}

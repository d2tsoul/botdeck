import { asc, eq, sql } from "drizzle-orm"
import { z } from "zod"

import { db as defaultDb, type DB } from "@/db"
import { milestones, type Milestone } from "@/db/schema"
import { recordIssueEvent } from "@/lib/issue-events"

export type { Milestone }

export const createMilestoneSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the milestone a name.")
    .max(80, "Keep it under 80 characters."),
  description: z.string().trim().max(2_000, "Keep it under 2000 characters.").nullish(),
})

export type CreateMilestoneInput = z.input<typeof createMilestoneSchema>

export function listMilestones(db: DB = defaultDb): Milestone[] {
  return db
    .select()
    .from(milestones)
    .orderBy(asc(milestones.createdAt), asc(sql`rowid`))
    .all()
}

export function getMilestoneById(id: string, db: DB = defaultDb): Milestone | undefined {
  return db.select().from(milestones).where(eq(milestones.id, id)).get()
}

export function createMilestone(
  input: CreateMilestoneInput,
  db: DB = defaultDb
): Milestone {
  const values = createMilestoneSchema.parse(input)
  return db.transaction((tx) => {
    const milestone = tx.insert(milestones).values(values).returning().get()
    recordIssueEvent(tx, {
      type: "milestone.created",
      milestoneId: milestone.id,
      data: { name: milestone.name },
    })
    return milestone
  })
}

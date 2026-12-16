"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"

import { setSetting } from "@/lib/config"

const setupResultSchema = z.enum(["done", "skipped"])

export type FirstRunSetupResult = z.infer<typeof setupResultSchema>

export async function completeFirstRunSetup(result: FirstRunSetupResult) {
  const parsed = setupResultSchema.safeParse(result)
  if (!parsed.success) {
    throw new Error('Setup result must be "done" or "skipped".')
  }
  setSetting("onboarding.setup", parsed.data)
  revalidatePath("/", "layout")
}

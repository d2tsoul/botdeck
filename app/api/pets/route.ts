import { z } from "zod"

import {
  DEFAULT_PET_ID,
  ensurePetBot,
  findPetBot,
  getPetActivityState,
  listPets,
  petIdSchema,
} from "@/lib/pets"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const postSchema = z.object({
  action: z.literal("ensure_bot"),
  petId: petIdSchema,
})

export async function GET() {
  const pets = listPets().map((pet) => {
    const bot = findPetBot(pet.id)
    return { ...pet, agentId: bot?.agentId ?? null, threadHref: bot?.threadHref ?? null }
  })
  return Response.json({
    pets,
    defaultPetId: DEFAULT_PET_ID,
    activityState: getPetActivityState(),
  })
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues.map((issue) => issue.message).join("; ") },
      { status: 400 }
    )
  }

  const bot = ensurePetBot(parsed.data.petId)
  if (!bot) return Response.json({ error: "Unknown pet." }, { status: 404 })
  return Response.json(bot)
}

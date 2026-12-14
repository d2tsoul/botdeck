import { z } from "zod"

import { installHarnessCli } from "@/lib/harnesses/detect"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const bodySchema = z.object({ harness: z.enum(["claude", "agy"]) })

// Installs a missing native CLI harness with its official installer
export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: 'harness must be "claude" or "agy"' }, { status: 400 })
  }
  const result = await installHarnessCli(parsed.data.harness)
  return Response.json(result, { status: result.ok ? 200 : 500 })
}

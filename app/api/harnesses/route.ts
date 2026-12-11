import {
  detectActiveSessions,
  detectInstalledHarnesses,
  pickDefaultHarness,
} from "@/lib/harnesses/detect"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET() {
  const [harnesses, sessions] = await Promise.all([
    detectInstalledHarnesses(),
    detectActiveSessions(),
  ])
  return Response.json({
    harnesses,
    sessions,
    defaultHarness: pickDefaultHarness(harnesses),
  })
}

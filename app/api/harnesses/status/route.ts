import {
  detectInstalledHarnesses,
  HARNESS_ORDER,
  harnessAuthStatus,
} from "@/lib/harnesses/detect"
import { parseHarnessSimulation, type HarnessStatusEntry } from "@/lib/harnesses/models"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Reports install and sign-in state for each native CLI harness.
// Only non-sensitive fields are returned: never email, tokens, or binary paths.
export async function GET(request: Request) {
  const url = new URL(request.url)
  const simulate =
    process.env.XIRYN_WALKTHROUGH === "1"
      ? parseHarnessSimulation(url.searchParams.get("simulateHarnesses"))
      : null

  if (simulate === "missing") {
    const harnesses: HarnessStatusEntry[] = HARNESS_ORDER.map((id) => ({
      id,
      installed: false,
      version: null,
      signedIn: false,
      plan: null,
    }))
    return Response.json({ harnesses })
  }

  const detected = await detectInstalledHarnesses()
  const harnesses: HarnessStatusEntry[] = await Promise.all(
    detected.map(async (entry) => {
      if (simulate === "signed-out" || simulate === "ready") {
        return {
          id: entry.id,
          installed: true,
          version: entry.version,
          signedIn: simulate === "ready",
          plan: null,
        }
      }
      if (!entry.installed) {
        return {
          id: entry.id,
          installed: false,
          version: null,
          signedIn: false,
          plan: null,
        }
      }
      const auth = await harnessAuthStatus(entry.id, {
        binaryPath: entry.binaryPath,
        fresh: true,
      })
      return {
        id: entry.id,
        installed: true,
        version: entry.version,
        signedIn: auth.signedIn,
        plan: auth.plan,
      }
    })
  )

  return Response.json({ harnesses })
}

import { redirect } from "next/navigation"

import { FirstRunSetup } from "@/components/onboarding/first-run-setup"
import { EmptyWorkspace } from "@/components/workspace/empty-workspace"
import { db } from "@/db"
import { getSetting } from "@/lib/config"
import { parseHarnessSimulation } from "@/lib/harnesses/models"
import { resolveHomeHref } from "@/lib/home"

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string | string[]
    simulateHarnesses?: string | string[]
  }>
}) {
  const params = await searchParams
  const rawView = Array.isArray(params.view) ? params.view[0] : params.view
  const href = resolveHomeHref(db, rawView)
  if (href) redirect(href)
  if (!getSetting("onboarding.setup")) {
    const simulateHarnesses =
      process.env.XIRYN_WALKTHROUGH === "1"
        ? parseHarnessSimulation(params.simulateHarnesses)
        : null
    return <FirstRunSetup simulateHarnesses={simulateHarnesses} />
  }
  return <EmptyWorkspace />
}

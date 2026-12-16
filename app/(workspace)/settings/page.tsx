import type { Metadata } from "next"

import { getLocalApiTokenView } from "@/actions/local-api-token"
import { getGhostSettings } from "@/actions/settings"
import { SettingsForm } from "@/components/settings/settings-form"
import { parseHarnessSimulation } from "@/lib/harnesses/models"
import { getSettingsView } from "@/queries/workspace"

export const metadata: Metadata = { title: "Settings" }

export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<{ simulateHarnesses?: string | string[] }>
}) {
  const data = getSettingsView()
  const ghost = await getGhostSettings()
  const apiToken = await getLocalApiTokenView()
  const params = searchParams ? await searchParams : undefined
  const simulateHarnesses =
    process.env.XIRYN_WALKTHROUGH === "1"
      ? parseHarnessSimulation(params?.simulateHarnesses)
      : null

  return (
    <SettingsForm
      data={data}
      ghost={ghost}
      apiToken={apiToken}
      simulateHarnesses={simulateHarnesses}
    />
  )
}

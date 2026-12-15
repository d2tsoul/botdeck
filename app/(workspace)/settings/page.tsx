import type { Metadata } from "next"

import { getLocalApiTokenView } from "@/actions/local-api-token"
import { getGhostSettings } from "@/actions/settings"
import { SettingsForm } from "@/components/settings/settings-form"
import { getSettingsView } from "@/queries/workspace"

export const metadata: Metadata = { title: "Settings" }

export default async function Page() {
  const data = getSettingsView()
  const ghost = await getGhostSettings()
  const apiToken = await getLocalApiTokenView()

  return <SettingsForm data={data} ghost={ghost} apiToken={apiToken} />
}

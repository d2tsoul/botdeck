import type { Metadata } from "next"

import { getGhostSettings } from "@/actions/settings"
import { SettingsForm } from "@/components/settings/settings-form"
import { getSettingsView } from "@/queries/workspace"

export const metadata: Metadata = { title: "Settings" }

export default async function Page() {
  const data = getSettingsView()
  const ghost = await getGhostSettings()

  return <SettingsForm data={data} ghost={ghost} />
}

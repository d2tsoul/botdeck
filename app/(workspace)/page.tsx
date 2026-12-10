import { cookies } from "next/headers"

import { BotDeckHome } from "@/components/workspace/botdeck-home"

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>
}) {
  const [cookieStore, params] = await Promise.all([cookies(), searchParams])
  const workbenchOpen = cookieStore.get("xiryn_workbench")?.value !== "closed"
  const rawView = Array.isArray(params.view) ? params.view[0] : params.view
  const initialMode = rawView === "issues" ? "issues" : "chat"
  return <BotDeckHome workbenchOpen={workbenchOpen} initialMode={initialMode} />
}

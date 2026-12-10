import { cookies } from "next/headers"

import { BotDeckHome } from "@/components/workspace/botdeck-home"

export default async function Home() {
  const workbenchOpen = (await cookies()).get("xiryn_workbench")?.value !== "closed"
  return <BotDeckHome workbenchOpen={workbenchOpen} />
}

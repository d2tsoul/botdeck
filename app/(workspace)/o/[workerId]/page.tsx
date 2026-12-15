import type { Metadata } from "next"

import { OrchestratorSessionView } from "@/components/workbench/orchestrator-session-view"

export const metadata: Metadata = { title: "Orchestrator session" }

// An orchestrator worker's transcript, read-only
export default async function Page({
  params,
}: {
  params: Promise<{ workerId: string }>
}) {
  const { workerId } = await params
  return <OrchestratorSessionView key={workerId} workerId={workerId} />
}

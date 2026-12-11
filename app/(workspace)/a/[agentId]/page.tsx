import { eq } from "drizzle-orm"
import { notFound } from "next/navigation"

import { ThreadPage } from "@/components/thread/thread-page"
import { db } from "@/db"
import { agents } from "@/db/schema"
import { ensureCanonicalAgentThread } from "@/lib/workers"

// One agent, one session: the agent's page is its canonical thread
export default async function Page({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params
  const agent = db.select().from(agents).where(eq(agents.id, agentId)).get()
  if (!agent) notFound()

  const canonicalThreadId = ensureCanonicalAgentThread(agentId).id
  return <ThreadPage threadId={canonicalThreadId} owner={{ agentId }} />
}

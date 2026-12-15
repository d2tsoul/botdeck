import { eq } from "drizzle-orm"
import { notFound } from "next/navigation"

import { ThreadPage } from "@/components/thread/thread-page"
import { db } from "@/db"
import { squads } from "@/db/schema"
import { ensureCanonicalSquadThread } from "@/lib/workers"

// Each squad keeps one ongoing chat: the squad's page is that chat
export default async function Page({ params }: { params: Promise<{ squadId: string }> }) {
  const { squadId } = await params
  const squad = db.select().from(squads).where(eq(squads.id, squadId)).get()
  if (!squad) notFound()

  return (
    <ThreadPage threadId={ensureCanonicalSquadThread(squadId).id} owner={{ squadId }} />
  )
}

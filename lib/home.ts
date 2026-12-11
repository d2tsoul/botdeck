import { and, asc, desc, eq, isNotNull, isNull, notInArray, sql } from "drizzle-orm"

import { db as defaultDb, type DB } from "@/db"
import { agents, threads, workerSessions } from "@/db/schema"

// Where `/` should land: the most recently active conversation with a bot,
// else the first bot, else null (no bots yet — render the empty state)
export function resolveHomeHref(
  database: DB = defaultDb,
  view?: string | null
): string | null {
  const query = view === "issues" ? "?view=issues" : ""

  const latest = database
    .select({ id: threads.id, agentId: threads.agentId })
    .from(threads)
    .innerJoin(agents, eq(threads.agentId, agents.id))
    .where(
      and(
        isNotNull(threads.agentId),
        isNull(threads.archivedAt),
        notInArray(
          threads.id,
          database.select({ id: workerSessions.threadId }).from(workerSessions)
        )
      )
    )
    .orderBy(desc(threads.activeAt), desc(sql`threads.rowid`))
    .limit(1)
    .get()
  if (latest?.agentId) return `/a/${latest.agentId}/${latest.id}${query}`

  const agent = database
    .select({ id: agents.id })
    .from(agents)
    .orderBy(asc(agents.createdAt), asc(sql`agents.rowid`))
    .limit(1)
    .get()
  if (agent) return `/a/${agent.id}${query}`

  return null
}

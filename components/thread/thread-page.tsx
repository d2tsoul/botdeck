import { notFound } from "next/navigation"

import { ThreadView } from "@/components/thread/thread-view"
import { getWorkerByThreadId } from "@/lib/workers"
import { getThread } from "@/queries/workspace"

// Shared by the agent and squad thread routes
export function ThreadPage({
  threadId,
  owner,
}: {
  threadId: string
  owner: { agentId: string } | { squadId: string }
}) {
  const thread = getThread(threadId)
  if (!thread) notFound()

  const isAgent = "agentId" in owner
  if (isAgent ? thread.agentId !== owner.agentId : thread.squadId !== owner.squadId)
    notFound()

  const members = thread.members.map((agent) => ({
    id: agent.id,
    name: agent.name,
    role: agent.role,
    glyph: agent.glyph,
    model: agent.model,
    effort: agent.effort,
    avatarUrl: agent.avatarUrl,
  }))

  const ownerView = isAgent
    ? {
        id: thread.agent!.id,
        name: thread.agent!.name,
        subtitle: thread.agent!.role,
        glyphs: [thread.agent!.glyph],
      }
    : {
        id: thread.squad!.id,
        name: thread.squad!.name,
        subtitle: members.map((m) => m.name).join(" · "),
        glyphs: members.map((m) => m.glyph),
      }

  // One agent, one session: the thread menu lists just this session (a
  // worker's thread goes by its worker's title)
  const worker = getWorkerByThreadId(thread.id)
  const threads = [
    {
      id: thread.id,
      title: worker?.title ?? thread.title,
      activeAt: thread.activeAt.toISOString(),
    },
  ]

  return (
    // No key={thread.id}: switching threads re-renders the center pane in
    // place (its ChatSession is keyed by thread) instead of remounting the view
    <ThreadView
      threadId={thread.id}
      title={thread.title}
      kind={isAgent ? "agent" : "squad"}
      owner={ownerView}
      members={members}
      threads={threads}
      initialMessages={thread.messages}
    />
  )
}

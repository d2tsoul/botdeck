"use client"

import * as React from "react"

import { formatIssueTime } from "@/components/issues/issue-view"
import { Markdown } from "@/components/thread/markdown"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useNotifications } from "@/components/workspace/notifier"
import { useCachedFetch } from "@/lib/client-cache"
import type { IssueComment } from "@/lib/issues"
import { cn } from "@/lib/utils"

// Comments as they arrive over JSON: dates are serialized
export type IssueCommentRecord = Omit<IssueComment, "createdAt"> & {
  createdAt: string | number
}

async function readResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`)
  return data
}

export function commentAuthor(
  comment: Pick<IssueCommentRecord, "authorType" | "agentId">,
  agents: ReadonlyArray<{ id: string; name: string }>
): string {
  if (comment.authorType === "user") return "You"
  if (comment.authorType === "agent") {
    return agents.find((agent) => agent.id === comment.agentId)?.name ?? "Bot"
  }
  return "orchestrator"
}

export function IssueComments({
  issueId,
  agents,
}: {
  issueId: string
  agents: ReadonlyArray<{ id: string; name: string }>
}) {
  const fetchComments = React.useCallback(async () => {
    const res = await fetch(`/api/issues/${issueId}/comments`, { cache: "no-store" })
    return (await readResponse<{ comments: IssueCommentRecord[] }>(res)).comments
  }, [issueId])
  const query = useCachedFetch(`issue-comments:${issueId}`, fetchComments)
  const { refresh, mutate } = query
  const comments = query.data ?? (query.error ? [] : null)
  const [draft, setDraft] = React.useState("")
  const [posting, setPosting] = React.useState(false)

  const { listen } = useNotifications()
  React.useEffect(
    () =>
      listen((event) => {
        if (event.type === "issues-changed" && event.issueId === issueId) void refresh()
      }),
    [listen, issueId, refresh]
  )

  const canPost = draft.trim().length > 0 && !posting

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!canPost) return
    setPosting(true)
    try {
      const res = await fetch(`/api/issues/${issueId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: draft }),
      })
      const { comment } = await readResponse<{ comment: IssueCommentRecord }>(res)
      mutate((current = []) =>
        current.some((c) => c.id === comment.id) ? current : [...current, comment]
      )
      setDraft("")
    } catch (err) {
      toast.add({
        type: "error",
        title: "Couldn't add the comment",
        description: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setPosting(false)
    }
  }

  return (
    <section aria-label="Comments" className="mt-6 flex flex-col gap-3">
      <span className="text-[12px] text-muted-foreground">Comments</span>
      {comments === null ? (
        <Spinner className="size-4" />
      ) : comments.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">No comments yet.</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {comments.map((comment) => (
            <li key={comment.id} className="flex flex-col gap-1">
              <div className="flex items-baseline gap-2 text-[12px]">
                <span className="font-medium text-foreground">
                  {commentAuthor(comment, agents)}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {formatIssueTime(comment.createdAt)}
                </span>
              </div>
              <Markdown className="text-[13px]">{comment.body}</Markdown>
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-2">
        <textarea
          aria-label="Add a comment"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void onSubmit(e)
          }}
          placeholder="Add a comment"
          rows={3}
          maxLength={10_000}
          className="min-h-[72px] w-full resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-[14px] leading-[1.45] text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!canPost}
            aria-disabled={!canPost}
            className={cn(
              "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-40",
              "bg-secondary text-secondary-foreground hover:bg-secondary/80"
            )}
          >
            {posting && <Spinner className="size-3.5" />}
            Comment
          </button>
        </div>
      </form>
    </section>
  )
}

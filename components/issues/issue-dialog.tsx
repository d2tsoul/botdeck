"use client"

import * as React from "react"
import { ChevronDownIcon, XIcon } from "lucide-react"

import { Confirm } from "@/components/confirm"
import { IssueComments } from "@/components/issues/issue-comments"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import type { Issue, IssuePriority, IssueStatus } from "@/lib/issues"
import { cn } from "@/lib/utils"

// Issues as they arrive over JSON (with blockedBy ids): dates are serialized
export type IssueRecord = Omit<Issue, "createdAt" | "updatedAt"> & {
  createdAt: string | number
  updatedAt: string | number
}

export interface MilestoneOption {
  id: string
  name: string
}

export interface IssueAgent {
  id: string
  name: string
  role: string
  glyph: string
}

export const STATUS_OPTIONS: ReadonlyArray<{ value: IssueStatus; label: string }> = [
  { value: "backlog", label: "To do" },
  { value: "in_progress", label: "In progress" },
  { value: "done", label: "Done" },
  { value: "triage", label: "Triage" },
  { value: "in_review", label: "In review" },
]

export const PRIORITY_OPTIONS: ReadonlyArray<{ value: IssuePriority; label: string }> = [
  { value: "urgent", label: "Urgent" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
  { value: "none", label: "No priority" },
]

// "bug, ui ,, Bug" → ["bug", "ui"]: trimmed, empty and duplicate labels dropped
export function parseLabels(input: string): string[] {
  const seen = new Set<string>()
  const labels: string[] = []
  for (const raw of input.split(",")) {
    const label = raw.trim()
    if (!label || seen.has(label.toLowerCase())) continue
    seen.add(label.toLowerCase())
    labels.push(label)
  }
  return labels
}

export async function readIssueResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`)
  return data
}

const PILL =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-[var(--radius-full)] px-4 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] disabled:cursor-default disabled:opacity-40"

interface IssueFormProps {
  issue?: IssueRecord | null
  agents: IssueAgent[]
  milestones?: MilestoneOption[]
  // Issues that can be picked as blockers
  issues?: Pick<IssueRecord, "id" | "identifier" | "title">[]
  defaultAgentId?: string | null
  defaultStatus?: IssueStatus
  onSaved: (issue: IssueRecord) => void
  onDeleted: (id: string) => void
  onClose: () => void
}

function IssueForm({
  issue,
  agents,
  milestones = [],
  issues = [],
  defaultAgentId,
  defaultStatus,
  onSaved,
  onDeleted,
  onClose,
}: IssueFormProps) {
  const [title, setTitle] = React.useState(issue?.title ?? "")
  const [description, setDescription] = React.useState(issue?.description ?? "")
  const [status, setStatus] = React.useState<IssueStatus>(
    issue?.status ?? defaultStatus ?? "backlog"
  )
  const [priority, setPriority] = React.useState<IssuePriority>(
    issue?.priority ?? "medium"
  )
  const [labels, setLabels] = React.useState(issue?.labels.join(", ") ?? "")
  const [agentId, setAgentId] = React.useState(
    issue ? (issue.agentId ?? "") : (defaultAgentId ?? "")
  )
  const [milestoneId, setMilestoneId] = React.useState(issue?.milestoneId ?? "")
  const [blockedBy, setBlockedBy] = React.useState<string[]>(issue?.blockedBy ?? [])
  const blockerOptions = issues.filter((option) => option.id !== issue?.id)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const valid = title.trim().length > 0

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid) {
      setError("Give the issue a title.")
      return
    }
    setSaving(true)
    setError(null)
    const body = {
      title: title.trim(),
      description: description.trim() || null,
      status,
      priority,
      labels: parseLabels(labels),
      agentId: agentId || null,
      milestoneId: milestoneId || null,
      blockedBy,
    }
    try {
      const res = await fetch(issue ? `/api/issues/${issue.id}` : "/api/issues", {
        method: issue ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await readIssueResponse<{ issue: IssueRecord }>(res)
      toast.add({
        type: "success",
        title: issue
          ? `${data.issue.identifier} updated`
          : `${data.issue.identifier} created`,
      })
      onSaved(data.issue)
      onClose()
    } catch (err) {
      const message = err instanceof Error ? err.message : "Couldn't save the issue."
      setError(message)
      toast.add({ type: "error", title: "Couldn't save the issue", description: message })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="gh flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <DialogTitle className="text-[20px] leading-[26px] font-medium tracking-[-0.01em] text-[var(--ink)]">
            {issue ? "Edit issue" : "New issue"}
          </DialogTitle>
          {issue && (
            <span className="text-[12px] text-[var(--ink-muted)] tabular-nums">
              {issue.identifier}
            </span>
          )}
        </div>
        <DialogClose aria-label="Close" className="gh-icon-btn gh-icon-btn-round">
          <XIcon aria-hidden className="size-4" />
        </DialogClose>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="gh-label">Title</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What needs to be done"
          autoComplete="off"
          maxLength={200}
          aria-invalid={!!error && !valid}
          autoFocus
          className="gh-field"
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="gh-label">Description</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Add details"
          rows={4}
          className="gh-field min-h-[96px] resize-y py-2.5 leading-[1.45]"
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="gh-label">Status</span>
          <span className="relative">
            <select
              aria-label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value as IssueStatus)}
              className="gh-field gh-dropdown pr-9"
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDownIcon
              aria-hidden
              className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-[var(--ink-muted)]"
            />
          </span>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="gh-label">Priority</span>
          <span className="relative">
            <select
              aria-label="Priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as IssuePriority)}
              className="gh-field gh-dropdown pr-9"
            >
              {PRIORITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDownIcon
              aria-hidden
              className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-[var(--ink-muted)]"
            />
          </span>
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="gh-label">Labels</span>
        <input
          value={labels}
          onChange={(e) => setLabels(e.target.value)}
          placeholder="bug, frontend"
          autoComplete="off"
          className="gh-field"
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="gh-label">Bot</span>
        <span className="relative">
          <select
            aria-label="Bot"
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
            className="gh-field gh-dropdown pr-9"
          >
            <option value="">Unassigned</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
          <ChevronDownIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-[var(--ink-muted)]"
          />
        </span>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="gh-label">Milestone</span>
        <span className="relative">
          <select
            aria-label="Milestone"
            value={milestoneId}
            onChange={(e) => setMilestoneId(e.target.value)}
            className="gh-field gh-dropdown pr-9"
          >
            <option value="">No milestone</option>
            {milestones.map((milestone) => (
              <option key={milestone.id} value={milestone.id}>
                {milestone.name}
              </option>
            ))}
          </select>
          <ChevronDownIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-[var(--ink-muted)]"
          />
        </span>
      </label>

      <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
        <legend className="gh-label mb-1.5 p-0">Blocked by</legend>
        {blockerOptions.length === 0 ? (
          <p className="text-[12px] text-[var(--ink-muted)]">No other issues yet.</p>
        ) : (
          <div className="gh-field flex h-auto max-h-[140px] flex-col gap-1 overflow-y-auto py-2">
            {blockerOptions.map((option) => (
              <label
                key={option.id}
                className="flex min-w-0 cursor-pointer items-center gap-2 text-[13px]"
              >
                <input
                  type="checkbox"
                  checked={blockedBy.includes(option.id)}
                  onChange={(e) =>
                    setBlockedBy((current) =>
                      e.target.checked
                        ? [...current, option.id]
                        : current.filter((id) => id !== option.id)
                    )
                  }
                />
                <span className="shrink-0 text-[var(--ink-muted)] tabular-nums">
                  {option.identifier}
                </span>
                <span className="truncate">{option.title}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      {error && (
        <p role="alert" className="text-[13px] text-[var(--down)]">
          {error}
        </p>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        {issue ? (
          <Confirm
            trigger={
              <button type="button" className="gh-btn-text inline-flex items-center">
                Delete issue
              </button>
            }
            title={`Delete ${issue.identifier}?`}
            description="The issue is removed for good."
            action="Delete issue"
            onConfirm={async () => {
              try {
                const res = await fetch(`/api/issues/${issue.id}`, { method: "DELETE" })
                await readIssueResponse(res)
                toast.add({ type: "success", title: `${issue.identifier} deleted` })
                onDeleted(issue.id)
                onClose()
              } catch (err) {
                toast.add({
                  type: "error",
                  title: "Couldn't delete the issue",
                  description: err instanceof Error ? err.message : undefined,
                })
              }
            }}
          />
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <DialogClose
            type="button"
            className={cn(
              PILL,
              "bg-[var(--fill)] text-[var(--ink)] hover:bg-[var(--fill-strong)] active:bg-[var(--fill-active)]"
            )}
          >
            Cancel
          </DialogClose>
          <button
            type="submit"
            disabled={!valid || saving}
            aria-disabled={!valid || saving}
            className={cn(
              PILL,
              "bg-[var(--ink)] font-medium text-[var(--on-ink)] hover:bg-white active:bg-[var(--ink-2)]"
            )}
          >
            {saving && <Spinner className="size-3.5" />}
            {issue ? "Save" : "Create issue"}
          </button>
        </div>
      </div>
    </form>
  )
}

export function IssueDialog({
  open,
  onOpenChange,
  ...props
}: Omit<IssueFormProps, "onClose"> & {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[min(92svh,760px)] gap-0 overflow-y-auto rounded-[var(--radius-xl)] bg-[#141416] p-6 shadow-[var(--shadow-pop)] ring-0 sm:max-w-[520px]"
      >
        {open && (
          <IssueForm
            key={props.issue?.id ?? "new"}
            {...props}
            onClose={() => onOpenChange(false)}
          />
        )}
        {open && props.issue && (
          <IssueComments
            key={props.issue.id}
            issueId={props.issue.id}
            agents={props.agents}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

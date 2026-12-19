"use client"

import * as React from "react"
import { XIcon } from "lucide-react"

import { Confirm } from "@/components/confirm"
import { IssueComments } from "@/components/issues/issue-comments"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { toast } from "@/components/ui/toast"
import type { Issue, IssuePriority, IssueStatus } from "@/lib/issues"
import { runOptimistic } from "@/lib/optimistic"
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

// What the form submits: the editable fields of an issue
export type IssueDraft = Pick<
  IssueRecord,
  | "title"
  | "description"
  | "status"
  | "priority"
  | "labels"
  | "agentId"
  | "milestoneId"
  | "blockedBy"
>

const OPTIMISTIC_ID_PREFIX = "optimistic-"

// The row shown before the server answers: an edited copy of `previous`, or a
// temporary issue whose id marks it as not saved yet
export function optimisticIssue(
  draft: IssueDraft,
  previous?: IssueRecord | null
): IssueRecord {
  const now = Date.now()
  if (previous) return { ...previous, ...draft, updatedAt: now }
  return {
    id: `${OPTIMISTIC_ID_PREFIX}${now}-${Math.random().toString(36).slice(2, 8)}`,
    identifier: "New",
    createdAt: now,
    updatedAt: now,
    ...draft,
  }
}

export function isOptimisticIssue(issue: Pick<IssueRecord, "id">): boolean {
  return issue.id.startsWith(OPTIMISTIC_ID_PREFIX)
}

const PILL =
  "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-40"
const FIELD_INPUT =
  "h-10 w-full rounded-lg border border-input bg-background px-3 text-[14px] text-foreground outline-none placeholder:text-muted-foreground transition-colors hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
const FIELD_SELECT =
  "flex h-10 w-full items-center justify-between rounded-lg border border-input bg-background px-3 text-left text-[14px] text-foreground transition-colors hover:bg-accent/50 data-[size=default]:h-10"
const FIELD_LABEL = "text-[12px] text-muted-foreground"

interface IssueFormProps {
  issue?: IssueRecord | null
  // Values to start from instead of `issue`'s, e.g. after a failed save
  draft?: IssueDraft | null
  agents: IssueAgent[]
  milestones?: MilestoneOption[]
  // Issues that can be picked as blockers
  issues?: Pick<IssueRecord, "id" | "identifier" | "title">[]
  defaultAgentId?: string | null
  defaultStatus?: IssueStatus
  // First with the optimistic row, then with the server's (taking over
  // `replacing`), or with the previous record when an edit fails
  onSaved: (issue: IssueRecord, replacing?: string) => void
  // The save failed: reopen the dialog with what was typed
  onSaveFailed: (draft: IssueDraft, issue: IssueRecord | null) => void
  onDeleted: (id: string) => void
  onClose: () => void
}

function IssueForm({
  issue,
  draft,
  agents,
  milestones = [],
  issues = [],
  defaultAgentId,
  defaultStatus,
  onSaved,
  onSaveFailed,
  onDeleted,
  onClose,
}: IssueFormProps) {
  const start = draft ?? issue
  const [title, setTitle] = React.useState(start?.title ?? "")
  const [description, setDescription] = React.useState(start?.description ?? "")
  const [status, setStatus] = React.useState<IssueStatus>(
    start?.status ?? defaultStatus ?? "backlog"
  )
  const [priority, setPriority] = React.useState<IssuePriority>(
    start?.priority ?? "medium"
  )
  const [labels, setLabels] = React.useState(start?.labels.join(", ") ?? "")
  const [agentId, setAgentId] = React.useState(
    start ? (start.agentId ?? "") : (defaultAgentId ?? "")
  )
  const [milestoneId, setMilestoneId] = React.useState(start?.milestoneId ?? "")
  const [blockedBy, setBlockedBy] = React.useState<string[]>(start?.blockedBy ?? [])
  const blockerOptions = issues.filter((option) => option.id !== issue?.id)
  const [error, setError] = React.useState<string | null>(null)

  const valid = title.trim().length > 0

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid) {
      setError("Give the issue a title.")
      return
    }
    const body: IssueDraft = {
      title: title.trim(),
      description: description.trim() || null,
      status,
      priority,
      labels: parseLabels(labels),
      agentId: agentId || null,
      milestoneId: milestoneId || null,
      blockedBy,
    }
    // Close at once; the list shows the change while the server confirms it
    const previous = issue ?? null
    const shown = optimisticIssue(body, previous)
    onClose()
    void runOptimistic({
      apply: () => onSaved(shown),
      request: () =>
        fetch(previous ? `/api/issues/${previous.id}` : "/api/issues", {
          method: previous ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      revert: () => {
        if (previous) onSaved(previous)
        else onDeleted(shown.id)
        onSaveFailed(body, previous)
      },
      onError: (err) =>
        toast.add({
          type: "error",
          title: "Couldn't save the issue",
          description: err.message,
        }),
    }).then(async (res) => {
      if (!res) return
      const data = await readIssueResponse<{ issue: IssueRecord }>(res).catch(() => null)
      if (!data?.issue) return
      onSaved(data.issue, shown.id)
      toast.add({
        type: "success",
        title: `${data.issue.identifier} ${previous ? "updated" : "created"}`,
      })
    })
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <DialogTitle className="text-[20px] leading-[26px] font-medium tracking-[-0.01em] text-foreground">
            {issue ? "Edit issue" : "New issue"}
          </DialogTitle>
          {issue && (
            <span className="text-[12px] text-muted-foreground tabular-nums">
              {issue.identifier}
            </span>
          )}
        </div>
        <DialogClose
          aria-label="Close"
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-secondary text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <XIcon aria-hidden className="size-4" />
        </DialogClose>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className={FIELD_LABEL}>Title</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What needs to be done"
          autoComplete="off"
          maxLength={200}
          aria-invalid={!!error && !valid}
          autoFocus
          className={FIELD_INPUT}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className={FIELD_LABEL}>Description</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Add details"
          rows={4}
          className={cn(
            FIELD_INPUT,
            "h-auto min-h-[96px] resize-y py-2.5 leading-[1.45]"
          )}
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1.5">
          <span className={FIELD_LABEL}>Status</span>
          <Select
            value={status}
            items={STATUS_OPTIONS.map((option) => ({
              value: option.value,
              label: option.label,
            }))}
            onValueChange={(next) => {
              if (next !== null) setStatus(next as IssueStatus)
            }}
          >
            <SelectTrigger aria-label="Status" className={FIELD_SELECT}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={FIELD_LABEL}>Priority</span>
          <Select
            value={priority}
            items={PRIORITY_OPTIONS.map((option) => ({
              value: option.value,
              label: option.label,
            }))}
            onValueChange={(next) => {
              if (next !== null) setPriority(next as IssuePriority)
            }}
          >
            <SelectTrigger aria-label="Priority" className={FIELD_SELECT}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {PRIORITY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className={FIELD_LABEL}>Labels</span>
        <input
          value={labels}
          onChange={(e) => setLabels(e.target.value)}
          placeholder="bug, frontend"
          autoComplete="off"
          className={FIELD_INPUT}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className={FIELD_LABEL}>Bot</span>
        <Select
          value={agentId}
          items={[
            { value: "", label: "Unassigned" },
            ...agents.map((agent) => ({ value: agent.id, label: agent.name })),
          ]}
          onValueChange={(next) => {
            if (next !== null) setAgentId(next)
          }}
        >
          <SelectTrigger aria-label="Bot" className={FIELD_SELECT}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectItem value="">Unassigned</SelectItem>
            {agents.map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className={FIELD_LABEL}>Milestone</span>
        <Select
          value={milestoneId}
          items={[
            { value: "", label: "No milestone" },
            ...milestones.map((milestone) => ({
              value: milestone.id,
              label: milestone.name,
            })),
          ]}
          onValueChange={(next) => {
            if (next !== null) setMilestoneId(next)
          }}
        >
          <SelectTrigger aria-label="Milestone" className={FIELD_SELECT}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectItem value="">No milestone</SelectItem>
            {milestones.map((milestone) => (
              <SelectItem key={milestone.id} value={milestone.id}>
                {milestone.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
        <legend className={cn(FIELD_LABEL, "mb-1.5 p-0")}>Blocked by</legend>
        {blockerOptions.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">No other issues yet.</p>
        ) : (
          <div className="flex h-auto max-h-[140px] flex-col gap-1 overflow-y-auto rounded-lg border border-input bg-background px-3 py-2">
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
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {option.identifier}
                </span>
                <span className="truncate">{option.title}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        {issue ? (
          <Confirm
            trigger={
              <button
                type="button"
                className="inline-flex h-9 cursor-pointer items-center px-1 text-[13px] text-muted-foreground transition-colors hover:text-destructive"
              >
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
              "bg-secondary text-secondary-foreground hover:bg-secondary/80"
            )}
          >
            Cancel
          </DialogClose>
          <button
            type="submit"
            disabled={!valid}
            aria-disabled={!valid}
            className={cn(
              PILL,
              "bg-primary font-medium text-primary-foreground hover:bg-primary/90"
            )}
          >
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
        className="max-h-[min(92svh,760px)] gap-0 overflow-y-auto rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-lg ring-0 sm:max-w-[520px]"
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

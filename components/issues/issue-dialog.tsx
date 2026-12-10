"use client"

import * as React from "react"
import { Trash2Icon } from "lucide-react"

import { Confirm } from "@/components/confirm"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import type { Issue, IssuePriority, IssueStatus } from "@/lib/issues"

// Issues as they arrive over JSON: dates are serialized
export type IssueRecord = Omit<Issue, "createdAt" | "updatedAt"> & {
  createdAt: string | number
  updatedAt: string | number
}

export interface IssueAgent {
  id: string
  name: string
  role: string
  glyph: string
}

// Linear-style workflow, in board order
export const STATUS_OPTIONS: ReadonlyArray<{ value: IssueStatus; label: string }> = [
  { value: "triage", label: "Triage" },
  { value: "backlog", label: "Backlog" },
  { value: "in_progress", label: "In Progress" },
  { value: "in_review", label: "In Review" },
  { value: "done", label: "Done" },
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

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"

interface IssueFormProps {
  issue?: IssueRecord | null
  agents: IssueAgent[]
  defaultAgentId?: string | null
  defaultStatus?: IssueStatus
  onSaved: (issue: IssueRecord) => void
  onDeleted: (id: string) => void
  onClose: () => void
}

function IssueForm({
  issue,
  agents,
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
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!title.trim()) {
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
      setError(err instanceof Error ? err.message : "Couldn't save the issue.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-col">
      <DialogHeader className="gap-1 border-b px-5 pt-5 pb-4">
        <span className="label-mono">
          {issue ? `// ${issue.identifier}` : "// new issue"}
        </span>
        <DialogTitle className="text-lg font-semibold tracking-tight">
          {issue ? "Edit issue" : "Create issue"}
        </DialogTitle>
        <DialogDescription>Track work for your bots, Linear-style.</DialogDescription>
      </DialogHeader>

      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-5">
        <label className="flex flex-col gap-1.5 text-[13px] font-medium">
          Title
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Issue title"
            autoComplete="off"
            maxLength={200}
            aria-invalid={!!error && !title.trim()}
            autoFocus
          />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] font-medium">
          Description
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Add a description…"
            rows={4}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-[13px] font-medium">
            Status
            <select
              className={selectClass}
              value={status}
              onChange={(e) => setStatus(e.target.value as IssueStatus)}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] font-medium">
            Priority
            <select
              className={selectClass}
              value={priority}
              onChange={(e) => setPriority(e.target.value as IssuePriority)}
            >
              {PRIORITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex flex-col gap-1.5 text-[13px] font-medium">
          Labels
          <Input
            value={labels}
            onChange={(e) => setLabels(e.target.value)}
            placeholder="bug, frontend"
            autoComplete="off"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] font-medium">
          Assigned bot
          <select
            className={selectClass}
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
          >
            <option value="">Unassigned</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name} · {agent.role}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
      </div>

      <DialogFooter className="mx-0 mb-0 items-center rounded-b-xl px-5 py-3">
        {issue && (
          <Confirm
            trigger={
              <Button
                type="button"
                variant="ghost"
                className="text-destructive sm:mr-auto"
              >
                <Trash2Icon data-icon="inline-start" />
                Delete
              </Button>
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
        )}
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={saving}>
          {saving && <Spinner data-icon="inline-start" />}
          {issue ? "Save" : "Create issue"}
        </Button>
      </DialogFooter>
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
      <DialogContent className="flex max-h-[min(90svh,720px)] flex-col gap-0 p-0 sm:max-w-lg">
        {open && (
          <IssueForm
            key={props.issue?.id ?? "new"}
            {...props}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

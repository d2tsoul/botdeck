"use client"

import { cn } from "@/lib/utils"

// Ghost TaskCard: the tasks a model created, in the "A · Quiet" monochrome
// style (#1A1A1D surface, 20px corners, no accent colour).

export const OPEN_ISSUES_EVENT = "ghost:open-issues"

// Asks the workspace to switch to the Issues tab
export function openIssuesTab(target: EventTarget = window) {
  target.dispatchEvent(new CustomEvent(OPEN_ISSUES_EVENT))
}

export type TaskCardItem = {
  id?: string
  identifier?: string
  title: string
  description?: string | null
  status?: string
  priority?: string
  labels?: string[]
}

function toItem(value: unknown): TaskCardItem | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  const text = (key: string) =>
    typeof v[key] === "string" && (v[key] as string).trim()
      ? (v[key] as string).trim()
      : undefined
  const title = text("title")
  if (!title) return null
  const labels = Array.isArray(v.labels)
    ? v.labels.filter((label): label is string => typeof label === "string")
    : undefined
  return {
    id: text("id"),
    identifier: text("identifier"),
    title: title.slice(0, 200),
    description: text("description") ?? null,
    status: text("status"),
    priority: text("priority"),
    ...(labels?.length ? { labels } : {}),
  }
}

// A ```ghost-task-created / ```ghost-task block's JSON: one task or an array
export function parseTaskCardBlock(raw: string): TaskCardItem[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim())
  } catch {
    return null
  }
  const items = (Array.isArray(parsed) ? parsed : [parsed])
    .map(toItem)
    .filter((item): item is TaskCardItem => item !== null)
  return items.length > 0 ? items : null
}

const STATUS_LABEL: Record<string, string> = {
  triage: "Triage",
  backlog: "Backlog",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
}

// A ring that fills as the task moves along
function StatusDot({ status }: { status?: string }) {
  return (
    <span
      aria-hidden
      data-status={status ?? "backlog"}
      className={cn(
        "mt-[5px] size-2.5 shrink-0 rounded-full border border-muted-foreground/60",
        status === "triage" && "border-dashed",
        (status === "in_progress" || status === "in_review") &&
          "bg-[conic-gradient(var(--foreground)_0_50%,transparent_50%)]",
        status === "done" && "border-foreground bg-foreground"
      )}
    />
  )
}

export function TaskCard({ items }: { items: TaskCardItem[] }) {
  if (items.length === 0) return null
  return (
    <div
      data-slot="task-card"
      className="flex w-full max-w-[440px] flex-col gap-3 text-foreground"
    >
      <span className="font-mono text-[11px] text-muted-foreground">
        {items.length === 1
          ? "Task added to Issues"
          : `${items.length} tasks added to Issues`}
      </span>
      <ul className="flex flex-col gap-2.5">
        {items.map((item, index) => (
          <li key={item.id ?? item.identifier ?? index} className="flex gap-2.5">
            <StatusDot status={item.status} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex min-w-0 items-baseline gap-2">
                {item.identifier && (
                  <span className="shrink-0 rounded-md bg-muted px-1.5 py-px font-mono text-[10.5px] text-muted-foreground">
                    {item.identifier}
                  </span>
                )}
                <span className="min-w-0 truncate text-[13.5px] leading-snug text-foreground">
                  {item.title}
                </span>
              </div>
              <span className="font-mono text-[10.5px] text-muted-foreground">
                {[
                  STATUS_LABEL[item.status ?? "backlog"] ?? item.status,
                  item.priority && item.priority !== "none"
                    ? `${item.priority} priority`
                    : null,
                  ...(item.labels ?? []),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => openIssuesTab()}
        className="w-fit cursor-pointer font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
      >
        Open in Issues →
      </button>
    </div>
  )
}

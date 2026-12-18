import { notifyDesktop } from "@/lib/desktop-notify"

// Things worth telling the person about, wherever they are in the app. The
// browser follows them over /api/events and turns them into a sound, a
// desktop notification and a notification card.

type Common = {
  threadId: string
  href: string
  // Who answered (the last agent to hold the turn) and their glyph
  name: string
  glyph: string
  // Where the message that started the turn came from
  via: "web" | "telegram"
}

export type XirynEvent =
  | (Common & {
      // A turn began (from the app, Telegram or an answered request): a page
      // showing the thread follows it live
      type: "turn-started"
    })
  | (Common & {
      type: "turn-finished"
      preview: string
      ok: boolean
      // The model the turn started on, as provider/model
      model?: string
      error?: string
      durationMs: number
    })
  | (Common & {
      // The agent handed over its screen, wants a payment approved, or
      // needs a detail only the person has
      type: "takeover" | "payment" | "secret"
      reason: string
    })
  | {
      // An issue was created, changed or removed (by the person or a
      // model): open Issues tabs refresh; it is never an OS notification
      type: "issues-changed"
      issueId?: string
      identifier?: string
      action: "created" | "updated" | "deleted"
      via: "web" | "telegram"
    }
  | {
      // An orchestrator worker accepted a batch of events: an open session
      // view refetches it; it never refreshes the page or notifies
      type: "worker-updated"
      workerId: string
      threadId: string
      status: "working" | "finished" | "failed"
    }
  | {
      // Background learning saved or updated a memory: open Memory panels and
      // the active thread refresh; never a sound, toast or OS notification
      type: "memory-saved"
      threadId: string
      agentId: string
      memoryId: string
      via: "web" | "telegram"
    }
  | {
      // Live agy workflow/subagent activity changed: open Activity panels
      // refresh immediately; never refreshes the page or notifies
      type: "session-activity"
      threadId: string
      agentId: string
    }

type Listener = (event: XirynEvent) => void

const globalForEvents = globalThis as unknown as { __xirynEvents?: Set<Listener> }
const listeners = (globalForEvents.__xirynEvents ??= new Set())

export function emit(event: XirynEvent) {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (error) {
      console.error("[xiryn] event listener failed:", error)
    }
  }
  // Every open Xiryn tab listens; with none open, the operating system
  // shows it instead (Telegram turns are already on the person's phone)
  if (
    listeners.size === 0 &&
    event.type !== "issues-changed" &&
    event.type !== "worker-updated" &&
    event.type !== "memory-saved" &&
    event.type !== "session-activity" &&
    event.via !== "telegram"
  )
    desktopNotice(event)
}

function desktopNotice(
  event: Exclude<
    XirynEvent,
    {
      type: "issues-changed" | "worker-updated" | "memory-saved" | "session-activity"
    }
  >
) {
  switch (event.type) {
    case "turn-finished":
      return notifyDesktop(
        event.ok ? `${event.name} finished` : `${event.name} stopped`,
        event.ok ? event.preview || "Done." : (event.error ?? "Something went wrong.")
      )
    case "takeover":
      return notifyDesktop(`${event.name} needs you at the screen`, event.reason)
    case "payment":
      return notifyDesktop(`${event.name} wants to make a payment`, event.reason)
    case "secret":
      return notifyDesktop(`${event.name} needs a detail from you`, event.reason)
  }
}

export function subscribe(listener: Listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// A reply's Markdown as one clean line of text for a notification
// A task block (```ghost-task, ```ghost-issue or ```ghost-task-created) as
// one readable line, so raw JSON never reaches previews or notifications
const GHOST_TASK_PREVIEW_RE =
  /```[ \t]*ghost-(?:task-created|task|issue)[ \t]*\r?\n([\s\S]*?)```/gi

function taskBlockSummary(json: string) {
  try {
    const parsed: unknown = JSON.parse(json)
    const tasks = (Array.isArray(parsed) ? parsed : [parsed]).filter(
      (task): task is { title: string; identifier?: unknown } =>
        typeof task === "object" &&
        task !== null &&
        typeof (task as { title?: unknown }).title === "string" &&
        (task as { title: string }).title.trim() !== ""
    )
    if (tasks.length === 0) return " "
    if (tasks.length === 1) {
      const { identifier, title } = tasks[0]
      return ` Added task ${typeof identifier === "string" && identifier ? `${identifier}: ` : ""}${title.trim()} `
    }
    return ` Added ${tasks.length} tasks: ${tasks.map((task) => task.title.trim()).join(", ")} `
  } catch {
    return " "
  }
}

export function previewText(markdown: string, max = 240) {
  const text = markdown
    .replace(GHOST_TASK_PREVIEW_RE, (_, json: string) => taskBlockSummary(json))
    .replace(/```[\s\S]*?```/g, " ")
    // A table's header row and the rule under it
    .replace(/^[ \t]*\|.*\|[ \t]*\r?\n[ \t]*\|?[ \t]*:?-{3,}.*$/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|~~|`/g, "")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, "$1$2")
    .replace(
      /^[ \t]*\|(.*)\|[ \t]*$/gm,
      (_, row: string) =>
        `${row
          .split("|")
          .map((cell) => cell.trim())
          .filter(Boolean)
          .join(" · ")};`
    )
    .replace(/\s+/g, " ")
    .trim()
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text
}

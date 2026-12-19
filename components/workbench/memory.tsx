"use client"

import * as React from "react"
import Link from "next/link"
import { format, formatDistanceToNowStrict } from "date-fns"
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"

import {
  addMemory,
  addSharedMemory,
  deleteMemory,
  deleteSharedMemory,
  listMemories,
  listSharedMemory,
  restoreMemory,
  updateMemory,
} from "@/actions/memory"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useNotifications } from "@/components/workspace/notifier"
import { memoryInputSchema, type MemoryOrigin, type MemoryScope } from "@/db/schema"
import { cn } from "@/lib/utils"

/* ───────────────────────────── types ────────────────────────────── */

export type MemoryPanelItem = {
  id: string
  agentId: string | null
  scope: MemoryScope
  content: string
  origin: MemoryOrigin
  sourceMessageId: string | null
  sourceThreadId: string | null
  sourceAgentId: string | null
  createdAt: Date | string
}

export type MemorySourceDisplay =
  | { kind: "chat"; label: string; href: string | null }
  | { kind: "owner"; label: "added by you" }
  | null

export const UNDO_TOAST_TIMEOUT_MS = 5_000
export const MEMORY_HIGHLIGHT_MS = 2_200
export const OPEN_MEMORY_EVENT = "ghost:open-memory"
export type OpenMemoryDetail = { memoryId: string }

let pendingFocusMemoryId: string | null = null

export function setPendingMemoryFocus(memoryId: string) {
  pendingFocusMemoryId = memoryId
}

export function consumePendingMemoryFocus(): string | null {
  const id = pendingFocusMemoryId
  pendingFocusMemoryId = null
  return id
}

export function openMemoryInPanel(memoryId: string) {
  setPendingMemoryFocus(memoryId)
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<OpenMemoryDetail>(OPEN_MEMORY_EVENT, {
        detail: { memoryId },
      })
    )
  }
}

export function escapeCssAttrValue(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&")
}

/* ─────────────────────────── pure helpers ───────────────────────── */

export function sortMemoriesNewestFirst<T extends Pick<MemoryPanelItem, "createdAt">>(
  items: readonly T[]
): T[] {
  return [...items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  )
}

export function groupMemories(items: readonly MemoryPanelItem[]): {
  bot: MemoryPanelItem[]
  shared: MemoryPanelItem[]
} {
  const bot: MemoryPanelItem[] = []
  const shared: MemoryPanelItem[] = []
  for (const item of items) {
    if (item.scope === "shared") shared.push(item)
    else bot.push(item)
  }
  return {
    bot: sortMemoriesNewestFirst(bot),
    shared: sortMemoriesNewestFirst(shared),
  }
}

export function memorySourceHref(
  item: Pick<
    MemoryPanelItem,
    "agentId" | "sourceMessageId" | "sourceThreadId" | "sourceAgentId"
  >
): string | null {
  if (!item.sourceMessageId || !item.sourceThreadId) return null
  const targetAgentId = item.sourceAgentId ?? item.agentId
  if (!targetAgentId) return null
  return `/a/${encodeURIComponent(targetAgentId)}/${encodeURIComponent(item.sourceThreadId)}?message=${encodeURIComponent(item.sourceMessageId)}`
}

export function memorySourceLabel(
  item: Pick<
    MemoryPanelItem,
    | "agentId"
    | "origin"
    | "sourceMessageId"
    | "sourceThreadId"
    | "sourceAgentId"
    | "createdAt"
  >
): MemorySourceDisplay {
  if (item.sourceMessageId) {
    const date = new Date(item.createdAt)
    const label = Number.isNaN(date.getTime())
      ? "from chat"
      : `from chat, ${format(date, "MMM d")}`
    return {
      kind: "chat",
      label,
      href: memorySourceHref(item),
    }
  }
  if (item.origin === "owner") {
    return { kind: "owner", label: "added by you" }
  }
  return null
}

export function formatMemoryAge(
  createdAt: Date | string,
  now: Date = new Date()
): string {
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) return ""
  if (Math.abs(now.getTime() - date.getTime()) < 30_000) return "just now"
  return formatDistanceToNowStrict(date, { addSuffix: true })
}

export function validateMemoryContent(
  content: string
): { ok: true; content: string } | { ok: false; error: string } {
  const parsed = memoryInputSchema.safeParse({ content })
  if (parsed.success) return { ok: true, content: parsed.data.content }
  return {
    ok: false,
    error: parsed.error.issues[0]?.message ?? "Write something to remember.",
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function upsertNewestFirst(
  list: readonly MemoryPanelItem[],
  item: MemoryPanelItem
): MemoryPanelItem[] {
  const without = list.filter((entry) => entry.id !== item.id)
  return sortMemoriesNewestFirst([item, ...without])
}

/* ──────────────────────────── component ─────────────────────────── */

export const MemoryPanel = React.memo(function MemoryPanel({
  agentId,
  refreshKey = 0,
}: {
  agentId: string
  refreshKey?: number
}) {
  const [botNotes, setBotNotes] = React.useState<MemoryPanelItem[] | null>(null)
  const [sharedNotes, setSharedNotes] = React.useState<MemoryPanelItem[] | null>(null)
  const [draft, setDraft] = React.useState("")
  const [draftScope, setDraftScope] = React.useState<MemoryScope>("bot")
  const [draftError, setDraftError] = React.useState<string | null>(null)
  const [adding, setAdding] = React.useState(false)

  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [editDraft, setEditDraft] = React.useState("")
  const [editError, setEditError] = React.useState<string | null>(null)
  const cancellingRef = React.useRef(false)
  const panelRef = React.useRef<HTMLDivElement>(null)
  const [reloadTick, setReloadTick] = React.useState(0)
  const [focusTargetId, setFocusTargetId] = React.useState<string | null>(() =>
    consumePendingMemoryFocus()
  )
  const [highlightedId, setHighlightedId] = React.useState<string | null>(null)
  const highlightTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const { listen } = useNotifications()

  React.useEffect(
    () => () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    },
    []
  )

  React.useEffect(() => {
    const onOpenMemory = (event: Event) => {
      const memoryId = (event as CustomEvent<OpenMemoryDetail>).detail?.memoryId
      if (!memoryId) return
      consumePendingMemoryFocus()
      setFocusTargetId(memoryId)
      setReloadTick((tick) => tick + 1)
    }
    window.addEventListener(OPEN_MEMORY_EVENT, onOpenMemory)
    return () => window.removeEventListener(OPEN_MEMORY_EVENT, onOpenMemory)
  }, [])

  React.useEffect(
    () =>
      listen((event) => {
        if (event.type === "memory-saved" && event.agentId === agentId) {
          setReloadTick((tick) => tick + 1)
        }
      }),
    [listen, agentId]
  )

  React.useEffect(() => {
    let live = true
    Promise.all([listMemories(agentId), listSharedMemory()])
      .then(([bot, shared]) => {
        if (!live) return
        setEditingId(null)
        setEditError(null)
        setBotNotes(sortMemoriesNewestFirst(bot))
        setSharedNotes(sortMemoriesNewestFirst(shared))
      })
      .catch((error) => {
        if (!live) return
        toast.add({
          type: "error",
          title: "Couldn't load memories",
          description: errorMessage(error),
        })
      })
    return () => {
      live = false
    }
  }, [agentId, refreshKey, reloadTick])

  React.useEffect(() => {
    if (!focusTargetId || botNotes === null || sharedNotes === null) return
    const exists =
      botNotes.some((item) => item.id === focusTargetId) ||
      sharedNotes.some((item) => item.id === focusTargetId)
    if (!exists) return
    const targetId = focusTargetId
    const frame = requestAnimationFrame(() => {
      const root = panelRef.current ?? document
      const selector = `[data-memory-id="${escapeCssAttrValue(targetId)}"]`
      const el = root.querySelector<HTMLElement>(selector)
      if (!el) return
      el.scrollIntoView({ behavior: "smooth", block: "center" })
      setFocusTargetId(null)
      setHighlightedId(targetId)
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedId((current) => (current === targetId ? null : current))
      }, MEMORY_HIGHLIGHT_MS)
    })
    return () => cancelAnimationFrame(frame)
  }, [focusTargetId, botNotes, sharedNotes])

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault()
    const check = validateMemoryContent(draft)
    if (!check.ok) {
      setDraftError(check.error)
      return
    }
    setDraftError(null)
    setAdding(true)
    const prevBot = botNotes
    const prevShared = sharedNotes
    try {
      if (draftScope === "bot") {
        const rows = await addMemory(agentId, check.content)
        setBotNotes(sortMemoriesNewestFirst(rows))
      } else {
        const rows = await addSharedMemory(check.content)
        setSharedNotes(sortMemoriesNewestFirst(rows))
      }
      setDraft("")
    } catch (error) {
      setBotNotes(prevBot)
      setSharedNotes(prevShared)
      toast.add({
        type: "error",
        title: "Couldn't save memory",
        description: errorMessage(error),
      })
    } finally {
      setAdding(false)
    }
  }

  const startEdit = (note: MemoryPanelItem) => {
    cancellingRef.current = false
    setEditingId(note.id)
    setEditDraft(note.content)
    setEditError(null)
  }

  const cancelEdit = () => {
    cancellingRef.current = true
    setEditingId(null)
    setEditDraft("")
    setEditError(null)
  }

  const commitEdit = async (note: MemoryPanelItem) => {
    if (cancellingRef.current) {
      cancellingRef.current = false
      return
    }
    const check = validateMemoryContent(editDraft)
    if (!check.ok) {
      setEditError(check.error)
      return
    }
    setEditError(null)
    setEditingId(null)
    if (check.content === note.content) return

    const prevBot = botNotes
    const prevShared = sharedNotes
    const applyUpdate = (list: MemoryPanelItem[] | null) =>
      list
        ? list.map((entry) =>
            entry.id === note.id ? { ...entry, content: check.content } : entry
          )
        : list

    if (note.scope === "bot") setBotNotes(applyUpdate)
    else setSharedNotes(applyUpdate)

    try {
      const updated = await updateMemory(note.id, check.content)
      if (updated) {
        const syncRow = (list: MemoryPanelItem[] | null) =>
          list ? list.map((entry) => (entry.id === updated.id ? updated : entry)) : list
        if (note.scope === "bot") setBotNotes(syncRow)
        else setSharedNotes(syncRow)
      }
    } catch (error) {
      setBotNotes(prevBot)
      setSharedNotes(prevShared)
      toast.add({
        type: "error",
        title: "Couldn't update memory",
        description: errorMessage(error),
      })
    }
  }

  const handleRestore = async (note: MemoryPanelItem) => {
    const prevBot = botNotes
    const prevShared = sharedNotes
    if (note.scope === "bot") {
      setBotNotes((list) => upsertNewestFirst(list ?? [], note))
    } else {
      setSharedNotes((list) => upsertNewestFirst(list ?? [], note))
    }
    try {
      const restored = await restoreMemory({
        id: note.id,
        agentId: note.agentId,
        scope: note.scope,
        content: note.content,
        createdAt: note.createdAt,
        origin: note.origin,
        sourceMessageId: note.sourceMessageId,
      })
      if (restored) {
        if (restored.scope === "bot") {
          setBotNotes((list) => upsertNewestFirst(list ?? [], restored))
        } else {
          setSharedNotes((list) => upsertNewestFirst(list ?? [], restored))
        }
      }
    } catch (error) {
      setBotNotes(prevBot)
      setSharedNotes(prevShared)
      toast.add({
        type: "error",
        title: "Couldn't restore memory",
        description: errorMessage(error),
      })
    }
  }

  const handleDelete = async (note: MemoryPanelItem) => {
    if (editingId === note.id) cancelEdit()
    const prevBot = botNotes
    const prevShared = sharedNotes
    if (note.scope === "bot") {
      setBotNotes((list) => (list ? list.filter((entry) => entry.id !== note.id) : list))
    } else {
      setSharedNotes((list) =>
        list ? list.filter((entry) => entry.id !== note.id) : list
      )
    }

    try {
      if (note.scope === "bot") {
        const rows = await deleteMemory(agentId, note.id)
        setBotNotes(sortMemoriesNewestFirst(rows))
      } else {
        const rows = await deleteSharedMemory(note.id)
        setSharedNotes(sortMemoriesNewestFirst(rows))
      }
    } catch (error) {
      setBotNotes(prevBot)
      setSharedNotes(prevShared)
      toast.add({
        type: "error",
        title: "Couldn't delete memory",
        description: errorMessage(error),
      })
      return
    }

    const toastId = toast.add({
      title: "Memory deleted",
      timeout: UNDO_TOAST_TIMEOUT_MS,
      actionProps: {
        children: "Undo",
        onClick: () => {
          toast.close(toastId)
          void handleRestore(note)
        },
      },
    })
  }

  const loading = botNotes === null || sharedNotes === null

  return (
    <div
      ref={panelRef}
      data-testid="memory-panel"
      className="flex h-full min-h-0 flex-col overflow-hidden"
    >
      <form
        onSubmit={(event) => void handleAdd(event)}
        className="flex shrink-0 flex-col gap-2 border-b border-[var(--line)] p-3"
      >
        <div className="flex gap-1.5">
          <input
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value)
              if (draftError) setDraftError(null)
            }}
            placeholder="Remember something…"
            aria-label="Remember something"
            data-testid="memory-add-input"
            className="h-8 min-w-0 flex-1 rounded-md border border-[var(--line)] bg-transparent px-2.5 text-[12.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] focus-visible:border-ring"
          />
          <Button
            type="submit"
            size="icon-sm"
            variant="outline"
            disabled={adding}
            aria-label="Add memory"
            data-testid="memory-add-submit"
          >
            {adding ? <Spinner /> : <PlusIcon className="size-3.5" />}
          </Button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Memory scope"
            className="inline-flex rounded-md border border-[var(--line)] p-0.5 text-[11px]"
          >
            {(
              [
                { id: "bot", label: "This bot" },
                { id: "shared", label: "All bots" },
              ] as const
            ).map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={draftScope === option.id}
                data-testid={`memory-scope-${option.id}`}
                onClick={() => setDraftScope(option.id)}
                className={cn(
                  "rounded-[4px] px-2 py-0.5 transition-colors",
                  draftScope === option.id
                    ? "bg-[var(--fill-strong)] font-medium text-[var(--ink)]"
                    : "text-[var(--ink-faint)] hover:text-[var(--ink)]"
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-[var(--ink-faint)]">Saved locally</span>
        </div>

        {draftError && (
          <p
            role="alert"
            data-testid="memory-add-error"
            className="text-[11.5px] text-destructive"
          >
            {draftError}
          </p>
        )}
      </form>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="grid place-items-center p-6">
            <Spinner className="text-muted-foreground" />
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-[var(--line)]">
            <MemoryGroup
              title="This bot"
              testId="memory-group-bot"
              emptyText="Nothing remembered for this bot yet."
              items={botNotes}
              highlightedId={highlightedId}
              editingId={editingId}
              editDraft={editDraft}
              editError={editError}
              onEditDraftChange={(value) => {
                setEditDraft(value)
                if (editError) setEditError(null)
              }}
              onStartEdit={startEdit}
              onCancelEdit={cancelEdit}
              onCommitEdit={(note) => void commitEdit(note)}
              onDelete={(note) => void handleDelete(note)}
            />
            <MemoryGroup
              title="All bots"
              testId="memory-group-shared"
              emptyText="No shared memories yet."
              items={sharedNotes}
              highlightedId={highlightedId}
              editingId={editingId}
              editDraft={editDraft}
              editError={editError}
              onEditDraftChange={(value) => {
                setEditDraft(value)
                if (editError) setEditError(null)
              }}
              onStartEdit={startEdit}
              onCancelEdit={cancelEdit}
              onCommitEdit={(note) => void commitEdit(note)}
              onDelete={(note) => void handleDelete(note)}
            />
          </div>
        )}
      </div>
    </div>
  )
})

function MemoryGroup({
  title,
  testId,
  emptyText,
  items,
  highlightedId,
  editingId,
  editDraft,
  editError,
  onEditDraftChange,
  onStartEdit,
  onCancelEdit,
  onCommitEdit,
  onDelete,
}: {
  title: string
  testId: string
  emptyText: string
  items: readonly MemoryPanelItem[]
  highlightedId: string | null
  editingId: string | null
  editDraft: string
  editError: string | null
  onEditDraftChange: (value: string) => void
  onStartEdit: (note: MemoryPanelItem) => void
  onCancelEdit: () => void
  onCommitEdit: (note: MemoryPanelItem) => void
  onDelete: (note: MemoryPanelItem) => void
}) {
  return (
    <section aria-label={title} data-testid={testId} className="flex flex-col">
      <div className="flex items-center justify-between px-3 pt-3 pb-1.5">
        <h3 className="text-[11px] font-medium tracking-wide text-[var(--ink-faint)] uppercase">
          {title}
        </h3>
        <span className="font-mono text-[10.5px] text-[var(--ink-faint)]">
          {items.length}
        </span>
      </div>

      {items.length === 0 ? (
        <p className="px-3 pb-3 text-[12px] text-[var(--ink-faint)]">{emptyText}</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((note) => {
            const isEditing = editingId === note.id
            const source = memorySourceLabel(note)
            const age = formatMemoryAge(note.createdAt)

            return (
              <li
                key={note.id}
                data-testid="memory-item"
                data-memory-id={note.id}
                data-highlighted={highlightedId === note.id ? "true" : undefined}
                className={cn(
                  "group/note flex flex-col gap-1 px-3 py-2 transition-colors duration-700 hover:bg-[var(--fill)]",
                  highlightedId === note.id &&
                    "bg-rigel/15 ring-1 ring-rigel/40 ring-inset"
                )}
              >
                {isEditing ? (
                  <div className="flex flex-col gap-1">
                    <textarea
                      autoFocus
                      rows={3}
                      value={editDraft}
                      aria-label="Edit memory"
                      data-testid="memory-edit-input"
                      onChange={(event) => onEditDraftChange(event.target.value)}
                      onBlur={() => onCommitEdit(note)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.preventDefault()
                          onCancelEdit()
                        } else if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault()
                          onCommitEdit(note)
                        }
                      }}
                      className="w-full resize-none rounded-md border border-ring bg-transparent px-2 py-1.5 text-[12.5px] leading-snug text-[var(--ink)] outline-none"
                    />
                    {editError && (
                      <p
                        role="alert"
                        data-testid="memory-edit-error"
                        className="text-[11.5px] text-destructive"
                      >
                        {editError}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex items-start gap-2">
                    <div
                      onClick={() => onStartEdit(note)}
                      className="flex min-w-0 flex-1 cursor-text flex-col gap-1"
                    >
                      <p
                        data-testid="memory-content"
                        className="text-[12.5px] leading-snug break-words whitespace-pre-wrap text-[var(--ink)]"
                      >
                        {note.content}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--ink-faint)]">
                        {age && <span>{age}</span>}
                        {age && source && <span aria-hidden="true">·</span>}
                        {source?.kind === "chat" &&
                          (source.href ? (
                            <Link
                              href={source.href}
                              onClick={(event) => event.stopPropagation()}
                              data-testid="memory-source-link"
                              className="text-rigel hover:underline"
                            >
                              {source.label}
                            </Link>
                          ) : (
                            <span data-testid="memory-source-chat">{source.label}</span>
                          ))}
                        {source?.kind === "owner" && (
                          <span data-testid="memory-source-owner">{source.label}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/note:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        aria-label="Edit memory"
                        title="Edit memory"
                        data-testid="memory-edit"
                        onClick={(event) => {
                          event.stopPropagation()
                          onStartEdit(note)
                        }}
                        className="grid size-6 place-items-center rounded-sm text-[var(--ink-faint)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                      >
                        <PencilIcon className="size-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete memory"
                        title="Delete memory"
                        data-testid="memory-delete"
                        onClick={(event) => {
                          event.stopPropagation()
                          onDelete(note)
                        }}
                        className="grid size-6 place-items-center rounded-sm text-[var(--ink-faint)] hover:bg-[var(--fill-strong)] hover:text-destructive"
                      >
                        <Trash2Icon className="size-3" />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

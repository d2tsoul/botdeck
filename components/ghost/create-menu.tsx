"use client"

import * as React from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import {
  BotIcon,
  ImageIcon,
  ListTodoIcon,
  PaperclipIcon,
  PlusIcon,
  type LucideIcon,
} from "lucide-react"

// Ghost Create pill (docs/ghost-library.md, Part 1 "Composer" + Part 4 "Create menu"):
// 38px #272729 full pill that opens a menu upward, over the chat.

export type CreateActionId = "attach" | "generate" | "issue" | "worker"

export const CREATE_MENU_ACTIONS: ReadonlyArray<{
  id: CreateActionId
  label: string
  icon: LucideIcon
}> = [
  { id: "attach", label: "Attach file", icon: PaperclipIcon },
  { id: "generate", label: "Generate picture", icon: ImageIcon },
  { id: "issue", label: "New issue", icon: ListTodoIcon },
  { id: "worker", label: "Spawn worker", icon: BotIcon },
]

export function CreateMenu({
  onSelect,
  disabled,
}: {
  onSelect: (action: CreateActionId) => void
  disabled?: boolean
}) {
  const reduce = Boolean(useReducedMotion())
  const [open, setOpen] = React.useState(false)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const menuId = React.useId()

  React.useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", onPointer)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", onPointer)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <AnimatePresence>
        {open && (
          <motion.div
            id={menuId}
            role="menu"
            aria-label="Create"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 520, damping: 34 }}
            style={{ transformOrigin: "bottom right" }}
            className="absolute right-0 bottom-[calc(100%+8px)] z-50 flex w-52 flex-col gap-0.5 rounded-[16px] bg-[var(--raised)] p-1.5 shadow-[0_0_0_1px_#2B2B2E,0_12px_32px_rgba(0,0,0,0.5)]"
          >
            {CREATE_MENU_ACTIONS.map(({ id, label, icon: Icon }, index) => (
              <motion.button
                key={id}
                type="button"
                role="menuitem"
                initial={reduce ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reduce ? 0 : 0.03 * index, duration: 0.18 }}
                onClick={() => {
                  setOpen(false)
                  onSelect(id)
                }}
                className="flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--ink)] transition-colors hover:bg-[var(--fill)] focus-visible:outline-2 focus-visible:outline-[var(--ink)] active:bg-[var(--fill-strong)]"
              >
                <Icon aria-hidden className="size-4 text-[var(--ink-icon)]" />
                {label}
              </motion.button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      <motion.button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        whileTap={reduce ? undefined : { scale: 0.96 }}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-[38px] items-center gap-1.5 rounded-full bg-[#272729] pr-4 pl-3 text-[13px] text-[var(--ink)] transition-colors hover:bg-[var(--fill-active)] active:bg-[#3D3D3F] disabled:cursor-default disabled:opacity-40 aria-expanded:bg-[#3D3D3F]"
      >
        <motion.span
          aria-hidden
          animate={{ rotate: open ? 45 : 0 }}
          transition={{ type: "spring", stiffness: 500, damping: 30 }}
          className="grid place-items-center"
        >
          <PlusIcon className="size-4" strokeWidth={2} />
        </motion.span>
        Create
      </motion.button>
    </div>
  )
}

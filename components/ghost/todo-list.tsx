"use client"

import * as React from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"

// Ghost TodoList (docs/ghost-library.md, Part 1 "TodoList" + Part 4 "Checklist"),
// recoloured to Ghost tokens. Read-only: rows are list items, never buttons.

export type TodoState = "done" | "doing" | "todo"
export type TodoStep = { id: string; label: string; state: TodoState }

export function todoSummary(steps: readonly Pick<TodoStep, "state">[]): string {
  const done = steps.filter((step) => step.state === "done").length
  return `${done} of ${steps.length} done`
}

const EASE = [0.22, 1, 0.36, 1] as const

function Mark({ state, reduce }: { state: TodoState; reduce: boolean }) {
  if (state === "done") {
    return (
      <motion.span
        aria-hidden="true"
        initial={reduce ? false : { scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.25, ease: EASE }}
        className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[var(--fill-active)]"
      >
        <svg viewBox="0 0 24 24" className="size-3" fill="none">
          <motion.path
            d="M6 12.4 10.3 16.7 18 7.6"
            stroke="var(--ink-faint)"
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduce ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.3, ease: EASE, delay: 0.05 }}
          />
        </svg>
      </motion.span>
    )
  }
  if (state === "doing") {
    return (
      <motion.svg
        aria-hidden="true"
        viewBox="0 0 18 18"
        className="size-[18px] shrink-0"
        fill="none"
        animate={reduce ? undefined : { rotate: 360 }}
        transition={{ duration: 1, ease: "linear", repeat: Infinity }}
      >
        <circle cx="9" cy="9" r="6.5" stroke="var(--ring)" strokeWidth={2} />
        <path
          d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5"
          stroke="var(--ink)"
          strokeWidth={2}
          strokeLinecap="round"
        />
      </motion.svg>
    )
  }
  return (
    <span
      aria-hidden="true"
      className="size-[18px] shrink-0 rounded-full border-2 border-[#3D3D3F]"
    />
  )
}

export function TodoList({
  steps,
  title = "To-do",
  className,
}: {
  steps: readonly TodoStep[]
  title?: string
  className?: string
}) {
  const reduce = Boolean(useReducedMotion())
  if (steps.length === 0) return null

  return (
    <section
      aria-label="To-do list"
      className={[
        "w-[360px] max-w-full font-[Helvetica_Neue,Helvetica,Arial,sans-serif]",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-center justify-between gap-3 pb-2 text-[12px] text-[var(--ink-muted)]">
        <span className="font-medium text-[var(--ink)]">{title}</span>
        <span className="tabular-nums">{todoSummary(steps)}</span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        <AnimatePresence initial={false}>
          {steps.map((step) => (
            <motion.li
              key={step.id}
              layout={!reduce}
              data-state={step.state}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.25, ease: EASE }}
              className="flex items-center gap-2.5 text-[length:var(--message-text)] leading-[var(--message-leading)]"
            >
              <Mark state={step.state} reduce={reduce} />
              <span
                className={
                  step.state === "done"
                    ? "text-[#8F8F91] line-through"
                    : "text-[var(--ink)]"
                }
              >
                {step.label}
              </span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  )
}

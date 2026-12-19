"use client"

import * as React from "react"
import { XIcon } from "lucide-react"

import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useWorkspace } from "@/components/workspace/context"
import { cn } from "@/lib/utils"

// Plans (docs/ghost-library.md, Part 2 "Plans (pricing modal)"). Prices and
// feature lines are the design's placeholders.

export const PLANS_SCRIM = "rgba(0, 0, 0, 0.6)"

export type Billing = "monthly" | "yearly"
export const YEARLY_DISCOUNT = 0.2

export const PLANS = [
  {
    id: "free",
    name: "Free",
    monthly: 0,
    unit: "per month",
    blurb: "One bot, to try Ghost out.",
    cta: "Current plan",
    features: ["1 bot", "20 messages a day", "200K context", "Threads kept for 7 days"],
  },
  {
    id: "pro",
    name: "Pro",
    monthly: 20,
    unit: "per month",
    blurb: "Every bot, with workers, pictures and voice.",
    cta: "Upgrade to Pro",
    featured: true,
    features: [
      "Unlimited bots and messages",
      "3 workers at a time",
      "Picture generation",
      "Voice and dictation",
    ],
  },
  {
    id: "team",
    name: "Team",
    monthly: 40,
    unit: "per person, per month",
    blurb: "Shared bots and issues for a whole team.",
    cta: "Upgrade to Team",
    features: [
      "Everything in Pro",
      "Shared bots and issues",
      "Admin and billing controls",
    ],
  },
] as const

export type Plan = (typeof PLANS)[number]

// Monthly price shown on a card; yearly billing takes 20% off, rounded to cents
export function planPrice(monthly: number, billing: Billing): number {
  if (billing === "monthly") return monthly
  return Math.round(monthly * (1 - YEARLY_DISCOUNT) * 100) / 100
}

export function formatPrice(value: number): string {
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`
}

function Tick() {
  return (
    <svg
      aria-hidden
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="mt-px flex-none text-muted-foreground"
    >
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  )
}

function PlanCard({ plan, billing }: { plan: Plan; billing: Billing }) {
  const featured = "featured" in plan && plan.featured
  const current = plan.id === "free"
  return (
    <section
      aria-label={`${plan.name} plan`}
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-4 rounded-2xl border border-border p-5",
        featured ? "bg-muted" : "bg-card"
      )}
    >
      <div className="flex h-[22px] items-center justify-between">
        <h3 className="m-0 text-[15px] font-medium text-foreground">{plan.name}</h3>
        {featured && (
          <span className="flex h-[22px] items-center rounded-full bg-secondary px-2 text-[11px] leading-none font-medium text-secondary-foreground">
            Most popular
          </span>
        )}
      </div>
      <p className="m-0 flex items-baseline gap-1.5">
        <span
          data-slot="plan-price"
          className="text-[30px] leading-8 font-medium tracking-[-0.03em] tabular-nums"
        >
          {formatPrice(planPrice(plan.monthly, billing))}
        </span>
        <span className="text-[13px] text-muted-foreground">{plan.unit}</span>
      </p>
      <p className="m-0 min-h-9 text-muted-foreground">{plan.blurb}</p>
      <button
        type="button"
        disabled={current}
        aria-disabled={current}
        className={cn(
          "h-9 cursor-pointer rounded-full text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          current
            ? "cursor-default bg-muted text-muted-foreground"
            : featured
              ? "bg-primary font-medium text-primary-foreground hover:bg-primary/90"
              : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
        )}
      >
        {plan.cta}
      </button>
      <ul className="m-0 mt-1 flex list-none flex-col gap-2.5 p-0">
        {plan.features.map((feature) => (
          <li key={feature} className="flex items-start gap-2.5">
            <Tick />
            <span>{feature}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function PlansDialog() {
  const { dialog, closeDialog } = useWorkspace()
  const [billing, setBilling] = React.useState<Billing>("monthly")
  const open = dialog?.kind === "plans"

  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeDialog()}>
      <DialogContent
        showCloseButton={false}
        style={{ boxShadow: `0 0 0 100vmax ${PLANS_SCRIM}` }}
        className="max-h-[92svh] gap-6 overflow-y-auto rounded-2xl border border-border bg-card p-7 text-card-foreground shadow-xl ring-0 sm:max-w-[920px]"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <DialogTitle className="m-0 text-[20px] font-medium tracking-[-0.01em]">
              Choose a plan
            </DialogTitle>
            <p className="m-0 text-muted-foreground">Change or cancel at any time.</p>
          </div>
          <div className="flex items-center gap-3">
            <div
              role="group"
              aria-label="Billing"
              className="inline-flex gap-0.5 rounded-full bg-muted p-0.5"
            >
              {(["monthly", "yearly"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-current={billing === option ? "true" : undefined}
                  onClick={() => setBilling(option)}
                  className="h-7 cursor-pointer rounded-full px-3.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground aria-[current]:bg-background aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:shadow-xs"
                >
                  {option === "monthly" ? "Monthly" : "Yearly"}
                </button>
              ))}
            </div>
            <DialogClose
              aria-label="Close"
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-secondary text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <XIcon aria-hidden className="size-4" />
            </DialogClose>
          </div>
        </div>
        <div className="flex flex-col gap-3 md:flex-row">
          {PLANS.map((plan) => (
            <PlanCard key={plan.id} plan={plan} billing={billing} />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

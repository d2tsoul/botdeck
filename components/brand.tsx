import { cn } from "@/lib/utils"

export const BRAND_NAME = "Ghost"

// Ghost has no logo mark in the app chrome; this neutral tile is kept only for
// stray pages (404) that want a small square. No blue anywhere.
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden className={cn("size-6 shrink-0", className)}>
      <rect width="64" height="64" rx="16" fill="#222226" />
      <text
        x="32"
        y="42"
        textAnchor="middle"
        fontFamily='"Helvetica Neue", Helvetica, Arial, sans-serif'
        fontSize="30"
        fontWeight="500"
        fill="#F2F2F3"
      >
        G
      </text>
    </svg>
  )
}

// The plain "Ghost" wordmark: 15px, weight 500 (the Ghost "title" text style)
export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "text-[15px] leading-[21px] font-medium text-[var(--ink)]",
        className
      )}
    >
      {BRAND_NAME}
    </span>
  )
}

"use client"

import * as React from "react"
import { QuoteIcon } from "lucide-react"
import { useStickToBottomContext } from "use-stick-to-bottom"

import { addToChat } from "@/components/thread/composer"
import { normalizeQuote } from "@/lib/quote"

type FloatingQuote = {
  text: string
  left: number
  top: number
}

const VIEWPORT_MARGIN = 8
const SELECTION_GAP = 8
const BUTTON_HEIGHT = 32
const BUTTON_HALF_WIDTH = 64

function messageContainerOf(node: Node | null, root: HTMLElement): HTMLElement | null {
  if (!node) return null
  const element =
    node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  const messageEl = element?.closest<HTMLElement>("[data-message-id]") ?? null
  if (!messageEl || !root.contains(messageEl)) return null
  return messageEl
}

function readFloatingQuote(root: HTMLElement): FloatingQuote | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null

  const text = normalizeQuote(selection.toString())
  if (!text) return null

  const range = selection.getRangeAt(0)
  const startMessage = messageContainerOf(range.startContainer, root)
  const endMessage = messageContainerOf(range.endContainer, root)
  if (!startMessage || !endMessage || startMessage !== endMessage) return null

  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null

  const centerX = rect.left + rect.width / 2
  const minLeft = VIEWPORT_MARGIN + BUTTON_HALF_WIDTH
  const maxLeft = Math.max(
    minLeft,
    window.innerWidth - VIEWPORT_MARGIN - BUTTON_HALF_WIDTH
  )
  const left = Math.min(Math.max(centerX, minLeft), maxLeft)

  const aboveTop = rect.top - SELECTION_GAP - BUTTON_HEIGHT
  const maxTop = Math.max(
    VIEWPORT_MARGIN,
    window.innerHeight - VIEWPORT_MARGIN - BUTTON_HEIGHT
  )
  const top =
    aboveTop >= VIEWPORT_MARGIN
      ? Math.min(aboveTop, maxTop)
      : Math.min(Math.max(rect.bottom + SELECTION_GAP, VIEWPORT_MARGIN), maxTop)

  return { text, left, top }
}

export function AddToChat() {
  const { scrollRef } = useStickToBottomContext()
  const [floating, setFloating] = React.useState<FloatingQuote | null>(null)
  const buttonRef = React.useRef<HTMLButtonElement>(null)

  React.useEffect(() => {
    const sync = () => {
      const root = scrollRef.current
      if (!root) {
        setFloating(null)
        return
      }
      setFloating(readFloatingQuote(root))
    }

    const onPointerDown = (event: PointerEvent) => {
      if (buttonRef.current?.contains(event.target as Node)) return
      setFloating(null)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFloating(null)
    }

    const hide = () => setFloating(null)

    document.addEventListener("selectionchange", sync)
    document.addEventListener("mouseup", sync)
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    window.addEventListener("resize", hide, { passive: true })

    const scroller = scrollRef.current
    scroller?.addEventListener("scroll", hide, { passive: true })

    return () => {
      document.removeEventListener("selectionchange", sync)
      document.removeEventListener("mouseup", sync)
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("resize", hide)
      scroller?.removeEventListener("scroll", hide)
    }
  }, [scrollRef])

  if (!floating) return null

  const handleAdd = () => {
    const { text } = floating
    window.getSelection()?.removeAllRanges()
    setFloating(null)
    addToChat({ text })
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      data-testid="add-to-chat"
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={handleAdd}
      style={{
        left: floating.left,
        top: floating.top,
        transform: "translateX(-50%)",
      }}
      className="fixed z-50 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line)] bg-[#232327] px-3 text-[12.5px] font-medium whitespace-nowrap text-[#F2F2F3] shadow-lg transition-colors hover:bg-[#2C2C31] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]"
    >
      <QuoteIcon aria-hidden="true" className="size-3.5 text-[#9A9AA0]" />
      Add to chat
    </button>
  )
}

"use client"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { UIMessage } from "ai"
import { ArrowDownIcon, DownloadIcon } from "lucide-react"
import type { ComponentProps } from "react"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  type GetTargetScrollTop,
  StickToBottom,
  useStickToBottomContext,
} from "use-stick-to-bottom"

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect

const REAL_BOTTOM_OFFSET_PX = 70

export type AnchoredScrollTopOptions = {
  anchorTop: number
  replyTop: number
  viewportHeight: number
  gap?: number
}

export function anchoredScrollTop(
  target: number,
  { anchorTop, replyTop, viewportHeight, gap = 16 }: AnchoredScrollTopOptions
): number {
  const questionFits = replyTop - anchorTop + gap <= viewportHeight
  const cap = questionFits ? anchorTop - gap : replyTop - gap
  return Math.max(0, Math.min(target, cap))
}

function offsetTopRelativeTo(element: HTMLElement, container: HTMLElement): number {
  let top = 0
  let current: HTMLElement | null = element
  while (current && current !== container) {
    top += current.offsetTop
    current = current.offsetParent as HTMLElement | null
  }
  if (current === container) return top
  return (
    element.getBoundingClientRect().top -
    container.getBoundingClientRect().top +
    container.scrollTop
  )
}

type ConversationAnchorContextValue = {
  isBelowViewport: boolean
  releaseCap: () => void
}

const ConversationAnchorContext = createContext<ConversationAnchorContextValue | null>(
  null
)

function ConversationOverflowTracker({
  onChange,
}: {
  onChange: (below: boolean) => void
}) {
  const { scrollRef, contentRef } = useStickToBottomContext()

  useEffect(() => {
    const scrollEl = scrollRef.current
    const contentEl = contentRef.current
    if (!scrollEl || !contentEl) return

    const update = () => {
      const remaining = scrollEl.scrollHeight - scrollEl.clientHeight - scrollEl.scrollTop
      onChange(remaining > REAL_BOTTOM_OFFSET_PX)
    }

    update()
    scrollEl.addEventListener("scroll", update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(contentEl)
    observer.observe(scrollEl)
    return () => {
      scrollEl.removeEventListener("scroll", update)
      observer.disconnect()
    }
  }, [scrollRef, contentRef, onChange])

  return null
}

export type ConversationProps = ComponentProps<typeof StickToBottom> & {
  anchorSelector?: string
  replySelector?: string
  anchorGap?: number
  anchorKey?: string | null
}

export const Conversation = ({
  className,
  anchorSelector,
  replySelector,
  anchorGap = 16,
  anchorKey,
  targetScrollTop,
  children,
  ...props
}: ConversationProps) => {
  const effectiveAnchorKey = anchorKey === undefined ? "__default__" : anchorKey
  const anchorSelectorRef = useRef(anchorSelector)
  const replySelectorRef = useRef(replySelector)
  const anchorGapRef = useRef(anchorGap)
  const anchorKeyRef = useRef<string | null>(effectiveAnchorKey)
  const uncappedKeyRef = useRef<string | null>(null)
  const userTargetScrollTopRef = useRef<GetTargetScrollTop | undefined>(targetScrollTop)
  const [isBelowViewport, setIsBelowViewport] = useState(false)

  useIsomorphicLayoutEffect(() => {
    anchorSelectorRef.current = anchorSelector
    replySelectorRef.current = replySelector
    anchorGapRef.current = anchorGap
    anchorKeyRef.current = effectiveAnchorKey
    userTargetScrollTopRef.current = targetScrollTop
  }, [anchorSelector, replySelector, anchorGap, effectiveAnchorKey, targetScrollTop])

  const releaseCap = useCallback(() => {
    uncappedKeyRef.current = anchorKeyRef.current
  }, [])

  const resolvedTargetScrollTop = useCallback<GetTargetScrollTop>((target, elements) => {
    const baseTarget = userTargetScrollTopRef.current?.(target, elements) ?? target
    const selector = anchorSelectorRef.current
    const activeKey = anchorKeyRef.current
    if (!selector || !activeKey || uncappedKeyRef.current === activeKey) {
      return baseTarget
    }
    const { scrollElement, contentElement } = elements
    const anchorEl = contentElement.querySelector<HTMLElement>(selector)
    if (!anchorEl) return baseTarget
    const anchorTop = offsetTopRelativeTo(anchorEl, scrollElement)
    const replyEl = replySelectorRef.current
      ? contentElement.querySelector<HTMLElement>(replySelectorRef.current)
      : null
    const replyTop = replyEl
      ? offsetTopRelativeTo(replyEl, scrollElement)
      : anchorTop + anchorEl.offsetHeight
    return anchoredScrollTop(baseTarget, {
      anchorTop,
      replyTop,
      viewportHeight: scrollElement.clientHeight,
      gap: anchorGapRef.current,
    })
  }, [])

  const anchorContext = useMemo(
    () => ({ isBelowViewport, releaseCap }),
    [isBelowViewport, releaseCap]
  )

  return (
    <ConversationAnchorContext.Provider value={anchorContext}>
      <StickToBottom
        className={cn("relative flex-1 overflow-y-hidden", className)}
        initial="smooth"
        resize="smooth"
        role="log"
        targetScrollTop={resolvedTargetScrollTop}
        {...props}
      >
        {typeof children === "function" ? (
          children
        ) : (
          <>
            <ConversationOverflowTracker onChange={setIsBelowViewport} />
            {children}
          </>
        )}
      </StickToBottom>
    </ConversationAnchorContext.Provider>
  )
}

export type ConversationContentProps = ComponentProps<typeof StickToBottom.Content>

export const ConversationContent = ({
  className,
  ...props
}: ConversationContentProps) => (
  <StickToBottom.Content
    className={cn("flex flex-col gap-8 p-4", className)}
    {...props}
  />
)

export type ConversationEmptyStateProps = ComponentProps<"div"> & {
  title?: string
  description?: string
  icon?: React.ReactNode
}

export const ConversationEmptyState = ({
  className,
  title = "No messages yet",
  description = "Start a conversation to see messages here",
  icon,
  children,
  ...props
}: ConversationEmptyStateProps) => (
  <div
    className={cn(
      "flex size-full flex-col items-center justify-center gap-3 p-8 text-center",
      className
    )}
    {...props}
  >
    {children ?? (
      <>
        {icon && <div className="text-muted-foreground">{icon}</div>}
        <div className="space-y-1">
          <h3 className="text-sm font-medium">{title}</h3>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
      </>
    )}
  </div>
)

export type ConversationScrollButtonProps = ComponentProps<typeof Button>

export const ConversationScrollButton = ({
  className,
  onClick,
  ...props
}: ConversationScrollButtonProps) => {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext()
  const anchor = useContext(ConversationAnchorContext)

  const handleScrollToBottom = useCallback<
    NonNullable<ConversationScrollButtonProps["onClick"]>
  >(
    (event) => {
      anchor?.releaseCap()
      void scrollToBottom()
      onClick?.(event)
    },
    [anchor, onClick, scrollToBottom]
  )

  const show = !isAtBottom || (anchor?.isBelowViewport ?? false)

  return (
    show && (
      <Button
        className={cn(
          "absolute bottom-4 left-[50%] translate-x-[-50%] rounded-full dark:bg-background dark:hover:bg-muted",
          className
        )}
        onClick={handleScrollToBottom}
        size="icon"
        type="button"
        variant="outline"
        {...props}
      >
        <ArrowDownIcon className="size-4" />
      </Button>
    )
  )
}

const getMessageText = (message: UIMessage): string =>
  message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("")

export type ConversationDownloadProps = Omit<ComponentProps<typeof Button>, "onClick"> & {
  messages: UIMessage[]
  filename?: string
  formatMessage?: (message: UIMessage, index: number) => string
}

const defaultFormatMessage = (message: UIMessage): string => {
  const roleLabel = message.role.charAt(0).toUpperCase() + message.role.slice(1)
  return `**${roleLabel}:** ${getMessageText(message)}`
}

export const messagesToMarkdown = (
  messages: UIMessage[],
  formatMessage: (message: UIMessage, index: number) => string = defaultFormatMessage
): string => messages.map((msg, i) => formatMessage(msg, i)).join("\n\n")

export const ConversationDownload = ({
  messages,
  filename = "conversation.md",
  formatMessage = defaultFormatMessage,
  className,
  children,
  ...props
}: ConversationDownloadProps) => {
  const handleDownload = useCallback(() => {
    const markdown = messagesToMarkdown(messages, formatMessage)
    const blob = new Blob([markdown], { type: "text/markdown" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = filename
    document.body.append(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }, [messages, filename, formatMessage])

  return (
    <Button
      className={cn(
        "absolute top-4 right-4 rounded-full dark:bg-background dark:hover:bg-muted",
        className
      )}
      onClick={handleDownload}
      size="icon"
      type="button"
      variant="outline"
      {...props}
    >
      {children ?? <DownloadIcon className="size-4" />}
    </Button>
  )
}

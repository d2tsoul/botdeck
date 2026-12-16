"use client"

import { memo } from "react"

import { MessageResponse } from "@/components/ai-elements/message"
import { ghostMarkdownComponents } from "@/components/ghost/markdown-cards"
import { cn } from "@/lib/utils"

export const Markdown = memo(function Markdown({
  children,
  streaming,
  className,
}: {
  children: string
  streaming?: boolean
  className?: string
}) {
  return (
    <MessageResponse
      className={cn("prose-xiryn min-w-0", className)}
      components={ghostMarkdownComponents}
      controls={false}
      isAnimating={streaming}
      parseIncompleteMarkdown
    >
      {children}
    </MessageResponse>
  )
})

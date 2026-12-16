"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { createCodePlugin } from "@streamdown/code"
import { CheckIcon, CopyIcon, DownloadIcon, Maximize2Icon, XIcon } from "lucide-react"
import {
  extractTableDataFromElement,
  tableDataToCSV,
  tableDataToMarkdown,
  type Components,
} from "streamdown"

import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"

/* Ghost "A · Quiet" cards for Markdown tables and fenced code blocks.
   Streamdown's own table/code chrome is replaced by these components. */

const CARD_HEADER_CLASS = "flex h-9 items-center justify-between"
const CARD_LABEL_CLASS = "truncate text-[length:var(--message-text)] text-[#9A9AA0]"
export const CARD_ICON_BUTTON_CLASS =
  "flex size-7 items-center justify-center rounded-[8px] text-[#9A9AA0] transition-colors hover:bg-[#272729] hover:text-[#F2F2F3]"

export const TABLE_CARD_CLASS = "w-full max-w-[540px] text-[#F2F2F3]"
export const CODE_CARD_CLASS = "w-full max-w-full overflow-hidden text-[#F2F2F3]"
export const TABLE_CLASS =
  "w-full border-collapse text-[length:var(--message-text)] leading-[var(--message-leading)] tabular-nums"
export const TH_CLASS =
  "h-8 border-b border-[#2B2B2E] px-2 text-left text-[length:var(--message-text)] font-normal text-[#9A9AA0] first:pl-0 last:pr-0"
export const TD_CLASS =
  "h-10 border-b border-[#222226] px-2 text-[#F2F2F3] first:pl-0 last:pr-0 [tbody_tr:last-child_&]:border-b-0"
const MODAL_CLASS =
  "relative flex max-h-[85vh] w-full max-w-[880px] flex-col rounded-[24px] bg-[#141416] p-5 text-[#F2F2F3] shadow-[0_0_0_1px_#2B2B2E,0_12px_32px_rgba(0,0,0,0.5)]"

const COPY_FEEDBACK_MS = 1600

/* ───────────────────────── helpers ───────────────────────── */

// Numbers, currency, percentages and signed deltas: `$46,680.37`, `-0.6%`, `1,234`
const NUMERIC_CELL_RE =
  /^[+\-−]?\s*(?:[$€£¥₿]\s*)?[+\-−]?\d[\d,\s]*(?:\.\d+)?\s*(?:%|[kKmMbB]|bn)?$/

export function isNumericTableCell(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  return NUMERIC_CELL_RE.test(trimmed)
}

type HastNode = {
  type?: string
  tagName?: string
  value?: string
  children?: HastNode[]
  position?: { start?: { offset?: number } }
}

function hastText(node: HastNode | undefined): string {
  if (!node) return ""
  if (node.type === "text") return node.value ?? ""
  return (node.children ?? []).map(hastText).join("")
}

function hastRows(node: HastNode | undefined): HastNode[][] {
  const rows: HastNode[][] = []
  const walk = (n: HastNode) => {
    if (n.tagName === "tr") {
      rows.push(
        (n.children ?? []).filter((c) => c.tagName === "th" || c.tagName === "td")
      )
      return
    }
    for (const child of n.children ?? []) walk(child)
  }
  if (node) walk(node)
  return rows
}

const cellKey = (node: HastNode | undefined) => node?.position?.start?.offset

// Offsets of every header and body cell in a column whose body values are all numeric
export function numericCellOffsets(table: HastNode | undefined): Set<number> {
  const offsets = new Set<number>()
  const rows = hastRows(table)
  const body = rows.filter((row) => row.some((cell) => cell.tagName === "td"))
  if (body.length === 0) return offsets
  const columns = Math.max(...rows.map((row) => row.length))
  for (let col = 0; col < columns; col++) {
    const values = body.map((row) => hastText(row[col]).trim()).filter(Boolean)
    if (values.length === 0 || !values.every(isNumericTableCell)) continue
    for (const row of rows) {
      const key = cellKey(row[col])
      if (key !== undefined) offsets.add(key)
    }
  }
  return offsets
}

function reactText(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return ""
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(reactText).join("")
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return reactText(node.props.children)
  }
  return ""
}

function downloadText(content: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Writes to the clipboard; on failure shows an error toast and returns false. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) throw new Error("Clipboard unavailable")
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    toast.add({ type: "error", title: "Couldn't copy to the clipboard" })
    return false
  }
}

function useCopied() {
  const [copied, setCopied] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )
  const copy = React.useCallback(async (text: string) => {
    if (!text) return
    if (!(await writeClipboard(text))) return
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
  }, [])
  return [copied, copy] as const
}

/* ───────────────────────── shared chrome ───────────────────────── */

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={CARD_ICON_BUTTON_CLASS}
    >
      {children}
    </button>
  )
}

function CopyButton({ label, getText }: { label: string; getText: () => string }) {
  const [copied, copy] = useCopied()
  return (
    <IconButton label={label} onClick={() => void copy(getText())}>
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </IconButton>
  )
}

export function GhostCardModal({
  title,
  actions,
  onClose,
  children,
}: {
  title: string
  actions?: React.ReactNode
  onClose: () => void
  children: React.ReactNode
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={title} className={MODAL_CLASS}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <span className="truncate text-[length:var(--message-text)] text-[#9A9AA0]">
            {title}
          </span>
          <div className="flex items-center gap-1">
            {actions}
            <IconButton label="Close" onClick={onClose}>
              <XIcon className="size-4" />
            </IconButton>
          </div>
        </div>
        <div className="min-h-0 overflow-auto">{children}</div>
      </div>
    </div>,
    document.body
  )
}

/* ───────────────────────── table card ───────────────────────── */

const NumericCellsContext = React.createContext<Set<number> | null>(null)

function useAlignRight(
  node: HastNode | undefined,
  children: React.ReactNode,
  isBody: boolean
) {
  const numeric = React.useContext(NumericCellsContext)
  const key = cellKey(node)
  if (numeric && key !== undefined) return numeric.has(key)
  return isBody && isNumericTableCell(reactText(children))
}

type TableProps = React.ComponentProps<"table"> & { node?: unknown }

export function GhostTableCard({
  children,
  node,
  label = "Table",
}: TableProps & { label?: string }) {
  const tableRef = React.useRef<HTMLTableElement>(null)
  const [expanded, setExpanded] = React.useState(false)
  const numeric = React.useMemo(
    () => numericCellOffsets(node as HastNode | undefined),
    [node]
  )

  const tableData = () =>
    tableRef.current ? extractTableDataFromElement(tableRef.current) : null
  const markdown = () => {
    const data = tableData()
    return data ? tableDataToMarkdown(data) : ""
  }
  const downloadCsv = () => {
    const data = tableData()
    if (data) downloadText(tableDataToCSV(data), "table.csv", "text/csv;charset=utf-8")
  }
  const actions = (
    <>
      <CopyButton label="Copy table" getText={markdown} />
      <IconButton label="Download table" onClick={downloadCsv}>
        <DownloadIcon className="size-3.5" />
      </IconButton>
    </>
  )

  return (
    <NumericCellsContext.Provider value={numeric}>
      <section data-ghost-card="table" className={TABLE_CARD_CLASS}>
        <div className={CARD_HEADER_CLASS}>
          <span className={CARD_LABEL_CLASS}>{label}</span>
          <div className="flex items-center gap-0.5">
            {actions}
            <IconButton label="Expand table" onClick={() => setExpanded(true)}>
              <Maximize2Icon className="size-3.5" />
            </IconButton>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table ref={tableRef} className={TABLE_CLASS}>
            {children}
          </table>
        </div>
      </section>
      {expanded && (
        <GhostCardModal
          title={label}
          actions={actions}
          onClose={() => setExpanded(false)}
        >
          <table className={TABLE_CLASS}>{children}</table>
        </GhostCardModal>
      )}
    </NumericCellsContext.Provider>
  )
}

function GhostTh({
  children,
  node,
  className,
  ...props
}: React.ComponentProps<"th"> & { node?: unknown }) {
  const right = useAlignRight(node as HastNode, children, false)
  return (
    <th {...props} className={cn(TH_CLASS, right && "text-right", className)}>
      {children}
    </th>
  )
}

function GhostTd({
  children,
  node,
  className,
  ...props
}: React.ComponentProps<"td"> & { node?: unknown }) {
  const right = useAlignRight(node as HastNode, children, true)
  return (
    <td {...props} className={cn(TD_CLASS, right && "text-right", className)}>
      {children}
    </td>
  )
}

/* ───────────────────────── code card ───────────────────────── */

const ghostCodeHighlighter = createCodePlugin({
  themes: ["github-dark-dimmed", "github-dark-dimmed"],
})

type Token = { content: string; color?: string; htmlStyle?: Record<string, string> }

const highlightOptions = (code: string, language: string) => ({
  code,
  language: language as never,
  themes: ghostCodeHighlighter.getThemes(),
})

// Shiki tokens for the code: cached ones right away, otherwise once loaded
function useHighlightedLines(code: string, language: string): Token[][] | null {
  const supported = !!language && ghostCodeHighlighter.supportsLanguage(language as never)
  const key = `${language}\0${code}`
  const cached = React.useMemo(
    () =>
      supported ? ghostCodeHighlighter.highlight(highlightOptions(code, language)) : null,
    [supported, code, language]
  )
  const [loaded, setLoaded] = React.useState<{ key: string; tokens: Token[][] } | null>(
    null
  )
  React.useEffect(() => {
    if (!supported || cached) return
    let live = true
    ghostCodeHighlighter.highlight(highlightOptions(code, language), (result) => {
      if (live) setLoaded({ key, tokens: result.tokens as Token[][] })
    })
    return () => {
      live = false
    }
  }, [supported, cached, code, language, key])
  if (cached) return cached.tokens as Token[][]
  return loaded?.key === key ? loaded.tokens : null
}

function CodeBody({ code, language }: { code: string; language: string }) {
  const lines = useHighlightedLines(code, language)
  return (
    <pre className="overflow-x-auto font-mono text-[length:var(--message-text)] leading-[var(--message-leading)] text-[#ADBAC7]">
      <code>
        {lines
          ? lines.map((line, i) => (
              <span key={i} className="block min-h-[1lh]">
                {line.map((token, j) => (
                  <span key={j} style={{ color: token.htmlStyle?.color ?? token.color }}>
                    {token.content}
                  </span>
                ))}
              </span>
            ))
          : code}
      </code>
    </pre>
  )
}

export function GhostCodeCard({ code, language }: { code: string; language?: string }) {
  const [expanded, setExpanded] = React.useState(false)
  const lang = (language ?? "").trim().toLowerCase()
  const label = lang || "Code"
  const copy = <CopyButton label="Copy code" getText={() => code} />

  return (
    <section data-ghost-card="code" className={CODE_CARD_CLASS}>
      <div className={CARD_HEADER_CLASS}>
        <span className={CARD_LABEL_CLASS}>{label}</span>
        <div className="flex items-center gap-0.5">
          {copy}
          <IconButton label="Expand code" onClick={() => setExpanded(true)}>
            <Maximize2Icon className="size-3.5" />
          </IconButton>
        </div>
      </div>
      <CodeBody code={code} language={lang} />
      {expanded && (
        <GhostCardModal title={label} actions={copy} onClose={() => setExpanded(false)}>
          <CodeBody code={code} language={lang} />
        </GhostCardModal>
      )}
    </section>
  )
}

const LANGUAGE_RE = /language-([^\s]+)/

// Streamdown hands `pre` one `<code data-block>` child: read its text and language
function GhostPre({ children }: React.ComponentProps<"pre"> & { node?: unknown }) {
  const child = React.Children.toArray(children)[0]
  const props = React.isValidElement<{ className?: string; children?: React.ReactNode }>(
    child
  )
    ? child.props
    : { children }
  const language = props.className?.match(LANGUAGE_RE)?.[1]
  const code = reactText(props.children).replace(/\n$/, "")
  return <GhostCodeCard code={code} language={language} />
}

export const INLINE_CODE_CLASS =
  "rounded-[6px] bg-[#222226] px-[0.38em] py-[0.12em] font-mono text-[1em] text-[#F2F2F3]"

// Inline code only: fenced blocks are read straight from `GhostPre`
function GhostCode({
  children,
  className,
  ...props
}: React.ComponentProps<"code"> & { node?: unknown }) {
  return (
    <code {...withoutNode(props)} className={cn(INLINE_CODE_CLASS, className)}>
      {children}
    </code>
  )
}

// react-markdown passes its hast `node`; it must not reach the DOM
function withoutNode<P extends { node?: unknown }>(props: P): Omit<P, "node"> {
  const rest = { ...props }
  delete rest.node
  return rest
}

/* ───────────────────────── lists ───────────────────────── */

export function GhostUl({
  className,
  ...props
}: React.ComponentProps<"ul"> & { node?: unknown }) {
  return <ul {...withoutNode(props)} className={className} />
}

export function GhostOl({
  className,
  start,
  style,
  ...props
}: React.ComponentProps<"ol"> & { node?: unknown }) {
  const counterStyle =
    typeof start === "number" && Number.isFinite(start)
      ? { ...style, counterReset: `ghost-list ${start - 1}` }
      : style
  return (
    <ol
      {...withoutNode(props)}
      start={start}
      style={counterStyle}
      className={className}
    />
  )
}

export function GhostLi({
  className,
  ...props
}: React.ComponentProps<"li"> & { node?: unknown }) {
  return <li {...withoutNode(props)} className={className} />
}

function GhostStrong({
  className,
  ...props
}: React.ComponentProps<"strong"> & { node?: unknown }) {
  return <strong {...withoutNode(props)} className={className} />
}

type SectionProps<T extends "thead" | "tbody" | "tr"> = React.ComponentProps<T> & {
  node?: unknown
}
const GhostThead = (props: SectionProps<"thead">) => <thead {...withoutNode(props)} />
const GhostTbody = (props: SectionProps<"tbody">) => <tbody {...withoutNode(props)} />
const GhostTr = (props: SectionProps<"tr">) => <tr {...withoutNode(props)} />

export const ghostMarkdownComponents = {
  table: GhostTableCard,
  thead: GhostThead,
  tbody: GhostTbody,
  tr: GhostTr,
  th: GhostTh,
  td: GhostTd,
  pre: GhostPre,
  code: GhostCode,
  ul: GhostUl,
  ol: GhostOl,
  li: GhostLi,
  strong: GhostStrong,
} as Components

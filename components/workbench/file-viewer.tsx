"use client"

import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  CopyIcon,
  BinaryIcon,
  FileTextIcon,
  FolderIcon,
  ImageIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  TableIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import type { WorkspaceFileContent, WorkspaceFileEntry } from "@/lib/files"
import { cn } from "@/lib/utils"

interface FileTreeResponse {
  root: string
  entries: WorkspaceFileEntry[]
}

export function filterFileTree(
  entries: WorkspaceFileEntry[],
  query: string
): WorkspaceFileEntry[] {
  const normalized = query.trim().replace(/\\/g, "/").toLowerCase()
  if (!normalized) return entries

  const result: WorkspaceFileEntry[] = []

  for (const entry of entries) {
    const selfMatches =
      entry.name.toLowerCase().includes(normalized) ||
      entry.path.toLowerCase().includes(normalized)

    if (entry.kind === "file") {
      if (selfMatches) {
        result.push(entry)
      }
      continue
    }

    const children = entry.children ?? []
    const filteredChildren = filterFileTree(children, normalized)

    if (selfMatches) {
      result.push({
        ...entry,
        children: filteredChildren.length > 0 ? filteredChildren : children,
      })
    } else if (filteredChildren.length > 0) {
      result.push({
        ...entry,
        children: filteredChildren,
      })
    }
  }

  return result
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function countFiles(entries: WorkspaceFileEntry[]): number {
  let total = 0
  for (const entry of entries) {
    if (entry.kind === "file") {
      total += 1
    } else if (entry.children) {
      total += countFiles(entry.children)
    }
  }
  return total
}

function splitCodeLines(content: string): string[] {
  if (content.length === 0) return []
  const trimmed = content.endsWith("\n") ? content.slice(0, -1) : content
  return trimmed
    .split("\n")
    .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line))
}

/* ───────────────────── lightweight syntax styling ───────────────────── */

interface CodeToken {
  text: string
  className?: string
}

const KEYWORD_SETS: Record<string, Set<string>> = {
  js: new Set([
    "as",
    "async",
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "default",
    "delete",
    "do",
    "else",
    "enum",
    "export",
    "extends",
    "false",
    "finally",
    "for",
    "from",
    "function",
    "if",
    "implements",
    "import",
    "in",
    "instanceof",
    "interface",
    "let",
    "new",
    "null",
    "of",
    "private",
    "protected",
    "public",
    "readonly",
    "return",
    "static",
    "super",
    "switch",
    "this",
    "throw",
    "true",
    "try",
    "type",
    "typeof",
    "undefined",
    "var",
    "void",
    "while",
    "yield",
  ]),
  python: new Set([
    "and",
    "as",
    "assert",
    "async",
    "await",
    "break",
    "class",
    "continue",
    "def",
    "del",
    "elif",
    "else",
    "except",
    "False",
    "finally",
    "for",
    "from",
    "global",
    "if",
    "import",
    "in",
    "is",
    "lambda",
    "None",
    "nonlocal",
    "not",
    "or",
    "pass",
    "raise",
    "return",
    "True",
    "try",
    "while",
    "with",
    "yield",
  ]),
  sql: new Set([
    "ALTER",
    "AND",
    "AS",
    "ASC",
    "BY",
    "CREATE",
    "DELETE",
    "DESC",
    "DROP",
    "FROM",
    "GROUP",
    "HAVING",
    "IN",
    "INDEX",
    "INNER",
    "INSERT",
    "INTO",
    "IS",
    "JOIN",
    "LEFT",
    "LIMIT",
    "NOT",
    "NULL",
    "ON",
    "OR",
    "ORDER",
    "PRIMARY",
    "RIGHT",
    "SELECT",
    "SET",
    "TABLE",
    "UPDATE",
    "VALUES",
    "WHERE",
    "alter",
    "and",
    "as",
    "asc",
    "by",
    "create",
    "delete",
    "desc",
    "drop",
    "from",
    "group",
    "having",
    "in",
    "index",
    "inner",
    "insert",
    "into",
    "is",
    "join",
    "left",
    "limit",
    "not",
    "null",
    "on",
    "or",
    "order",
    "primary",
    "right",
    "select",
    "set",
    "table",
    "update",
    "values",
    "where",
  ]),
  json: new Set(["true", "false", "null"]),
  shell: new Set([
    "case",
    "do",
    "done",
    "elif",
    "else",
    "esac",
    "export",
    "fi",
    "for",
    "function",
    "if",
    "in",
    "local",
    "return",
    "then",
    "until",
    "while",
  ]),
  systems: new Set([
    "async",
    "await",
    "bool",
    "break",
    "case",
    "char",
    "const",
    "continue",
    "default",
    "defer",
    "else",
    "enum",
    "extern",
    "false",
    "fn",
    "for",
    "func",
    "go",
    "if",
    "impl",
    "import",
    "in",
    "int",
    "interface",
    "let",
    "loop",
    "map",
    "match",
    "mod",
    "mut",
    "nil",
    "package",
    "pub",
    "return",
    "self",
    "static",
    "struct",
    "switch",
    "trait",
    "true",
    "type",
    "use",
    "var",
    "void",
    "where",
    "while",
  ]),
}

function getKeywordSet(language: string): Set<string> | null {
  switch (language) {
    case "typescript":
    case "tsx":
    case "javascript":
    case "jsx":
      return KEYWORD_SETS.js
    case "python":
      return KEYWORD_SETS.python
    case "sql":
      return KEYWORD_SETS.sql
    case "json":
      return KEYWORD_SETS.json
    case "bash":
    case "powershell":
      return KEYWORD_SETS.shell
    case "rust":
    case "go":
    case "c":
    case "cpp":
    case "java":
      return KEYWORD_SETS.systems
    default:
      return null
  }
}

function getLineCommentPrefix(language: string): string | null {
  switch (language) {
    case "typescript":
    case "tsx":
    case "javascript":
    case "jsx":
    case "rust":
    case "go":
    case "c":
    case "cpp":
    case "java":
    case "scss":
    case "less":
      return "//"
    case "python":
    case "bash":
    case "yaml":
    case "toml":
    case "ruby":
    case "dockerfile":
    case "makefile":
      return "#"
    case "sql":
      return "--"
    default:
      return null
  }
}

const TOKEN_PATTERN =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g

function tokenizeLine(line: string, language: string): CodeToken[] {
  if (!line) return [{ text: " " }]

  if (language === "markdown") {
    if (/^\s*#{1,6}\s/.test(line)) {
      return [{ text: line, className: "font-semibold text-rigel" }]
    }
    if (/^\s*```/.test(line)) {
      return [{ text: line, className: "text-muted-foreground" }]
    }
    if (/^\s*>/.test(line)) {
      return [{ text: line, className: "text-muted-foreground italic" }]
    }
    return [{ text: line }]
  }

  const commentPrefix = getLineCommentPrefix(language)
  let codePart = line
  let commentPart = ""

  if (commentPrefix) {
    let inQuote: string | null = null
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (inQuote) {
        if (ch === "\\" && i + 1 < line.length) {
          i += 1
        } else if (ch === inQuote) {
          inQuote = null
        }
      } else if (ch === '"' || ch === "'" || ch === "`") {
        inQuote = ch
      } else if (line.startsWith(commentPrefix, i)) {
        codePart = line.slice(0, i)
        commentPart = line.slice(i)
        break
      }
    }
  }

  const keywords = getKeywordSet(language)
  const tokens: CodeToken[] = []
  let lastIndex = 0

  TOKEN_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_PATTERN.exec(codePart)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: codePart.slice(lastIndex, match.index) })
    }

    const raw = match[0]
    const first = raw[0]

    if (first === '"' || first === "'" || first === "`") {
      const rest = codePart.slice(match.index + raw.length)
      const isJsonKey = language === "json" && /^\s*:/.test(rest)
      tokens.push({
        text: raw,
        className: isJsonKey ? "text-rigel" : "text-ok",
      })
    } else if (first >= "0" && first <= "9") {
      tokens.push({ text: raw, className: "text-betelgeuse" })
    } else if (keywords?.has(raw)) {
      tokens.push({ text: raw, className: "font-medium text-rigel" })
    } else {
      tokens.push({ text: raw })
    }

    lastIndex = match.index + raw.length
  }

  if (lastIndex < codePart.length) {
    tokens.push({ text: codePart.slice(lastIndex) })
  }

  if (commentPart) {
    tokens.push({ text: commentPart, className: "text-muted-foreground italic" })
  }

  return tokens.length > 0 ? tokens : [{ text: line }]
}

/* ─────────────────────────── Ghost file rows ─────────────────────────── */

export type FileKind = "Picture" | "Table" | "Document" | "Folder"

// A file generated or attached in the current thread (an image a tool made,
// an upload), served from /api/media/... or /api/uploads/...
export type ThreadFileView = {
  id: string
  name: string
  url: string
  kind: FileKind
  size?: number | null
  at?: string | null
}

export const WORKSPACE_PREVIEW_COUNT = 8

const PICTURE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|heic)$/i
const TABLE_EXT = /\.(csv|tsv|xlsx?|numbers|ods|parquet)$/i

export function fileKindOf(name: string, isDir = false): FileKind {
  if (isDir) return "Folder"
  if (PICTURE_EXT.test(name)) return "Picture"
  if (TABLE_EXT.test(name)) return "Table"
  return "Document"
}

const KIND_ICONS: Record<FileKind, LucideIcon> = {
  Picture: ImageIcon,
  Table: TableIcon,
  Document: FileTextIcon,
  Folder: FolderIcon,
}

export function fileRowSubtitle(kind: FileKind, size?: number | null): string {
  return typeof size === "number" ? `${kind} · ${formatFileSize(size)}` : kind
}

// The workspace tree flattened into rows: folders open in place
export function flattenWorkspace(
  entries: readonly WorkspaceFileEntry[],
  expanded: ReadonlySet<string>,
  forceExpand = false,
  depth = 0
): { entry: WorkspaceFileEntry; depth: number }[] {
  return entries.flatMap((entry) => [
    { entry, depth },
    ...(entry.kind === "dir" && (forceExpand || expanded.has(entry.path))
      ? flattenWorkspace(entry.children ?? [], expanded, forceExpand, depth + 1)
      : []),
  ])
}

function FileRow({
  name,
  kind,
  size,
  time,
  depth = 0,
  active = false,
  onClick,
}: {
  name: string
  kind: FileKind
  size?: number | null
  time?: string | null
  depth?: number
  active?: boolean
  onClick: () => void
}) {
  const Icon = KIND_ICONS[kind]
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      style={depth ? { paddingLeft: 10 + depth * 14 } : undefined}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)] active:bg-[var(--fill-strong)]",
        active && "bg-[#222226]"
      )}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[#222226]">
        <Icon aria-hidden className="size-4 text-[#C8C8CC]" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium text-[var(--ink)]">{name}</span>
        <span className="truncate text-[12px] text-[#9A9AA0]">
          {fileRowSubtitle(kind, size)}
        </span>
      </span>
      {time && (
        <span className="shrink-0 text-[12px] text-[var(--ink-faint)] tabular-nums">
          {time}
        </span>
      )}
    </button>
  )
}

function relativeTime(iso?: string | null): string | null {
  if (!iso) return null
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000)
  if (Number.isNaN(minutes)) return null
  if (minutes < 1) return "Now"
  if (minutes < 60) return `${minutes}m`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`
  return minutes < 2880 ? "Yesterday" : `${Math.floor(minutes / 1440)}d`
}

const SECTION_HEAD =
  "flex h-9 shrink-0 items-center justify-between px-2.5 text-[12px] text-[var(--ink-muted)]"

/* ─────────────────────────── FileViewer ─────────────────────────── */

export function FileViewer({
  className,
  initialPath,
  threadFiles = [],
}: {
  className?: string
  initialPath?: string
  threadFiles?: readonly ThreadFileView[]
}) {
  const [added, setAdded] = React.useState<ThreadFileView[]>([])
  const [uploading, setUploading] = React.useState(false)
  const [workspaceExpanded, setWorkspaceExpanded] = React.useState(false)
  const uploadRef = React.useRef<HTMLInputElement>(null)
  const fromThread = React.useMemo(() => [...added, ...threadFiles], [added, threadFiles])

  const [rootName, setRootName] = React.useState<string>("")
  const [entries, setEntries] = React.useState<WorkspaceFileEntry[]>([])
  const [treeLoading, setTreeLoading] = React.useState<boolean>(true)
  const [treeError, setTreeError] = React.useState<string | null>(null)

  const [query, setQuery] = React.useState<string>("")
  const [expandedDirs, setExpandedDirs] = React.useState<Set<string>>(() => new Set())

  const [selectedPath, setSelectedPath] = React.useState<string | null>(
    initialPath ?? null
  )
  const [file, setFile] = React.useState<WorkspaceFileContent | null>(null)
  const [fileLoading, setFileLoading] = React.useState<boolean>(() =>
    Boolean(initialPath)
  )
  const [fileError, setFileError] = React.useState<string | null>(null)
  const [copied, setCopied] = React.useState<boolean>(false)

  const [treeTick, setTreeTick] = React.useState<number>(0)
  const [fileTick, setFileTick] = React.useState<number>(0)
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function fetchTree() {
      try {
        const response = await fetch("/api/files", {
          cache: "no-store",
          signal: controller.signal,
        })
        const payload = (await response.json()) as Partial<FileTreeResponse> & {
          error?: string
        }
        if (!active) return
        if (!response.ok) {
          throw new Error(payload.error || `Failed to load files (${response.status})`)
        }
        setRootName(payload.root ?? "")
        setEntries(Array.isArray(payload.entries) ? payload.entries : [])
      } catch (error) {
        if (!active || (error instanceof DOMException && error.name === "AbortError")) {
          return
        }
        setTreeError(
          error instanceof Error ? error.message : "Failed to load workspace files"
        )
      } finally {
        if (active) {
          setTreeLoading(false)
        }
      }
    }

    fetchTree()
    return () => {
      active = false
      controller.abort()
    }
  }, [treeTick])

  React.useEffect(() => {
    if (!selectedPath) return
    const controller = new AbortController()
    let active = true

    async function fetchFile(targetPath: string) {
      try {
        const response = await fetch(
          `/api/files?path=${encodeURIComponent(targetPath)}`,
          {
            cache: "no-store",
            signal: controller.signal,
          }
        )
        const payload = (await response.json()) as Partial<WorkspaceFileContent> & {
          error?: string
        }
        if (!active) return
        if (!response.ok) {
          throw new Error(payload.error || `Failed to load file (${response.status})`)
        }
        setFile(payload as WorkspaceFileContent)
      } catch (error) {
        if (!active || (error instanceof DOMException && error.name === "AbortError")) {
          return
        }
        setFile(null)
        setFileError(error instanceof Error ? error.message : "Failed to read file")
      } finally {
        if (active) {
          setFileLoading(false)
        }
      }
    }

    fetchFile(selectedPath)
    return () => {
      active = false
      controller.abort()
    }
  }, [selectedPath, fileTick])

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const triggerTreeReload = React.useCallback(() => {
    setTreeLoading(true)
    setTreeError(null)
    setTreeTick((n) => n + 1)
  }, [])

  const handleSelectFile = React.useCallback((filePath: string) => {
    setSelectedPath(filePath)
    setFileLoading(true)
    setFileError(null)
    setCopied(false)
    setFileTick((n) => n + 1)
  }, [])

  const handleRefresh = React.useCallback(() => {
    triggerTreeReload()
    if (selectedPath) {
      handleSelectFile(selectedPath)
    }
  }, [triggerTreeReload, handleSelectFile, selectedPath])

  const handleToggleDir = React.useCallback((dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(dirPath)) {
        next.delete(dirPath)
      } else {
        next.add(dirPath)
      }
      return next
    })
  }, [])

  const handleCopyContent = React.useCallback(async () => {
    if (!file || file.binary) return
    try {
      await navigator.clipboard.writeText(file.content)
      setCopied(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(false), 1600)
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't copy file content",
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [file])

  const filteredEntries = React.useMemo(
    () => filterFileTree(entries, query),
    [entries, query]
  )
  const isFiltering = query.trim().length > 0
  const totalFiles = React.useMemo(() => countFiles(entries), [entries])
  const codeLines = React.useMemo(
    () => (file && !file.binary ? splitCodeLines(file.content) : []),
    [file]
  )

  const breadcrumbSegments = React.useMemo(
    () => (selectedPath ? selectedPath.split("/").filter(Boolean) : []),
    [selectedPath]
  )

  return (
    <div className={cn("flex h-full min-h-0 flex-col gap-2.5 p-3", className)}>
      {/* From this thread: pictures generated or files attached here */}
      <section aria-label="From this thread" className="flex shrink-0 flex-col">
        <div className={SECTION_HEAD}>
          <span>From this thread</span>
        </div>
        {fromThread.length === 0 ? (
          <p className="px-2.5 py-1.5 text-[12px] text-[var(--ink-faint)]">
            Pictures and files from this chat show up here.
          </p>
        ) : (
          fromThread.map((item) => (
            <FileRow
              key={item.id}
              name={item.name}
              kind={item.kind}
              size={item.size}
              time={relativeTime(item.at)}
              onClick={() => window.open(item.url, "_blank", "noopener")}
            />
          ))
        )}
      </section>

      {/* Workspace */}
      <section
        aria-label="Workspace"
        className={cn("flex min-h-0 flex-col", selectedPath ? "max-h-[45%]" : "flex-1")}
      >
        <div className={SECTION_HEAD}>
          <span className="truncate" title={rootName || undefined}>
            Workspace
            {!treeLoading && !treeError && (
              <span className="ml-1.5 text-[var(--ink-faint)] tabular-nums">
                {totalFiles}
              </span>
            )}
          </span>
          <span className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={treeLoading}
              aria-label="Refresh files"
              title="Refresh files"
              className="grid size-6 place-items-center rounded-full text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)] disabled:opacity-40"
            >
              <RefreshCwIcon className={cn("size-3.5", treeLoading && "animate-spin")} />
            </button>
            <button
              type="button"
              aria-label="Add file"
              title="Add file"
              disabled={uploading}
              onClick={() => uploadRef.current?.click()}
              className="grid size-6 place-items-center rounded-full bg-[#222226] text-[var(--ink-muted)] transition-colors hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] active:bg-[var(--fill-active)] disabled:opacity-40"
            >
              {uploading ? (
                <Spinner className="size-3" />
              ) : (
                <PlusIcon className="size-3.5" />
              )}
            </button>
            <input
              ref={uploadRef}
              type="file"
              accept="image/png,image/jpeg"
              hidden
              onChange={(event) => {
                const picked = event.target.files?.[0]
                event.target.value = ""
                if (!picked) return
                setUploading(true)
                const form = new FormData()
                form.append("file", picked)
                void fetch("/api/uploads", { method: "POST", body: form })
                  .then(async (res) => {
                    const body = (await res.json().catch(() => ({}))) as {
                      url?: string
                      error?: string
                    }
                    if (!res.ok || !body.url)
                      throw new Error(body.error ?? `Upload failed (${res.status})`)
                    setAdded((list) => [
                      {
                        id: body.url!,
                        name: picked.name,
                        url: body.url!,
                        kind: fileKindOf(picked.name),
                        size: picked.size,
                        at: new Date().toISOString(),
                      },
                      ...list,
                    ])
                  })
                  .catch((error: unknown) =>
                    toast.add({
                      type: "error",
                      title: "Couldn't add the file",
                      description: error instanceof Error ? error.message : String(error),
                    })
                  )
                  .finally(() => setUploading(false))
              }}
            />
          </span>
        </div>

        <div className="relative mx-1 mb-1 flex shrink-0 items-center">
          <SearchIcon className="pointer-events-none absolute left-3 size-3.5 text-[var(--ink-faint)]" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter files"
            aria-label="Filter files"
            className="h-8 w-full rounded-full bg-[var(--surface)] pr-8 pl-8.5 text-[12px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] focus-visible:shadow-[0_0_0_1.5px_#9A9AA0]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear filter"
              className="absolute right-2 grid size-5 place-items-center rounded-full text-[var(--ink-faint)] hover:text-[var(--ink)]"
            >
              <XIcon className="size-3" />
            </button>
          )}
        </div>

        <div className="min-h-0 overflow-y-auto">
          {treeLoading && entries.length === 0 ? (
            <div className="grid place-items-center p-6">
              <Spinner className="text-[var(--ink-faint)]" />
            </div>
          ) : treeError ? (
            <div className="flex flex-col items-center gap-2 p-4 text-center">
              <p className="text-[12px] text-[var(--down)]">{treeError}</p>
              <button type="button" className="gh-btn" onClick={triggerTreeReload}>
                Retry
              </button>
            </div>
          ) : filteredEntries.length === 0 ? (
            <p className="px-2.5 py-1.5 text-[12px] text-[var(--ink-faint)]">
              {isFiltering
                ? `No files match "${query.trim()}".`
                : "Workspace has no files."}
            </p>
          ) : (
            (() => {
              const rows = flattenWorkspace(filteredEntries, expandedDirs, isFiltering)
              const shown =
                workspaceExpanded || isFiltering
                  ? rows
                  : rows.slice(0, WORKSPACE_PREVIEW_COUNT)
              return (
                <>
                  {shown.map(({ entry, depth }) => (
                    <FileRow
                      key={entry.path}
                      name={entry.name}
                      kind={fileKindOf(entry.name, entry.kind === "dir")}
                      size={entry.kind === "file" ? entry.size : null}
                      depth={depth}
                      active={entry.path === selectedPath}
                      onClick={() =>
                        entry.kind === "dir"
                          ? handleToggleDir(entry.path)
                          : handleSelectFile(entry.path)
                      }
                    />
                  ))}
                  {!isFiltering && rows.length > WORKSPACE_PREVIEW_COUNT && (
                    <button
                      type="button"
                      onClick={() => setWorkspaceExpanded((value) => !value)}
                      className="mx-auto mt-1 block h-8 px-1 text-[12px] text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]"
                    >
                      {workspaceExpanded ? "Show less" : "Show more"}
                    </button>
                  )}
                </>
              )
            })()
          )}
        </div>
      </section>

      {/* Soft rounded-2xl file preview card */}
      {selectedPath ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/60 bg-elevated/70">
          {/* Crisp header: breadcrumb + metadata + copy button */}
          <div className="flex shrink-0 flex-col gap-2 border-b border-border/50 bg-surface/55 px-3.5 py-2.5">
            <nav
              aria-label="File path breadcrumb"
              className="flex min-w-0 flex-wrap items-center gap-1 font-mono text-[11px]"
            >
              {breadcrumbSegments.map((segment, index) => {
                const isLast = index === breadcrumbSegments.length - 1
                return (
                  <React.Fragment key={`${segment}-${index}`}>
                    {index > 0 && <span className="text-faint">/</span>}
                    <span
                      className={cn(
                        "truncate",
                        isLast ? "font-medium text-foreground" : "text-muted-foreground"
                      )}
                    >
                      {segment}
                    </span>
                  </React.Fragment>
                )
              })}
            </nav>

            {file && !fileLoading && !fileError && (
              <div
                key={file.path}
                className="flex animate-panel-enter items-center justify-between gap-2"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-rigel-soft px-2 py-0.5 font-mono text-[10px] font-medium text-rigel uppercase">
                    {file.language}
                  </span>
                  <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                    {formatFileSize(file.size)}
                  </span>
                  {!file.binary && (
                    <>
                      <span className="text-faint">·</span>
                      <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                        {file.lineCount} {file.lineCount === 1 ? "line" : "lines"}
                      </span>
                    </>
                  )}
                </div>

                {!file.binary && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={handleCopyContent}
                    aria-label="Copy file content"
                    className="h-6 shrink-0 rounded-full border border-border/50 bg-elevated/80 px-2.5 font-mono text-[10.5px] text-muted-foreground transition-[background-color,border-color,color,transform] duration-150 hover:border-foreground/15 hover:bg-muted hover:text-foreground active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100"
                  >
                    {copied ? (
                      <>
                        <CheckIcon className="size-3 text-ok" />
                        Copied
                      </>
                    ) : (
                      <>
                        <CopyIcon className="size-3" />
                        Copy
                      </>
                    )}
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Truncation notice */}
          {file && !fileLoading && !fileError && file.truncated && (
            <div
              role="status"
              className="flex shrink-0 items-center gap-1.5 border-b border-border/50 bg-betelgeuse-soft px-3.5 py-2 text-[11.5px] text-betelgeuse"
            >
              <AlertTriangleIcon className="size-3.5 shrink-0" />
              <span>
                File exceeds preview limit ({formatFileSize(file.size)} total). Showing
                the first portion only.
              </span>
            </div>
          )}

          {/* Body: loading, error, binary notice, or line-numbered code */}
          <div className="min-h-0 flex-1 overflow-auto bg-background/35">
            {fileLoading ? (
              <div className="grid place-items-center p-8">
                <Spinner className="text-muted-foreground" />
              </div>
            ) : fileError ? (
              <div className="flex flex-col items-center gap-2 p-6 text-center">
                <p className="text-[12px] text-destructive">{fileError}</p>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="rounded-xl transition-[background-color,border-color,transform] duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                  onClick={() => handleSelectFile(selectedPath)}
                >
                  Retry
                </Button>
              </div>
            ) : file?.binary ? (
              <div
                key={file.path}
                role="status"
                className="flex animate-panel-enter flex-col items-center gap-1.5 p-8 text-center"
              >
                <BinaryIcon className="size-6 text-muted-foreground" />
                <p className="text-[12.5px] font-medium text-foreground">
                  Binary file cannot be previewed
                </p>
                <p className="font-mono text-[11px] text-muted-foreground">
                  {formatFileSize(file.size)}
                </p>
              </div>
            ) : file && codeLines.length === 0 ? (
              <div
                key={file.path}
                className="flex animate-panel-enter flex-col items-center gap-1 p-8 text-center"
              >
                <span className="font-mono text-[11px] text-faint">
                  {"// empty file"}
                </span>
              </div>
            ) : file ? (
              <pre
                key={file.path}
                className="m-0 min-w-max animate-panel-enter py-2.5 font-mono text-[12px] leading-[1.6]"
              >
                <code>
                  {codeLines.map((line, index) => {
                    const tokens = tokenizeLine(line, file.language)
                    return (
                      <div
                        key={index}
                        className="flex px-2.5 transition-colors duration-100 hover:bg-accent/35"
                      >
                        <span
                          aria-hidden="true"
                          className="w-10 shrink-0 pr-3 text-right text-[11px] text-faint select-none"
                        >
                          {index + 1}
                        </span>
                        <span className="whitespace-pre">
                          {tokens.map((token, tokenIdx) =>
                            token.className ? (
                              <span key={tokenIdx} className={token.className}>
                                {token.text}
                              </span>
                            ) : (
                              <React.Fragment key={tokenIdx}>{token.text}</React.Fragment>
                            )
                          )}
                        </span>
                      </div>
                    )
                  })}
                </code>
              </pre>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 flex-col items-center gap-1 rounded-2xl border border-border/50 bg-elevated/45 px-4 py-5 text-center">
          <span className="font-mono text-[11px] text-faint">{"// preview"}</span>
          <p className="text-[12px] text-muted-foreground">
            Select a file from the tree to inspect its contents.
          </p>
        </div>
      )}
    </div>
  )
}

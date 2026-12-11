"use client"

import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  BinaryIcon,
  FileCode2Icon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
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

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".mts",
  ".cts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".json",
  ".jsonc",
  ".css",
  ".scss",
  ".less",
  ".html",
  ".htm",
  ".xml",
  ".svg",
  ".yml",
  ".yaml",
  ".toml",
  ".sql",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".py",
  ".rs",
  ".go",
  ".rb",
  ".java",
  ".c",
  ".h",
  ".cpp",
  ".cc",
  ".hpp",
])

function getFileIcon(name: string) {
  const lower = name.toLowerCase()
  if (lower.endsWith(".md") || lower.endsWith(".mdx") || lower.endsWith(".txt")) {
    return FileTextIcon
  }
  const dotIdx = lower.lastIndexOf(".")
  if (dotIdx !== -1 && CODE_EXTENSIONS.has(lower.slice(dotIdx))) {
    return FileCode2Icon
  }
  return FileIcon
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

/* ─────────────────────────── tree row ─────────────────────────── */

function TreeNodes({
  entries,
  depth,
  expandedDirs,
  forceExpand,
  selectedPath,
  onToggleDir,
  onSelectFile,
}: {
  entries: WorkspaceFileEntry[]
  depth: number
  expandedDirs: Set<string>
  forceExpand: boolean
  selectedPath: string | null
  onToggleDir: (dirPath: string) => void
  onSelectFile: (filePath: string) => void
}) {
  return (
    <ul className="flex flex-col gap-0.5" role={depth === 0 ? "tree" : "group"}>
      {entries.map((entry) => {
        const paddingLeft = 10 + depth * 14
        if (entry.kind === "dir") {
          const isOpen = forceExpand || expandedDirs.has(entry.path)
          const children = entry.children ?? []
          return (
            <li
              key={entry.path}
              role="treeitem"
              aria-expanded={isOpen}
              aria-selected={false}
            >
              <button
                type="button"
                onClick={() => onToggleDir(entry.path)}
                style={{ paddingLeft }}
                className="group/dir interactive-row flex w-full cursor-pointer items-center gap-1.5 rounded-xl py-1.5 pr-2.5 text-left text-[12px] text-foreground/90"
              >
                <ChevronRightIcon
                  className={cn(
                    "size-3 shrink-0 text-faint transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                    isOpen && "rotate-90 text-muted-foreground"
                  )}
                />
                {isOpen ? (
                  <FolderOpenIcon className="size-3.5 shrink-0 text-rigel/80 transition-colors duration-150" />
                ) : (
                  <FolderIcon className="size-3.5 shrink-0 text-muted-foreground transition-colors duration-150 group-hover/dir:text-foreground/80" />
                )}
                <span className="min-w-0 flex-1 truncate transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/dir:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover/dir:translate-x-0">
                  {entry.name}
                </span>
              </button>
              {isOpen && children.length > 0 && (
                <TreeNodes
                  entries={children}
                  depth={depth + 1}
                  expandedDirs={expandedDirs}
                  forceExpand={forceExpand}
                  selectedPath={selectedPath}
                  onToggleDir={onToggleDir}
                  onSelectFile={onSelectFile}
                />
              )}
            </li>
          )
        }

        const Icon = getFileIcon(entry.name)
        const isSelected = selectedPath === entry.path

        return (
          <li key={entry.path} role="treeitem" aria-selected={isSelected}>
            <button
              type="button"
              onClick={() => onSelectFile(entry.path)}
              style={{ paddingLeft: paddingLeft + 16 }}
              title={entry.path}
              className={cn(
                "group/file interactive-row flex w-full cursor-pointer items-center gap-1.5 rounded-xl py-1.5 pr-2.5 text-left text-[12px]",
                isSelected
                  ? "bg-rigel-soft font-medium text-foreground hover:bg-rigel-soft"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon
                className={cn(
                  "size-3.5 shrink-0 transition-colors duration-150",
                  isSelected
                    ? "text-rigel"
                    : "text-faint group-hover/file:text-muted-foreground"
                )}
              />
              <span className="min-w-0 flex-1 truncate transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/file:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover/file:translate-x-0">
                {entry.name}
              </span>
              {typeof entry.size === "number" && (
                <span className="shrink-0 font-mono text-[10px] text-faint tabular-nums">
                  {formatFileSize(entry.size)}
                </span>
              )}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/* ─────────────────────────── FileViewer ─────────────────────────── */

export function FileViewer({
  className,
  initialPath,
}: {
  className?: string
  initialPath?: string
}) {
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
      {/* Header + pill live filter */}
      <div className="flex shrink-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[12.5px] font-medium text-foreground">
              {rootName || "Workspace"}
            </span>
            {!treeLoading && !treeError && (
              <span className="shrink-0 font-mono text-[10.5px] text-faint tabular-nums">
                {totalFiles} {totalFiles === 1 ? "file" : "files"}
              </span>
            )}
          </div>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            onClick={handleRefresh}
            disabled={treeLoading}
            aria-label="Refresh files"
            title="Refresh files"
            className="group/refresh rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 hover:text-foreground active:scale-[0.94] motion-reduce:transition-none motion-reduce:active:scale-100"
          >
            <RefreshCwIcon
              className={cn(
                "size-3.5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                treeLoading
                  ? "animate-spin"
                  : "group-hover/refresh:rotate-45 motion-reduce:group-hover/refresh:rotate-0"
              )}
            />
          </Button>
        </div>

        <div className="relative flex items-center">
          <SearchIcon className="pointer-events-none absolute left-3 size-3.5 text-faint" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter files by name or path…"
            aria-label="Filter files"
            className="h-8 w-full rounded-full border border-border/60 bg-elevated/80 pr-8 pl-8.5 text-[12px] text-foreground transition-[background-color,border-color,box-shadow] duration-150 outline-none placeholder:text-faint hover:border-foreground/15 focus-visible:border-ring/70 focus-visible:bg-elevated focus-visible:ring-2 focus-visible:ring-ring/20"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear filter"
              className="absolute right-2 grid size-5 cursor-pointer place-items-center rounded-full text-faint transition-[background-color,color,transform] duration-150 hover:bg-muted hover:text-foreground active:scale-90 motion-reduce:transition-none motion-reduce:active:scale-100"
            >
              <XIcon className="size-3" />
            </button>
          )}
        </div>
      </div>

      {/* Collapsible directory tree */}
      <div
        className={cn(
          "min-h-0 overflow-y-auto rounded-2xl border border-border/60 bg-elevated/55 p-1.5",
          selectedPath ? "max-h-[40%] shrink-0" : "flex-1"
        )}
      >
        {treeLoading && entries.length === 0 ? (
          <div className="grid place-items-center p-6">
            <Spinner className="text-muted-foreground" />
          </div>
        ) : treeError ? (
          <div className="flex flex-col items-center gap-2 p-4 text-center">
            <p className="text-[12px] text-destructive">{treeError}</p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="rounded-xl transition-[background-color,border-color,transform] duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              onClick={triggerTreeReload}
            >
              Retry
            </Button>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="flex flex-col items-center gap-1 p-6 text-center">
            <span className="font-mono text-[11px] text-faint">{"// no matches"}</span>
            <p className="text-[12px] text-muted-foreground">
              {isFiltering
                ? `No files match "${query.trim()}".`
                : "Workspace has no files."}
            </p>
          </div>
        ) : (
          <TreeNodes
            entries={filteredEntries}
            depth={0}
            expandedDirs={expandedDirs}
            forceExpand={isFiltering}
            selectedPath={selectedPath}
            onToggleDir={handleToggleDir}
            onSelectFile={handleSelectFile}
          />
        )}
      </div>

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

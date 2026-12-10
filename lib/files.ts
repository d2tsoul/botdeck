import fs from "node:fs"
import path from "node:path"

export const MAX_FILE_BYTES = 256 * 1024
export const DEFAULT_MAX_DEPTH = 8

const BINARY_SAMPLE_BYTES = 8192

const BLOCKED_INTERNAL_NAMES = new Set([".git", ".ghost"])
const TREE_EXCLUDED_NAMES = new Set([
  ".git",
  "node_modules",
  ".next",
  ".ghost",
  ".worktrees",
  "data",
])

const EXTENSION_LANGUAGES: Record<string, string> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "jsx",
  ".json": "json",
  ".jsonc": "json",
  ".md": "markdown",
  ".mdx": "markdown",
  ".css": "css",
  ".scss": "scss",
  ".less": "less",
  ".html": "html",
  ".htm": "html",
  ".xml": "xml",
  ".svg": "xml",
  ".yml": "yaml",
  ".yaml": "yaml",
  ".toml": "toml",
  ".sql": "sql",
  ".sh": "bash",
  ".bash": "bash",
  ".zsh": "bash",
  ".ps1": "powershell",
  ".py": "python",
  ".rs": "rust",
  ".go": "go",
  ".rb": "ruby",
  ".java": "java",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".cc": "cpp",
  ".hpp": "cpp",
  ".dockerfile": "dockerfile",
  ".txt": "text",
}

const FILENAME_LANGUAGES: Record<string, string> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
}

export interface WorkspaceFileEntry {
  name: string
  path: string
  kind: "dir" | "file"
  size?: number
  children?: WorkspaceFileEntry[]
}

export interface WorkspaceFileContent {
  path: string
  language: string
  size: number
  lineCount: number
  truncated: boolean
  binary: boolean
  content: string
}

export type FileAccessErrorCode =
  "INVALID_PATH" | "FORBIDDEN" | "NOT_FOUND" | "IS_DIRECTORY"

export class FileAccessError extends Error {
  readonly code: FileAccessErrorCode
  readonly status: 400 | 403 | 404

  constructor(code: FileAccessErrorCode, message: string, status: 400 | 403 | 404) {
    super(message)
    this.name = "FileAccessError"
    this.code = code
    this.status = status
  }
}

function isSecretSegment(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    BLOCKED_INTERNAL_NAMES.has(lower) ||
    lower.startsWith(".env") ||
    lower.endsWith(".pem") ||
    lower.endsWith(".key")
  )
}

function isTreeExcludedSegment(name: string): boolean {
  return TREE_EXCLUDED_NAMES.has(name.toLowerCase()) || isSecretSegment(name)
}

function hasBlockedReadSegment(relPath: string): boolean {
  return relPath
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".")
    .some((segment) => isSecretSegment(segment))
}

function isWithinRoot(rootReal: string, targetPath: string): boolean {
  const rel = path.relative(rootReal, targetPath)
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)
}

function toPosixPath(value: string): string {
  return value.split(path.sep).join("/")
}

function isWindowsAbsolute(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("\\\\")
}

function resolveRootDir(rootDir?: string): string {
  const target = rootDir ?? process.cwd()
  try {
    return fs.realpathSync(target)
  } catch {
    throw new FileAccessError("NOT_FOUND", "Workspace root does not exist", 404)
  }
}

export function detectLanguage(filePath: string): string {
  const base = path.posix.basename(filePath).toLowerCase()
  if (base in FILENAME_LANGUAGES) return FILENAME_LANGUAGES[base]
  const ext = path.posix.extname(base)
  return EXTENSION_LANGUAGES[ext] ?? "text"
}

function isBinaryBuffer(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, BINARY_SAMPLE_BYTES)
  if (sampleLen === 0) return false

  let suspicious = 0
  for (let i = 0; i < sampleLen; i++) {
    const byte = buffer[i]
    if (byte === 0) return true
    const isControl = (byte < 0x07 || (byte >= 0x0e && byte <= 0x1f)) && byte !== 0x1b
    if (isControl) suspicious++
  }

  return suspicious / sampleLen > 0.3
}

function countLines(content: string): number {
  if (content.length === 0) return 0
  const trimmed = content.endsWith("\n") ? content.slice(0, -1) : content
  if (trimmed.length === 0) return 1
  return trimmed.split("\n").length
}

function sortEntries(entries: WorkspaceFileEntry[]): WorkspaceFileEntry[] {
  return entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1
    return (
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
      a.name.localeCompare(b.name)
    )
  })
}

export function listWorkspaceFiles(
  rootDir?: string,
  maxDepth: number = DEFAULT_MAX_DEPTH
): WorkspaceFileEntry[] {
  const rootReal = resolveRootDir(rootDir)
  const depthLimit = Math.max(0, Math.floor(maxDepth))
  const visitedDirs = new Set<string>([rootReal])

  function walk(dirPath: string, relPrefix: string, depth: number): WorkspaceFileEntry[] {
    let dirEntries: fs.Dirent[]
    try {
      dirEntries = fs.readdirSync(dirPath, { withFileTypes: true })
    } catch {
      return []
    }

    const results: WorkspaceFileEntry[] = []

    for (const dirent of dirEntries) {
      const name = dirent.name
      if (isTreeExcludedSegment(name)) continue

      const fullPath = path.join(dirPath, name)
      const relPath = relPrefix ? `${relPrefix}/${name}` : name

      let realPath = fullPath
      let stat: fs.Stats

      try {
        if (dirent.isSymbolicLink()) {
          realPath = fs.realpathSync(fullPath)
          if (!isWithinRoot(rootReal, realPath)) continue
          const realRel = toPosixPath(path.relative(rootReal, realPath))
          if (hasBlockedReadSegment(realRel)) continue
        }
        stat = fs.statSync(realPath)
      } catch {
        continue
      }

      if (stat.isDirectory()) {
        if (visitedDirs.has(realPath)) continue
        let children: WorkspaceFileEntry[] = []
        if (depth < depthLimit) {
          visitedDirs.add(realPath)
          children = walk(realPath, relPath, depth + 1)
          visitedDirs.delete(realPath)
        }
        results.push({
          name,
          path: relPath,
          kind: "dir",
          children,
        })
      } else if (stat.isFile()) {
        results.push({
          name,
          path: relPath,
          kind: "file",
          size: stat.size,
        })
      }
    }

    return sortEntries(results)
  }

  return walk(rootReal, "", 0)
}

export function readWorkspaceFile(
  relPath: string,
  rootDir?: string
): WorkspaceFileContent {
  if (typeof relPath !== "string" || relPath.trim().length === 0) {
    throw new FileAccessError("INVALID_PATH", "File path is required", 400)
  }
  if (relPath.includes("\0")) {
    throw new FileAccessError("INVALID_PATH", "File path contains null bytes", 400)
  }

  if (path.isAbsolute(relPath) || relPath.startsWith("/") || isWindowsAbsolute(relPath)) {
    throw new FileAccessError("FORBIDDEN", "Absolute paths are not allowed", 403)
  }

  const normalizedSlashes = relPath.replace(/\\/g, "/")
  const rawSegments = normalizedSlashes.split("/")
  if (rawSegments.some((segment) => segment === "..")) {
    throw new FileAccessError("FORBIDDEN", "Path traversal is not allowed", 403)
  }

  const normalizedRel = path.posix.normalize(normalizedSlashes)
  if (normalizedRel === "." || normalizedRel === "" || normalizedRel.startsWith("..")) {
    throw new FileAccessError("INVALID_PATH", "File path is invalid", 400)
  }

  if (hasBlockedReadSegment(normalizedRel)) {
    throw new FileAccessError("FORBIDDEN", "Access to this path is forbidden", 403)
  }

  const rootReal = resolveRootDir(rootDir)
  const candidatePath = path.resolve(rootReal, normalizedRel)
  if (!isWithinRoot(rootReal, candidatePath)) {
    throw new FileAccessError("FORBIDDEN", "Path escapes workspace root", 403)
  }

  try {
    fs.lstatSync(candidatePath)
  } catch {
    throw new FileAccessError("NOT_FOUND", "File not found", 404)
  }

  let realPath: string
  try {
    realPath = fs.realpathSync(candidatePath)
  } catch {
    throw new FileAccessError("NOT_FOUND", "File not found", 404)
  }

  if (!isWithinRoot(rootReal, realPath)) {
    throw new FileAccessError("FORBIDDEN", "Symlink escapes workspace root", 403)
  }

  const realRel = toPosixPath(path.relative(rootReal, realPath))
  if (hasBlockedReadSegment(realRel)) {
    throw new FileAccessError("FORBIDDEN", "Access to this path is forbidden", 403)
  }

  let stat: fs.Stats
  try {
    stat = fs.statSync(realPath)
  } catch {
    throw new FileAccessError("NOT_FOUND", "File not found", 404)
  }

  if (stat.isDirectory()) {
    throw new FileAccessError("IS_DIRECTORY", "Path is a directory", 400)
  }
  if (!stat.isFile()) {
    throw new FileAccessError("INVALID_PATH", "Path is not a regular file", 400)
  }

  const size = stat.size
  const bytesToRead = Math.min(size, MAX_FILE_BYTES)
  const buffer = Buffer.allocUnsafe(bytesToRead)

  const fd = fs.openSync(realPath, "r")
  let bytesRead = 0
  try {
    if (bytesToRead > 0) {
      bytesRead = fs.readSync(fd, buffer, 0, bytesToRead, 0)
    }
  } finally {
    fs.closeSync(fd)
  }

  const slice = buffer.subarray(0, bytesRead)
  const binary = isBinaryBuffer(slice)
  const language = detectLanguage(normalizedRel)

  if (binary) {
    return {
      path: normalizedRel,
      language,
      size,
      lineCount: 0,
      truncated: false,
      binary: true,
      content: "",
    }
  }

  const content = slice.toString("utf8")
  return {
    path: normalizedRel,
    language,
    size,
    lineCount: countLines(content),
    truncated: size > MAX_FILE_BYTES,
    binary: false,
    content,
  }
}

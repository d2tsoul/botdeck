import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  fileKindOf,
  fileRowSubtitle,
  filterFileTree,
  flattenWorkspace,
  isPreviewCloseKey,
  previewBreadcrumb,
} from "@/components/workbench/file-viewer"
import type { WorkspaceFileEntry } from "@/lib/files"

const SAMPLE_TREE: WorkspaceFileEntry[] = [
  {
    name: "app",
    path: "app",
    kind: "dir",
    children: [
      {
        name: "api",
        path: "app/api",
        kind: "dir",
        children: [
          {
            name: "files",
            path: "app/api/files",
            kind: "dir",
            children: [
              {
                name: "route.ts",
                path: "app/api/files/route.ts",
                kind: "file",
                size: 1016,
              },
            ],
          },
        ],
      },
      {
        name: "globals.css",
        path: "app/globals.css",
        kind: "file",
        size: 6400,
      },
    ],
  },
  {
    name: "components",
    path: "components",
    kind: "dir",
    children: [
      {
        name: "workbench",
        path: "components/workbench",
        kind: "dir",
        children: [
          {
            name: "file-viewer.tsx",
            path: "components/workbench/file-viewer.tsx",
            kind: "file",
            size: 4200,
          },
          {
            name: "memory.tsx",
            path: "components/workbench/memory.tsx",
            kind: "file",
            size: 3100,
          },
        ],
      },
      {
        name: "ui",
        path: "components/ui",
        kind: "dir",
        children: [
          {
            name: "button.tsx",
            path: "components/ui/button.tsx",
            kind: "file",
            size: 2100,
          },
        ],
      },
    ],
  },
  {
    name: "docs",
    path: "docs",
    kind: "dir",
    children: [],
  },
  {
    name: "README.md",
    path: "README.md",
    kind: "file",
    size: 1500,
  },
]

describe("filterFileTree", () => {
  it("returns the full tree for empty and whitespace-only queries", () => {
    expect(filterFileTree(SAMPLE_TREE, "")).toEqual(SAMPLE_TREE)
    expect(filterFileTree(SAMPLE_TREE, "   \t\n  ")).toEqual(SAMPLE_TREE)
  })

  it("matches deeply nested files and prunes unrelated siblings and branches", () => {
    const result = filterFileTree(SAMPLE_TREE, "file-viewer.tsx")

    expect(result).toEqual([
      {
        name: "components",
        path: "components",
        kind: "dir",
        children: [
          {
            name: "workbench",
            path: "components/workbench",
            kind: "dir",
            children: [
              {
                name: "file-viewer.tsx",
                path: "components/workbench/file-viewer.tsx",
                kind: "file",
                size: 4200,
              },
            ],
          },
        ],
      },
    ])
  })

  it("performs case-insensitive matching across file names and nested paths", () => {
    const byUpperName = filterFileTree(SAMPLE_TREE, "README")
    expect(byUpperName).toEqual([
      {
        name: "README.md",
        path: "README.md",
        kind: "file",
        size: 1500,
      },
    ])

    const byMixedPath = filterFileTree(SAMPLE_TREE, "API/FILES/ROUTE")
    expect(byMixedPath).toEqual([
      {
        name: "app",
        path: "app",
        kind: "dir",
        children: [
          {
            name: "api",
            path: "app/api",
            kind: "dir",
            children: [
              {
                name: "files",
                path: "app/api/files",
                kind: "dir",
                children: [
                  {
                    name: "route.ts",
                    path: "app/api/files/route.ts",
                    kind: "file",
                    size: 1016,
                  },
                ],
              },
            ],
          },
        ],
      },
    ])
  })

  it("retains matching nested directories and their children", () => {
    const result = filterFileTree(SAMPLE_TREE, "workbench")

    expect(result).toEqual([
      {
        name: "components",
        path: "components",
        kind: "dir",
        children: [
          {
            name: "workbench",
            path: "components/workbench",
            kind: "dir",
            children: [
              {
                name: "file-viewer.tsx",
                path: "components/workbench/file-viewer.tsx",
                kind: "file",
                size: 4200,
              },
              {
                name: "memory.tsx",
                path: "components/workbench/memory.tsx",
                kind: "file",
                size: 3100,
              },
            ],
          },
        ],
      },
    ])
  })

  it("keeps empty directories when the directory name itself matches", () => {
    const result = filterFileTree(SAMPLE_TREE, "DOCS")

    expect(result).toEqual([
      {
        name: "docs",
        path: "docs",
        kind: "dir",
        children: [],
      },
    ])
  })

  it("normalizes backslash separators in path queries", () => {
    const result = filterFileTree(SAMPLE_TREE, "components\\ui\\button")

    expect(result).toEqual([
      {
        name: "components",
        path: "components",
        kind: "dir",
        children: [
          {
            name: "ui",
            path: "components/ui",
            kind: "dir",
            children: [
              {
                name: "button.tsx",
                path: "components/ui/button.tsx",
                kind: "file",
                size: 2100,
              },
            ],
          },
        ],
      },
    ])
  })

  it("returns an empty array when nothing matches", () => {
    expect(filterFileTree(SAMPLE_TREE, "does-not-exist")).toEqual([])
  })

  it("does not mutate the input tree", () => {
    const snapshot = structuredClone(SAMPLE_TREE)
    filterFileTree(SAMPLE_TREE, "memory")
    expect(SAMPLE_TREE).toEqual(snapshot)
  })
})

describe("Ghost Files panel", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "components/workbench/file-viewer.tsx"),
    "utf8"
  )

  it("shows From this thread above Workspace with an Add file button", () => {
    const thread = src.indexOf('aria-label="From this thread"')
    const workspace = src.indexOf('aria-label="Workspace"')
    expect(thread).toBeGreaterThan(0)
    expect(workspace).toBeGreaterThan(thread)
    expect(src).toContain('aria-label="Add file"')
    expect(src).toContain("Show more")
    expect(src).toContain("size-8 shrink-0 place-items-center rounded-[8px] bg-[#222226]")
  })

  it("classifies files into picture, table, document and folder tiles", () => {
    expect(fileKindOf("cat.PNG")).toBe("Picture")
    expect(fileKindOf("q3.csv")).toBe("Table")
    expect(fileKindOf("notes.md")).toBe("Document")
    expect(fileKindOf("src", true)).toBe("Folder")
  })

  it("writes the Kind · Size subtitle", () => {
    expect(fileRowSubtitle("Folder")).toBe("Folder")
    expect(fileRowSubtitle("Picture", 2048)).toMatch(/^Picture · /)
  })

  it("flattens the workspace, opening only expanded folders", () => {
    const top = flattenWorkspace(SAMPLE_TREE, new Set())
    expect(top.map((r) => r.entry.path)).toEqual(SAMPLE_TREE.map((e) => e.path))
    const opened = flattenWorkspace(SAMPLE_TREE, new Set(["app"]))
    expect(opened.map((r) => [r.entry.path, r.depth])).toContainEqual(["app/api", 1])
    expect(opened.map((r) => r.entry.path)).not.toContain("app/api/files")
    const all = flattenWorkspace(SAMPLE_TREE, new Set(), true)
    expect(all.map((r) => r.entry.path)).toContain("app/api/files/route.ts")
  })

  it("opens previews in a shadcn Dialog modal with a top-right Close button", () => {
    expect(src).toContain('from "@/components/ui/dialog"')
    expect(src).toContain("<Dialog")
    expect(src).toContain("<DialogContent")
    expect(src).toContain("aria-label={`Preview ${previewName}`}")
    expect(src).toContain("if (!open) closePreview()")
    expect(src).toContain(
      "flex max-h-[84vh] w-[90vw] max-w-[920px] flex-col gap-0 overflow-hidden rounded-[24px] bg-[#141416] p-0 shadow-[var(--shadow-pop)] ring-0 sm:max-w-[920px]"
    )
    expect(src).toContain('aria-label="Close file preview"')
    expect(src).toContain("gh-icon-btn gh-icon-btn-round size-8")
    // Close sits after the Copy button, at the right end of the header
    expect(src.indexOf('aria-label="Close file preview"')).toBeGreaterThan(
      src.indexOf('aria-label="Copy file content"')
    )
  })

  it("closes on Escape only", () => {
    expect(isPreviewCloseKey("Escape")).toBe(true)
    expect(isPreviewCloseKey("Enter")).toBe(false)
  })

  it("keeps no inline preview pane in the sidebar", () => {
    expect(src).not.toContain("Select a file from the tree to inspect its contents.")
    expect(src).not.toContain('"max-h-[45%]"')
    expect(src).not.toContain("window.open(")
    const workspace = src.indexOf('aria-label="Workspace"')
    expect(src.slice(workspace, workspace + 80)).toContain("flex min-h-0 flex-1 flex-col")
  })

  it("breadcrumbs workspace paths and names thread files", () => {
    expect(previewBreadcrumb({ kind: "workspace", path: "actions/machines.ts" })).toEqual(
      ["actions", "machines.ts"]
    )
    expect(
      previewBreadcrumb({
        kind: "thread",
        file: { id: "1", name: "cat.png", url: "/api/uploads/cat.png", kind: "Picture" },
      })
    ).toEqual(["cat.png"])
  })
})

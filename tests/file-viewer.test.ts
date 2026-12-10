import { describe, expect, it } from "vitest"

import { filterFileTree } from "@/components/workbench/file-viewer"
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

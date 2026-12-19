import fs from "node:fs"
import path from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import { issuesCacheKey, ISSUE_WORKERS_CACHE_KEY } from "@/components/issues/issue-view"
import { workersCacheKey, type WorkerView } from "@/components/workbench/activity-panel"
import { filesContentKey, filesTreeKey } from "@/components/workbench/file-viewer"
import {
  parseRightPanelRoute,
  RIGHT_PANEL_TABS,
  RIGHT_PANEL_WIDTH,
} from "@/components/workbench/persistent-right-panel"
import {
  clearClientCache,
  getCached,
  prefetchCache,
  revalidateCache,
  setCached,
} from "@/lib/client-cache"

const read = (file: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8")

// Strip comments so assertions only see code
const code = (file: string) =>
  read(file)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/^\s*\/\/.*$/gm, "")

describe("workspace layout shell", () => {
  const layout = code("app/(workspace)/layout.tsx")

  it("mounts both Sidebar and PersistentRightPanel", () => {
    expect(layout).toContain("<Sidebar />")
    expect(layout).toContain("<PersistentRightPanel />")
    // Right panel sits next to <main>, after it
    expect(layout.indexOf("</main>")).toBeLessThan(
      layout.indexOf("<PersistentRightPanel />")
    )
    // useSearchParams needs a Suspense boundary for static routes
    expect(layout).toMatch(/<Suspense[^>]*>\s*<PersistentRightPanel \/>\s*<\/Suspense>/)
  })

  it("does not read request headers or block on async work", () => {
    expect(layout).not.toMatch(/headers\s*\(/)
    expect(layout).not.toContain("next/headers")
    expect(layout).not.toContain("await ")
    expect(layout).toContain("host: null")
  })
})

describe("ThreadView center pane", () => {
  const view = code("components/thread/thread-view.tsx")
  const page = code("components/thread/thread-page.tsx")

  it("does not render a duplicate right sidebar", () => {
    expect(view).not.toContain("RightSidebar")
    expect(view).not.toContain("<aside")
    expect(view).not.toContain("<ActivityPanel")
    expect(view).not.toContain("<FileViewer")
  })

  it("is not keyed by thread id and no longer reads the workbench cookie", () => {
    expect(page).not.toContain("key={thread.id}")
    expect(page).not.toContain("cookies(")
    expect(page).not.toContain("workbenchOpen")
  })

  it("drives the persistent panel through WorkspaceContext", () => {
    expect(view).toContain("setActiveThreadFiles(threadFiles)")
    expect(view).toContain("setRightPanelOpen(!rightPanelOpen)")
    expect(view).toContain("workbenchOpen={rightPanelOpen}")
    expect(view).toContain("bumpWorkersRefresh")
  })

  it("caches thread transcripts by thread id", () => {
    expect(view).toContain("`thread-messages:${threadId}`")
    expect(view).toContain("setCached(threadMessagesKey(threadId), messages)")
    expect(view).toContain(
      "getCached<XirynMessage[]>(threadMessagesKey(worker.threadId))"
    )
  })

  it("navigates worker selections through the URL inside a transition", () => {
    expect(view).toContain(
      "React.startTransition(() => router.push(workerSessionHref(worker)))"
    )
    expect(view).toContain('searchParams.get("worker")')
  })
})

describe("parseRightPanelRoute", () => {
  it("extracts the agent on /a/[agentId]", () => {
    expect(parseRightPanelRoute("/a/bot-a")).toEqual({ agentId: "bot-a", threadId: null })
  })

  it("extracts agent and thread on /a/[agentId]/[threadId]", () => {
    expect(parseRightPanelRoute("/a/bot-a/thread-1")).toEqual({
      agentId: "bot-a",
      threadId: "thread-1",
    })
    expect(parseRightPanelRoute("/a/bot%20b/t%2F2/")).toEqual({
      agentId: "bot b",
      threadId: "t/2",
    })
  })

  it("hides the panel on /settings, /usage and non-bot routes", () => {
    for (const pathname of [
      "/settings",
      "/settings/keys",
      "/usage",
      "/",
      "/s/squad-1",
      "/s/squad-1/thread-1",
      "/templates",
      "/routines",
      "/a",
      "/a/bot-a/thread-1/extra",
      "/a/%E0%A4%A",
      "/o/worker-1",
      null,
    ]) {
      expect(parseRightPanelRoute(pathname)).toBeNull()
    }
  })

  it("matches the Ghost library panel spec", () => {
    expect(RIGHT_PANEL_WIDTH).toBe(336)
    expect(RIGHT_PANEL_TABS.map((tab) => tab.label)).toEqual([
      "Activity",
      "Files",
      "Memory",
    ])
    const panel = code("components/workbench/persistent-right-panel.tsx")
    expect(panel).toContain("React.memo(function PersistentRightPanel")
    expect(panel).toContain("border-l border-[var(--line)]")
    expect(panel).toContain('aria-label="Close panel"')
    expect(panel).toContain("usePathname()")
    expect(panel).toContain("useSearchParams()")
    expect(panel).toContain(
      "React.startTransition(() => router.push(workerSessionHref(worker)))"
    )
    // All tabs stay mounted; hidden via CSS rather than conditional rendering
    expect(panel).toContain('rightPanelTab !== "activity" && "hidden"')
    expect(panel).toContain('rightPanelTab !== "files" && "hidden"')
    expect(panel).toContain('rightPanelTab !== "memory" && "hidden"')
  })

  it("shows the Orchestrator section on every route without remounting the panel", () => {
    const panel = code("components/workbench/persistent-right-panel.tsx")
    expect(panel).toContain("useOrchestratorWorkers()")
    // Tabs and Activity / Files stay bot-page only; the section renders on any route
    expect(panel).toMatch(/\{route && \(\s*<div className="flex h-14/)
    // The <aside> stays inside its 336px column
    const aside = panel.slice(panel.indexOf("<aside"))
    const asideClass = aside
      .slice(0, aside.indexOf(">"))
      .match(/className="([^"]+)"/)?.[1]
    expect(asideClass?.split(" ")).toEqual(
      expect.arrayContaining(["shrink-0", "min-w-0", "overflow-hidden"])
    )
    const orchStart = panel.indexOf("{orchestrator && (")
    const orchEnd = panel.indexOf("{orchestrator}", orchStart)
    const orchWrapper = panel.slice(orchStart, orchEnd)
    expect(orchStart).toBeLessThan(
      panel.indexOf('rightPanelTab !== "activity" && "hidden"')
    )
    // On bot pages the Orchestrator section shows only on Activity (stays mounted via hidden);
    // on non-bot routes it fills the panel at full height without tab gating
    expect(orchWrapper).toContain('route ? "max-h-[45%]" : "flex-1 pt-3"')
    expect(orchWrapper).toContain('route && rightPanelTab !== "activity" && "hidden"')
    expect(orchWrapper).not.toContain('rightPanelTab === "activity" &&')
    // Activity, Files, and Memory tabs all remain mounted after the Orchestrator wrapper
    expect(panel.lastIndexOf('rightPanelTab !== "activity" && "hidden"')).toBeGreaterThan(
      orchEnd
    )
    expect(panel.indexOf('rightPanelTab !== "files" && "hidden"')).toBeGreaterThan(
      orchEnd
    )
    expect(panel.indexOf('rightPanelTab !== "memory" && "hidden"')).toBeGreaterThan(
      orchEnd
    )
    expect(
      fs.existsSync(
        path.resolve(import.meta.dirname, "..", "app/(workspace)/o/[workerId]/page.tsx")
      )
    ).toBe(true)
  })
})

describe("cache-backed Activity / Files / Issues", () => {
  afterEach(() => {
    clearClientCache()
    vi.restoreAllMocks()
  })

  it("reads every panel from lib/client-cache and memoizes it", () => {
    for (const [file, name] of [
      ["components/workbench/activity-panel.tsx", "ActivityPanel"],
      ["components/workbench/file-viewer.tsx", "FileViewer"],
      ["components/issues/issue-view.tsx", "IssueView"],
    ] as const) {
      const source = code(file)
      expect(source).toContain('from "@/lib/client-cache"')
      expect(source).toContain("useCachedFetch(")
      expect(source).toContain(`React.memo(function ${name}(`)
    }
  })

  it("uses the documented cache keys", () => {
    expect(workersCacheKey("bot-a")).toBe("workers:bot-a")
    expect(filesTreeKey()).toBe("files:tree:")
    expect(filesTreeKey("src")).toBe("files:tree:src")
    expect(filesContentKey("src/a.ts")).toBe("files:content:src/a.ts")
    expect(issuesCacheKey()).toBe("issues:all")
    expect(issuesCacheKey("bot")).toBe("issues:bot")
    expect(ISSUE_WORKERS_CACHE_KEY).toBe("workers:all")
  })

  it("ActivityPanel polls only while visible and lists no thread links", () => {
    const source = code("components/workbench/activity-panel.tsx")
    expect(source).toContain('document.visibilityState === "visible"')
    expect(source).toContain("POLL_INTERVAL_MS = 4000")
    // One ongoing chat per bot: the panel has no Threads section to prefetch
    expect(source).not.toContain("onPrefetch")
  })

  it("keeps per-agent workers cached across agent switches (A → B → A)", async () => {
    const worker = { id: "w1", agentId: "bot-a" } as WorkerView
    const fetchA = vi.fn(async () => [worker])
    const fetchB = vi.fn(async () => [] as WorkerView[])

    await revalidateCache(workersCacheKey("bot-a"), fetchA)
    await revalidateCache(workersCacheKey("bot-b"), fetchB)

    // Switching back to A: cached workers are available synchronously and
    // a fresh entry is not refetched
    expect(getCached(workersCacheKey("bot-a"))).toEqual([worker])
    await prefetchCache(workersCacheKey("bot-a"), fetchA)
    expect(fetchA).toHaveBeenCalledTimes(1)
  })

  it("keeps the file tree and open preview across remounts", async () => {
    const tree = vi.fn(async () => ({ root: "ws", entries: [] }))
    await prefetchCache(filesTreeKey(), tree)
    setCached(filesContentKey("README.md"), { path: "README.md", content: "# hi" })

    // A remount (tab / bot / thread switch) reads the same entries without fetching
    await prefetchCache(filesTreeKey(), tree)
    expect(tree).toHaveBeenCalledTimes(1)
    expect(getCached(filesContentKey("README.md"))).toMatchObject({ content: "# hi" })
  })

  it("IssueView updates the cache optimistically on create/update/delete", () => {
    const source = code("components/issues/issue-view.tsx")
    expect(source).toContain(
      "const { mutate: setIssues, refresh: refreshIssues } = issuesQuery"
    )
    expect(source).toContain("upsert({ ...issue, status: nextStatus })")
    expect(source).toContain("onSaved={upsert}")
    expect(source).toContain("current.filter((item) => item.id !== id)")
  })

  it("IssueView stops loading when the initial issues request fails", () => {
    const source = code("components/issues/issue-view.tsx")
    expect(source).toMatch(
      /issuesQuery\.isValidating \|\| \(issuesQuery\.data === undefined && !issuesQuery\.error\)/
    )
  })

  it("ActivityPanel only refreshes once per explicit refresh bump", () => {
    const source = code("components/workbench/activity-panel.tsx")
    expect(source).toContain("lastRefreshKey.current = refreshKey")
  })

  it("re-fetches cached worker transcripts in the background", () => {
    const source = code("components/thread/thread-view.tsx")
    const body = source.slice(source.indexOf("const openWorkerInPlace"))
    const fn = body.slice(0, body.indexOf("}, [])"))
    expect(fn).not.toMatch(/if \(cached\) return/)
    expect(fn).toContain("threadMessages(worker.threadId)")
    expect(fn).toContain("setCached(threadMessagesKey(worker.threadId), fresh)")
  })
})

import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return db
}

// The app's default database, swapped for a fresh in-memory one per test
const current = vi.hoisted(() => ({ db: null as null | ReturnType<typeof openTestDb> }))

vi.mock("@/db", () => ({
  get db() {
    current.db ??= openTestDb()
    return current.db
  },
  DATA_DIR: "",
  DB_PATH: ":memory:",
}))

const { createIssuesFromReplyText, parseGhostTaskBlocks, listIssues } =
  await import("@/lib/issues")
const { createIssueTools } = await import("@/lib/agent/tools")
const { previewText, subscribe } = await import("@/lib/events")
const { splitRichAssistantText } = await import("@/components/thread/transcript")
const { OPEN_ISSUES_EVENT, TaskCard, openIssuesTab, parseTaskCardBlock } =
  await import("@/components/ghost/task-card")
const { ghostFormattingPrompt } = await import("@/lib/agent/instructions")

type DB = ReturnType<typeof openTestDb>
type Agent = typeof schema.agents.$inferSelect

let db: DB
let agent: Agent

beforeEach(() => {
  current.db = openTestDb()
  db = current.db
  agent = db
    .insert(schema.agents)
    .values({ name: "Scout", role: "Triage" })
    .returning()
    .get()
})

const fence = (tag: string, body: string) => `\`\`\`${tag}\n${body}\n\`\`\``

describe("previewText with task blocks", () => {
  const created = fence(
    "ghost-task-created",
    JSON.stringify([{ id: "i1", identifier: "GH-1", title: "Ship Ghost v0.8 launch" }])
  )

  it("summarizes a standalone ghost-task-created block", () => {
    const preview = previewText(created)
    expect(preview).toBe("Added task GH-1: Ship Ghost v0.8 launch")
    expect(preview).not.toContain("ghost-task-created")
    expect(preview).not.toMatch(/[{}[\]]/)
  })

  it("summarizes a ghost-task-created block alongside prose", () => {
    const preview = previewText(`Done!\n\n${created}\n\nAnything else?`)
    expect(preview).toBe("Done! Added task GH-1: Ship Ghost v0.8 launch Anything else?")
    expect(preview).not.toContain("ghost-task-created")
    expect(preview).not.toMatch(/[{}[\]]/)
  })

  it("lists every title when a block holds several tasks", () => {
    const many = fence(
      "ghost-task",
      JSON.stringify([{ title: "Write docs" }, { title: "Fix login" }])
    )
    expect(previewText(many)).toBe("Added 2 tasks: Write docs, Fix login")
  })

  it("leaves out the identifier when a task has none", () => {
    expect(previewText(fence("ghost-issue", JSON.stringify({ title: "Plan Q1" })))).toBe(
      "Added task Plan Q1"
    )
  })

  it("drops a malformed block instead of leaking raw JSON", () => {
    const preview = previewText(`Hi ${fence("ghost-task-created", '[{"id": broken')}`)
    expect(preview).toBe("Hi")
  })

  it("respects the max length", () => {
    expect(previewText(created, 10)).toBe("Added task…")
  })
})

describe("parseGhostTaskBlocks", () => {
  it("parses a single ghost-task object", () => {
    const { tasks, blocks } = parseGhostTaskBlocks(
      `Added it.\n\n${fence("ghost-task", '{"title":"Fix login","description":"Safari only","priority":"high","status":"todo"}')}`
    )
    expect(blocks).toHaveLength(1)
    expect(tasks).toEqual([
      {
        title: "Fix login",
        description: "Safari only",
        priority: "high",
        status: "backlog",
      },
    ])
  })

  it("parses an array of tasks, normalizing priority, status, title and labels", () => {
    const { tasks } = parseGhostTaskBlocks(
      fence(
        "ghost-task",
        JSON.stringify([
          {
            title: "One",
            priority: "urgent",
            status: "in_progress",
            labels: ["ui", " ", 3],
          },
          { title: "x".repeat(250), priority: "critical" },
          { title: "   " },
          { description: "no title" },
        ])
      )
    )
    expect(tasks).toEqual([
      { title: "One", priority: "urgent", status: "in_progress", labels: ["ui"] },
      { title: "x".repeat(200), priority: "medium", status: "backlog" },
    ])
  })

  it("accepts the ghost-issue alias, case-insensitively", () => {
    const { tasks } = parseGhostTaskBlocks(fence("Ghost-Issue", '{"title":"Alias"}'))
    expect(tasks.map((task) => task.title)).toEqual(["Alias"])
  })

  it("ignores invalid JSON and ghost-task-created blocks", () => {
    const text = [
      fence("ghost-task", "{not json"),
      fence("ghost-task-created", '[{"title":"Already saved"}]'),
      fence("json", '{"title":"Plain"}'),
    ].join("\n")
    expect(parseGhostTaskBlocks(text)).toEqual({ tasks: [], blocks: [] })
  })
})

describe("createIssuesFromReplyText", () => {
  it("creates GH-N issues for the agent and rewrites blocks as ghost-task-created", () => {
    const reply = [
      "On it.",
      fence("ghost-task", '{"title":"First task"}'),
      "And:",
      fence("ghost-issue", '[{"title":"Second task","priority":"low","labels":["ops"]}]'),
    ].join("\n")

    const { created, text } = createIssuesFromReplyText(reply, agent.id, db)

    expect(
      created.map((issue) => [issue.identifier, issue.title, issue.agentId])
    ).toEqual([
      ["GH-1", "First task", agent.id],
      ["GH-2", "Second task", agent.id],
    ])
    expect(listIssues({}, db)).toHaveLength(2)
    expect(text).not.toMatch(/```ghost-(task|issue)\n/)
    const cards = [...text.matchAll(/```ghost-task-created\n([\s\S]*?)\n```/g)].map(
      (match) => JSON.parse(match[1])
    )
    expect(cards).toEqual([
      [
        {
          id: created[0].id,
          identifier: "GH-1",
          title: "First task",
          status: "backlog",
          priority: "medium",
          labels: [],
        },
      ],
      [
        {
          id: created[1].id,
          identifier: "GH-2",
          title: "Second task",
          status: "backlog",
          priority: "low",
          labels: ["ops"],
        },
      ],
    ])
    expect(text.startsWith("On it.")).toBe(true)
  })

  it("leaves text without valid blocks unchanged", () => {
    const reply = `Nothing to save.\n${fence("ghost-task", "nope")}`
    expect(createIssuesFromReplyText(reply, agent.id, db)).toEqual({
      created: [],
      text: reply,
    })
  })

  it("emits issues-changed for each issue saved to the app database", () => {
    const events: unknown[] = []
    const stop = subscribe((event) => events.push(event))
    try {
      const { created } = createIssuesFromReplyText(
        fence("ghost-task", '[{"title":"A"},{"title":"B"}]'),
        null
      )
      expect(events).toEqual(
        created.map((issue) => ({
          type: "issues-changed",
          issueId: issue.id,
          identifier: issue.identifier,
          action: "created",
          via: "web",
        }))
      )
    } finally {
      stop()
    }
  })
})

describe("createIssueTools", () => {
  // Runs a tool's execute as the AI SDK would, typed by its own schema
  function call<I, O>(
    t: { execute?: (input: I, options: never) => PromiseLike<O> | O | AsyncIterable<O> },
    input: I
  ): Promise<O> {
    const options = { toolCallId: "call", messages: [], context: {} }
    return Promise.resolve(t.execute!(input, options as never) as PromiseLike<O> | O)
  }
  const toolsFor = () => createIssueTools({ current: () => agent, threadId: "t" })

  it("issue_create saves an issue assigned to the current agent and emits", async () => {
    const events: { type: string; action?: string }[] = []
    const stop = subscribe((event) => events.push(event))
    try {
      const result = await call(toolsFor().issue_create, {
        title: "Write docs",
        priority: "high",
        status: "backlog",
        labels: ["docs"],
      })
      expect(result).toMatchObject({
        identifier: "GH-1",
        title: "Write docs",
        status: "backlog",
        priority: "high",
        labels: ["docs"],
      })
      expect(listIssues({ agentId: agent.id })).toHaveLength(1)
      expect(events).toMatchObject([{ type: "issues-changed", action: "created" }])
    } finally {
      stop()
    }
  })

  it("issue_list lists all issues, or only the agent's own", async () => {
    const tools = toolsFor()
    await call(tools.issue_create, {
      title: "Mine",
      priority: "medium",
      status: "backlog",
    })
    db.insert(schema.issues).values({ identifier: "GH-9", title: "Someone else's" }).run()

    const all = await call(tools.issue_list, { onlyMine: false })
    expect(all.issues.map((issue) => issue.title).sort()).toEqual([
      "Mine",
      "Someone else's",
    ])
    const mine = await call(tools.issue_list, { onlyMine: true })
    expect(mine.issues.map((issue) => issue.identifier)).toEqual(["GH-1"])
  })

  it("issue_update changes an issue by identifier or id", async () => {
    const tools = toolsFor()
    const created = await call(tools.issue_create, {
      title: "Draft",
      priority: "medium",
      status: "backlog",
    })
    const byIdentifier = await call(tools.issue_update, {
      identifier: "gh-1",
      status: "done",
      title: "Final",
    })
    expect(byIdentifier).toMatchObject({
      identifier: "GH-1",
      status: "done",
      title: "Final",
    })
    const byId = await call(tools.issue_update, { id: created.id, priority: "urgent" })
    expect(byId).toMatchObject({ priority: "urgent", status: "done" })
  })

  it("issue_update fails clearly for an unknown issue", async () => {
    await expect(
      call(toolsFor().issue_update, { identifier: "GH-404", status: "done" })
    ).rejects.toThrow(/No issue/)
  })
})

describe("TaskCard in the transcript", () => {
  it("splits ghost-task-created and ghost-task blocks into task-card segments", () => {
    const segments = splitRichAssistantText(
      [
        "Added both.",
        fence("ghost-task-created", '[{"id":"a","identifier":"GH-1","title":"Ship it"}]'),
        fence("ghost-task", '{"title":"Pending"}'),
        fence("ghost-issue", "broken"),
      ].join("\n")
    )
    expect(segments).toEqual([
      { kind: "markdown", text: "Added both." },
      {
        kind: "task-card",
        items: [
          expect.objectContaining({ id: "a", identifier: "GH-1", title: "Ship it" }),
        ],
      },
      { kind: "task-card", items: [expect.objectContaining({ title: "Pending" })] },
      { kind: "markdown", text: fence("ghost-issue", "broken") },
    ])
  })

  it("parseTaskCardBlock handles objects, arrays and junk", () => {
    expect(parseTaskCardBlock('{"title":"One"}')).toMatchObject([{ title: "One" }])
    expect(parseTaskCardBlock('[{"title":"A"},{"nope":1}]')).toHaveLength(1)
    expect(parseTaskCardBlock("not json")).toBeNull()
    expect(parseTaskCardBlock("[]")).toBeNull()
  })

  it("renders the identifier, title, priority and an Open in Issues button", () => {
    const html = renderToStaticMarkup(
      React.createElement(TaskCard, {
        items: [
          { identifier: "GH-1", title: "Ship it", status: "backlog", priority: "high" },
        ],
      })
    )
    expect(html).toContain("GH-1")
    expect(html).toContain("Ship it")
    expect(html).toContain("high priority")
    expect(html).toContain("Open in Issues")
    // The card sits in a bot bubble, so it adds no background of its own
    expect(html).not.toContain("bg-[#1A1A1D]")
    expect(html).not.toContain("rounded-[20px]")
  })

  it("openIssuesTab dispatches ghost:open-issues", () => {
    const target = new EventTarget()
    const seen: string[] = []
    target.addEventListener(OPEN_ISSUES_EVENT, (event) => seen.push(event.type))
    openIssuesTab(target)
    expect(seen).toEqual(["ghost:open-issues"])
  })
})

describe("instructions", () => {
  it("tell every harness how to create tasks", () => {
    const prompt = ghostFormattingPrompt()
    expect(prompt).toContain("# Tasks & Issues")
    expect(prompt).toContain("```ghost-task")
    expect(prompt).toContain("issue_create")
  })
})

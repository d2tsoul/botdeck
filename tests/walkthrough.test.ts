import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  LATENCY_ACTIONS,
  LATENCY_LIMIT_MS,
  latencyError,
  LONG_MILESTONE_NAME,
  makeTempDirs,
  MAIN_ENTRY,
  measureLatency,
  missingDevDeps,
  newReport,
  removeTempDirs,
  runSteps,
  walkthroughEnv,
  // @ts-expect-error -- plain ESM script, no type declarations
} from "../scripts/walkthrough.mjs"
import {
  installStubClaudeBin,
  // @ts-expect-error -- plain ESM script, no type declarations
} from "../scripts/walkthrough-stub-claude.mjs"
import {
  STUB_CHUNK_DELAY_MS,
  STUB_FINAL_TEXT,
  STUB_LEARNED_MEMORY,
  STUB_LIST_MARKDOWN,
  STUB_LONG_REPLY_FIRST_LINE,
  STUB_LONG_REPLY_MARKER,
  STUB_MEMORY_EXTRACT_MARKER,
  startStubModel,
  stubReply,
  turnHasToolResult,
  // @ts-expect-error -- plain ESM script, no type declarations
} from "../scripts/walkthrough-stub-model.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")

type Chunk = {
  choices: Array<{
    delta: {
      content?: string
      tool_calls?: Array<{ function: { name: string; arguments: string } }>
    }
    finish_reason: string | null
  }>
}

// POSTs to the stub and returns each SSE payload with the time it arrived
async function stream(url: string, messages: unknown[]) {
  const res = await fetch(`${url}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "walkthrough-stub", stream: true, messages }),
  })
  expect(res.status).toBe(200)
  expect(res.headers.get("content-type")).toContain("text/event-stream")
  const events: Array<{ at: number; data: string }> = []
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let end
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const frame = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      if (frame.startsWith("data: "))
        events.push({ at: Date.now(), data: frame.slice(6) })
    }
  }
  expect(events.at(-1)?.data).toBe("[DONE]")
  return events
    .slice(0, -1)
    .map((event) => ({ at: event.at, chunk: JSON.parse(event.data) as Chunk }))
    .filter(({ chunk }) => chunk.choices.length > 0)
}

const texts = (chunks: Array<{ chunk: Chunk }>) =>
  chunks.flatMap(({ chunk }) => chunk.choices[0].delta.content || [])

describe("walkthrough stub model", () => {
  let stub: { url: string; close: () => Promise<void> } | null = null
  afterEach(async () => {
    await stub?.close()
    stub = null
  })

  it("streams step one as 5+ paced text chunks, then an issue_list call", async () => {
    expect(STUB_CHUNK_DELAY_MS).toBe(600)
    stub = await startStubModel({ chunkDelayMs: 40 })
    expect(stub!.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/)
    const chunks = await stream(stub!.url, [{ role: "user", content: "hi" }])
    const textChunks = chunks.filter(({ chunk }) => chunk.choices[0].delta.content)
    expect(textChunks.length).toBeGreaterThanOrEqual(5)
    for (let i = 1; i < textChunks.length; i++) {
      expect(textChunks[i].at - textChunks[i - 1].at).toBeGreaterThanOrEqual(30)
    }
    const callIndex = chunks.findIndex(({ chunk }) => chunk.choices[0].delta.tool_calls)
    const lastText = chunks.indexOf(textChunks.at(-1)!)
    expect(callIndex).toBeGreaterThan(lastText)
    expect(chunks[callIndex].chunk.choices[0].delta.tool_calls![0].function).toEqual({
      name: "issue_list",
      arguments: "{}",
    })
    expect(chunks.at(-1)!.chunk.choices[0].finish_reason).toBe("tool_calls")
    expect(texts(chunks).join("")).not.toContain(STUB_FINAL_TEXT)
  })

  it("streams the final text and list markdown once the turn has a tool message", async () => {
    stub = await startStubModel({ chunkDelayMs: 40 })
    const chunks = await stream(stub!.url, [
      { role: "user", content: "hi" },
      { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function" }] },
      { role: "tool", tool_call_id: "c1", content: "[]" },
    ])
    expect(texts(chunks).join("")).toBe(`${STUB_FINAL_TEXT}\n\n${STUB_LIST_MARKDOWN}`)
    expect(STUB_LIST_MARKDOWN).toMatch(/^- \*\*[^*]+\*\*/m)
    expect(STUB_LIST_MARKDOWN.match(/^- /gm)?.length).toBeGreaterThanOrEqual(2)
    expect(STUB_LIST_MARKDOWN.match(/^\d+\. /gm)?.length).toBeGreaterThanOrEqual(2)
    expect(chunks.some(({ chunk }) => chunk.choices[0].delta.tool_calls)).toBe(false)
    expect(chunks.at(-1)!.chunk.choices[0].finish_reason).toBe("stop")
  })

  it("streams a long ~80-paragraph reply starting with STUB_LONG_REPLY_FIRST_LINE when given the marker after the tool round-trip", () => {
    const prompt = `Please answer (${STUB_LONG_REPLY_MARKER})`
    const stepOne = stubReply({
      messages: [{ role: "user", content: prompt }],
    }) as Chunk[]
    expect(stepOne.some((p) => p.choices?.[0]?.delta?.tool_calls)).toBe(true)

    const stepTwo = stubReply({
      messages: [
        { role: "user", content: prompt },
        { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function" }] },
        { role: "tool", tool_call_id: "c1", content: "[]" },
      ],
    }) as Chunk[]
    const fullText = stepTwo.map((p) => p.choices?.[0]?.delta?.content ?? "").join("")
    expect(fullText.startsWith(STUB_LONG_REPLY_FIRST_LINE)).toBe(true)
    const paragraphs = fullText.split("\n\n").filter(Boolean)
    expect(paragraphs.length).toBeGreaterThanOrEqual(75)
    expect(paragraphs.length).toBeLessThanOrEqual(85)
    expect(stepTwo.some((p) => p.choices?.[0]?.delta?.tool_calls)).toBe(false)
  })

  it("starts each new turn at step one, ignoring earlier turns' tool results", () => {
    const earlier = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "", tool_calls: [{ id: "c1" }] },
      { role: "tool", content: "[]" },
      { role: "assistant", content: STUB_FINAL_TEXT },
    ]
    expect(turnHasToolResult([...earlier, { role: "user", content: "again" }])).toBe(
      false
    )
    expect(
      turnHasToolResult([
        ...earlier,
        { role: "user", content: "again" },
        { role: "assistant", content: "", tool_calls: [{ id: "c2" }] },
        { role: "tool", content: "[]" },
        { role: "user", content: "a steer" },
      ])
    ).toBe(true)
  })

  it("answers 404 for other paths", async () => {
    stub = await startStubModel({ chunkDelayMs: 0 })
    const res = await fetch(`${stub!.url}/embeddings`, { method: "POST", body: "{}" })
    expect(res.status).toBe(404)
  })

  it("returns deterministic JSON for XIRYN_MEMORY_EXTRACT requests", async () => {
    stub = await startStubModel({ chunkDelayMs: 0 })
    const prompt = [
      STUB_MEMORY_EXTRACT_MARKER,
      "Existing memories:",
      "(none)",
      "Owner message:",
      "I prefer answers in Russian",
      "Assistant reply:",
      "Sure.",
    ].join("\n")

    const res = await fetch(`${stub!.url}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "walkthrough-stub",
        stream: false,
        messages: [{ role: "user", content: prompt }],
      }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toContain("application/json")
    const payload = (await res.json()) as {
      choices: Array<{ message: { content: string } }>
    }
    expect(JSON.parse(payload.choices[0].message.content)).toEqual({
      items: [{ content: STUB_LEARNED_MEMORY }],
    })

    // Non-matching prompts return an empty items list
    const emptyRes = await fetch(`${stub!.url}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "walkthrough-stub",
        stream: false,
        messages: [
          {
            role: "user",
            content: `${STUB_MEMORY_EXTRACT_MARKER}\nOwner message:\nHello from the walkthrough.`,
          },
        ],
      }),
    })
    const emptyPayload = (await emptyRes.json()) as {
      choices: Array<{ message: { content: string } }>
    }
    expect(JSON.parse(emptyPayload.choices[0].message.content)).toEqual({ items: [] })
  })
})

describe("/walkthrough-error", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const render = async () => {
    const { default: Page } = await import("@/app/(workspace)/walkthrough-error/page")
    return () => Page()
  }

  it("throws its fixed error only when XIRYN_WALKTHROUGH=1", async () => {
    vi.stubEnv("XIRYN_WALKTHROUGH", "1")
    expect(await render()).toThrow(/^Walkthrough test error/)
  })

  it("is a 404 otherwise", async () => {
    for (const value of [undefined, "0", "true"]) {
      if (value === undefined) vi.stubEnv("XIRYN_WALKTHROUGH", undefined)
      else vi.stubEnv("XIRYN_WALKTHROUGH", value)
      const run = await render()
      let thrown: unknown
      try {
        run()
      } catch (error) {
        thrown = error
      }
      expect((thrown as { digest?: string }).digest).toMatch(/404/)
      expect(String((thrown as Error).message)).not.toMatch(/Walkthrough test error/)
    }
  })

  it("shows a Copy button for the error on the workspace error screen", () => {
    const source = fs.readFileSync(path.join(ROOT, "app/(workspace)/error.tsx"), "utf8")
    expect(source).toContain("<CopyErrorButton")
    expect(source).toContain('data-testid="error-copy"')
    expect(source).toContain('data-testid="error-message"')
  })
})

describe("electron main walkthrough env", () => {
  const main = fs.readFileSync(path.join(ROOT, "electron/main.mjs"), "utf8")

  it("reads XIRYN_PORT, defaulting to 6796", () => {
    expect(main).toContain("const PORT = Number(process.env.XIRYN_PORT) || 6796")
    expect(main).toContain("port: PORT,")
    expect(main).not.toContain("port: 6796")
  })

  it("moves userData and logs under XIRYN_USER_DATA_DIR before the single-instance lock", () => {
    expect(main).toContain("process.env.XIRYN_USER_DATA_DIR")
    const setUserData = main.indexOf('app.setPath("userData"')
    const setLogs = main.indexOf("app.setAppLogsPath(")
    expect(setUserData).toBeGreaterThan(0)
    expect(setLogs).toBeGreaterThan(0)
    for (const later of [
      "app.requestSingleInstanceLock()",
      'app.getPath("logs")',
      'app.getPath("userData")',
    ]) {
      expect(main.indexOf(later)).toBeGreaterThan(Math.max(setUserData, setLogs))
    }
  })
})

describe("scripts/walkthrough.mjs", () => {
  it("sizes the window to 1280x800 right after firstWindow", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const first = script.indexOf("electronApp.firstWindow(")
    const resize = script.indexOf("setContentSize(1280, 800)")
    expect(first).toBeGreaterThan(-1)
    expect(resize).toBeGreaterThan(first)
    expect(script).toContain("BrowserWindow.getAllWindows()[0].setContentSize(1280, 800)")
  })

  it("checks in send-reply that the composer ends above innerHeight", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const step = script.slice(
      script.indexOf('name: "send-reply"'),
      script.indexOf('name: "steer"')
    )
    expect(step).toContain('testId(page, "composer").boundingBox()')
    expect(step).toContain("page.evaluate(() => window.innerHeight)")
    expect(step).toMatch(/bottom <= innerHeight/)
    const composer = fs.readFileSync(
      path.join(ROOT, "components/thread/composer.tsx"),
      "utf8"
    )
    expect(composer).toContain('data-testid="composer"')
  })

  it("checks in send-reply that the to-do list is its own bubble and saves send-reply.png", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const step = script.slice(
      script.indexOf('name: "send-reply"'),
      script.indexOf('name: "steer"')
    )
    const wait = step.indexOf(`page.locator('[data-bubble="todo"]').last().waitFor()`)
    expect(wait).toBeGreaterThan(step.indexOf('testId(page, "message-copy")'))
    expect(step).toContain(`document.querySelectorAll('[data-bubble="text"]')`)
    expect(step).toContain("el.textContent.includes(finalText)")
    expect(step).toContain("todo !== text && !text.contains(todo)")
    expect(step).toContain("STUB_FINAL_TEXT)")
    expect(step).toContain(
      "the to-do list is not its own bubble apart from the reply text"
    )
    expect(step.indexOf("send-reply.png")).toBeGreaterThan(wait)
    expect(step).toContain("listStyleType")
    expect(step).toContain("lists.firstCounter === '\"1\"'")
    expect(step).toContain("send-reply-lists.png")
  })

  it("checks in steer that one bot-thinking sits after the mid-turn message and above the composer before steer-indicator.png", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const step = script.slice(
      script.indexOf('name: "steer"'),
      script.indexOf('name: "paste-picture"')
    )
    const singleIndicator = step.indexOf("indicatorCount === 1")
    const afterUser = step.indexOf("Node.DOCUMENT_POSITION_FOLLOWING")
    const composerBox = step.indexOf('testId(page, "composer").boundingBox()')
    const bottomCheck = step.indexOf("indicatorBox.bottom <= indicatorBox.composerTop")
    const heightCheck = step.indexOf("indicatorBox.box.height > 0")
    const screenshot = step.indexOf("steer-indicator.png")
    expect(step).toContain('testId(page, "bot-thinking")')
    expect(singleIndicator).toBeGreaterThan(-1)
    expect(afterUser).toBeGreaterThan(-1)
    expect(composerBox).toBeGreaterThan(-1)
    expect(bottomCheck).toBeGreaterThan(-1)
    expect(heightCheck).toBeGreaterThan(-1)
    expect(screenshot).toBeGreaterThan(singleIndicator)
    expect(screenshot).toBeGreaterThan(afterUser)
    expect(screenshot).toBeGreaterThan(composerBox)
    expect(screenshot).toBeGreaterThan(bottomCheck)
    expect(screenshot).toBeGreaterThan(heightCheck)
  })

  it("checks in stop that the send slot holds only Stop while busy and saves stop-busy.png", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const step = script.slice(
      script.indexOf('name: "stop"'),
      script.indexOf('name: "issues"')
    )
    expect(step).toContain("stop-busy.png")
    expect(step).toContain('expectOneSendSlotButton("Stop the agent")')
    expect(step.indexOf('expectOneSendSlotButton("Stop the agent")')).toBeLessThan(
      step.indexOf('measure(\n          "stop"')
    )
    expect(step.lastIndexOf('expectOneSendSlotButton("Send")')).toBeGreaterThan(
      step.indexOf('measure(\n          "stop"')
    )
    expect(script).toContain(`page.locator('[data-testid="composer-send"] button')`)
    expect(script).toMatch(/\(await buttons\.count\(\)\) === 1/)
  })

  it("checks in stop, after Send is back, that no empty bot bubble is left", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const step = script.slice(
      script.indexOf('name: "stop"'),
      script.indexOf('name: "issues"')
    )
    const check = step.indexOf(`document.querySelectorAll('[data-testid="bot-bubble"]')`)
    expect(check).toBeGreaterThan(step.lastIndexOf('expectOneSendSlotButton("Send")'))
    expect(step).toContain('el.innerText.trim() !== ""')
    expect(step).toContain('el.querySelector("img")')
    expect(step).toContain("an empty bot bubble is left after Stop")
  })

  it("checks in milestone-filter, right after move-issue, that the label fits or ellipsizes", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const moveIssue = script.indexOf('name: "move-issue"')
    const milestone = script.indexOf('name: "milestone-filter"')
    expect(moveIssue).toBeGreaterThan(-1)
    expect(milestone).toBeGreaterThan(moveIssue)
    // No other step sits between them
    expect(script.slice(moveIssue + 1, milestone)).not.toMatch(/\n {6}name: "/)
    const step = script.slice(milestone, script.indexOf('name: "create-issue"'))
    expect(step).toContain("scrollWidth")
    expect(step).toContain("clientWidth")
    expect(step).toContain('"ellipsis"')
    expect(step).toContain("selectOption({ label: LONG_MILESTONE_NAME })")
    expect(step).toContain('selectOption("")')
    const seed = script.slice(
      script.indexOf("async function seed("),
      script.indexOf("function killPortListener(")
    )
    expect(seed).toContain('post("/api/milestones", { name: LONG_MILESTONE_NAME })')
  })

  it("seeds a long milestone name the API accepts", () => {
    expect(LONG_MILESTONE_NAME.length).toBeGreaterThan(60)
    expect(LONG_MILESTONE_NAME.length).toBeLessThanOrEqual(80)
  })

  it("runs a step's after() once its screenshot is taken", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "walkthrough-after-"))
    const order: string[] = []
    try {
      const result = await runSteps(
        [
          {
            name: "one",
            run: async () => order.push("run"),
            after: async () => order.push("after"),
          },
        ],
        {
          page: { waitForLoadState: async () => {} },
          outDir,
          capture: async () => order.push("capture"),
          settleMs: 0,
        }
      )
      expect(order).toEqual(["run", "capture", "after"])
      expect(result.failed).toBe(false)
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true })
    }
  })

  it("opens the pasted picture in the viewer between paste-picture and copy-reply", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const paste = script.indexOf('name: "paste-picture"')
    const open = script.indexOf('name: "open-picture"')
    const copy = script.indexOf('name: "copy-reply"')
    expect(paste).toBeGreaterThan(-1)
    expect(open).toBeGreaterThan(paste)
    expect(copy).toBeGreaterThan(open)
    // Nothing else sits between paste-picture and open-picture
    expect(script.slice(paste, open).match(/name: "/g)).toHaveLength(1)
    const step = script.slice(open, copy)
    expect(step).toContain('testId(page, "composer-thumbnail").first().click()')
    expect(step).toContain('testId(page, "image-viewer")')
    expect(step).toContain('page.keyboard.press("+")')
    expect(step).toContain("Copy picture")
    expect(step).toContain('clipboard.has("image/png")')
    expect(step).toContain('"open-picture.png"')
    expect(step).toContain('page.keyboard.press("Escape")')
    expect(step).toContain('state: "detached"')
  })

  it("places react-reply right after copy-reply and saves react-reply.png", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const copy = script.indexOf('name: "copy-reply"')
    const react = script.indexOf('name: "react-reply"')
    const stop = script.indexOf('name: "stop"')
    expect(copy).toBeGreaterThan(-1)
    expect(react).toBeGreaterThan(copy)
    expect(stop).toBeGreaterThan(react)
    // Nothing else sits between copy-reply and react-reply
    expect(script.slice(copy, react).match(/name: "/g)).toHaveLength(1)
    const step = script.slice(react, stop)
    expect(step).toContain('testId(page, "message-react")')
    expect(step).toContain('data-testid="reaction-option"')
    expect(step).toContain('testId(page, "message-reaction")')
    expect(step).toContain('"react-reply.png"')
  })

  it("places long-reply-anchor right after react-reply and before add-to-chat and saves long-reply-anchor.png", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const react = script.indexOf('name: "react-reply"')
    const anchor = script.indexOf('name: "long-reply-anchor"')
    const addToChat = script.indexOf('name: "add-to-chat"')
    expect(react).toBeGreaterThan(-1)
    expect(anchor).toBeGreaterThan(react)
    expect(addToChat).toBeGreaterThan(anchor)
    expect(script.slice(react + 1, anchor)).not.toMatch(/\n {6}name: "/)
    expect(script.slice(anchor + 1, addToChat)).not.toMatch(/\n {6}name: "/)
    const step = script.slice(anchor, addToChat)
    expect(step).toContain("STUB_LONG_REPLY_MARKER")
    expect(step).toContain("STUB_LONG_REPLY_FIRST_LINE")
    expect(step).toContain('testId(page, "composer-stop")')
    expect(step).toContain('state: "detached"')
    expect(step).toContain("Scroll to latest")
    expect(step).toContain('"long-reply-anchor.png"')
  })

  it("launches electron/main.mjs", () => {
    expect(MAIN_ENTRY).toBe(path.join(ROOT, "electron", "main.mjs"))
  })

  it("makes fresh temp folders, never data/", async () => {
    const dirs = await makeTempDirs()
    try {
      const tmp = fs.realpathSync(os.tmpdir())
      for (const dir of [dirs.dataDir, dirs.userDataDir, dirs.stubBinDir]) {
        expect(fs.realpathSync(dir).startsWith(tmp + path.sep)).toBe(true)
        expect(fs.readdirSync(dir)).toEqual([])
        expect(path.relative(ROOT, dir).startsWith("..")).toBe(true)
      }
      expect(new Set([dirs.dataDir, dirs.userDataDir, dirs.stubBinDir]).size).toBe(3)
    } finally {
      removeTempDirs(dirs)
    }
    expect(fs.existsSync(dirs.dataDir)).toBe(false)
    expect(fs.existsSync(dirs.userDataDir)).toBe(false)
    expect(fs.existsSync(dirs.stubBinDir)).toBe(false)
  })

  it("passes the temp folders, stub claude bin on PATH, port and stub to Ghost and drops the smoke flag", () => {
    const env = walkthroughEnv(
      {
        dataDir: "/tmp/ghost-walkthrough-data-x",
        userDataDir: "/tmp/ghost-walkthrough-profile-x",
        stubBinDir: "/tmp/ghost-walkthrough-bin-x",
        port: 51234,
        stubUrl: "http://127.0.0.1:40000/v1",
      },
      {
        PATH: "/bin",
        XIRYN_DATA_DIR: "data",
        BOTDECK_ELECTRON_SMOKE: "1",
        GHOST_SIMULATE_SIGNED_OUT_HARNESSES: "claude",
      }
    )
    expect(env).toMatchObject({
      PATH: `/tmp/ghost-walkthrough-bin-x${path.delimiter}/bin`,
      XIRYN_DATA_DIR: "/tmp/ghost-walkthrough-data-x",
      XIRYN_USER_DATA_DIR: "/tmp/ghost-walkthrough-profile-x",
      XIRYN_PORT: "51234",
      XIRYN_WALKTHROUGH: "1",
      XIRYN_SIDE_REPLY_AFTER_MS: "1000",
      CUSTOM_BASE_URL: "http://127.0.0.1:40000/v1",
    })
    expect(env.BOTDECK_ELECTRON_SMOKE).toBeUndefined()
    expect(env.GHOST_SIMULATE_SIGNED_OUT_HARNESSES).toBeUndefined()
  })

  it("never names the repo's data folder", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    expect(script).not.toMatch(/["'`]\.?\/?data\/?["'`]/)
    expect(script).toContain("fs.promises.mkdtemp(")
  })
})

describe("walkthrough latencies", () => {
  const fakePage = (ms: number | null) => ({ evaluate: vi.fn(async () => ms) })

  it("gives report.json a latencies key with every action, null until measured", () => {
    const report = newReport(new Date(0))
    expect(report).toHaveProperty("latencies")
    expect(Object.keys(report.latencies)).toEqual(LATENCY_ACTIONS)
    expect(Object.values(report.latencies).every((ms) => ms === null)).toBe(true)
    expect(JSON.parse(JSON.stringify(report)).latencies.send).toBeNull()
  })

  it("measures send, stop, switchBot, createIssue, moveIssue and workerFinish", () => {
    expect(LATENCY_ACTIONS).toEqual([
      "send",
      "stop",
      "switchBot",
      "createIssue",
      "moveIssue",
      "workerFinish",
    ])
    expect(LATENCY_LIMIT_MS).toBe(100)
  })

  it("fails a step at 100 ms or more, and when no latency was measured", () => {
    expect(latencyError("send", 12.3)).toBeNull()
    expect(latencyError("send", 99.9)).toBeNull()
    expect(latencyError("send", 100)).toMatch(/send: 100 ms/)
    expect(latencyError("stop", 250)).toMatch(/limit 100 ms/)
    expect(latencyError("moveIssue", null)).toMatch(/no latency measured/)
  })

  it("records the latency and passes the step when it is under budget", async () => {
    const latencies = newReport().latencies
    await expect(
      measureLatency(fakePage(8.04), latencies, "send", { css: "x" }, { appears: "y" })
    ).resolves.toBe(8)
    expect(latencies.send).toBe(8)
  })

  it("records the latency and fails the step when it is 100 ms or more", async () => {
    const latencies = newReport().latencies
    await expect(
      measureLatency(
        fakePage(140),
        latencies,
        "createIssue",
        { css: "x" },
        { appears: "y" }
      )
    ).rejects.toThrow(/createIssue: 140 ms/)
    expect(latencies.createIssue).toBe(140)
  })

  it("reports a missing latency as null and fails the step", async () => {
    const latencies = newReport().latencies
    await expect(
      measureLatency(fakePage(null), latencies, "stop", { css: "x" }, { gone: "y" })
    ).rejects.toThrow(/no latency measured/)
    expect(latencies.stop).toBeNull()
  })

  it("times each action inside the page with a MutationObserver and performance.now()", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    expect(script).toContain("new MutationObserver")
    expect(script).toContain("performance.now()")
    expect(script).toContain("target.click()")
    expect(script).toMatch(/page\.route\("\*\*\/api\/issues"/)
  })
})

describe("walkthrough runSteps", () => {
  let outDir = ""
  afterEach(() => {
    if (outDir) fs.rmSync(outDir, { recursive: true, force: true })
  })

  it("runs and screenshots every step after one throws, and fails the run", async () => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), "walkthrough-steps-"))
    const page = {
      waitForLoadState: vi.fn(async () => {}),
      screenshot: vi.fn(async ({ path: file }: { path: string }) =>
        fs.writeFileSync(file, "png")
      ),
    }
    const ran: string[] = []
    const step = (name: string, fail = false) => ({
      name,
      run: async () => {
        ran.push(name)
        if (fail) throw new Error(`${name} broke on purpose`)
      },
    })
    const seen: string[] = []
    const result = await runSteps([step("one"), step("two", true), step("three")], {
      page,
      outDir,
      settleMs: 0,
      onStep: (entry: { name: string }) => seen.push(entry.name),
    })
    expect(ran).toEqual(["one", "two", "three"])
    expect(seen).toEqual(["01-one", "02-two", "03-three"])
    expect(result.failed).toBe(true)
    expect(result.steps).toEqual([
      { name: "01-one", ok: true, screenshot: "01-one.png" },
      {
        name: "02-two",
        ok: false,
        error: "two broke on purpose",
        screenshot: "02-two.png",
      },
      { name: "03-three", ok: true, screenshot: "03-three.png" },
    ])
    expect(fs.readdirSync(outDir).sort()).toEqual([
      "01-one.png",
      "02-two.png",
      "03-three.png",
    ])
  })

  it("passes when every step passes", async () => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), "walkthrough-steps-"))
    const page = { waitForLoadState: async () => {}, screenshot: async () => {} }
    const result = await runSteps([{ name: "only", run: async () => {} }], {
      page,
      outDir,
      settleMs: 0,
    })
    expect(result.failed).toBe(false)
  })
})

describe("walkthrough missingDevDeps", () => {
  let root = ""
  afterEach(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true })
  })
  const FILES = [
    "electron/package.json",
    "electron/path.txt",
    "@playwright/test/package.json",
  ]
  const makeRoot = (skip?: string) => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "walkthrough-deps-"))
    for (const file of FILES) {
      if (file === skip) continue
      const full = path.join(root, "node_modules", file)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, "{}")
    }
    return root
  }

  it("returns nothing when electron, its binary and @playwright/test are there", () => {
    expect(missingDevDeps(makeRoot())).toEqual([])
  })

  it.each([
    ["electron/package.json", "electron"],
    ["electron/path.txt", "electron"],
    ["@playwright/test/package.json", "@playwright/test"],
  ])("names the package when %s is missing", (file, name) => {
    expect(missingDevDeps(makeRoot(file))).toEqual([name])
  })

  it("tells the user how to install them, in the header and before launch", () => {
    const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")
    const header = script.slice(0, script.indexOf("import "))
    expect(header).toContain("npm install --include=dev")
    expect(header).toContain("node node_modules/electron/install.js")
    expect(script.indexOf("missingDevDeps(ROOT)")).toBeLessThan(
      script.indexOf("_electron.launch(")
    )
  })
})

describe("walkthrough steps match the app", () => {
  const script = fs.readFileSync(path.join(ROOT, "scripts/walkthrough.mjs"), "utf8")

  it('no longer waits for steer-part or a "You steered" note', () => {
    expect(script).not.toContain("steer-part")
    expect(script).not.toContain("You steered")
    expect(script).not.toContain("STEER_TEXT")
  })

  it("seeds two bots and no Ghost worker", () => {
    const seed = script.slice(
      script.indexOf("async function seed("),
      script.indexOf("function killPortListener")
    )
    expect(seed).toContain("secondAgentId")
    expect(seed.match(/insert\.run\(/g)).toHaveLength(1)
    expect(seed).toMatch(/\[agentId, BOT_NAME\],\s*\[secondAgentId, SECOND_BOT_NAME\]/)
    expect(seed).not.toContain('source: "ghost"')
  })

  it("captures first-run-setup.png, first-run-signin.png and first-run-bot.png before seed() and checks them in the first-run-setup step", () => {
    const waitSetup = script.indexOf(
      `page.locator('[data-slot="first-run-setup"]').waitFor(`
    )
    const saveShot = script.indexOf(`path.join(outDir, "first-run-setup.png")`)
    const signInNav = script.indexOf("/?simulateHarnesses=signed-out")
    const signInShot = script.indexOf(`path.join(outDir, "first-run-signin.png")`)
    const botNav = script.indexOf("/?simulateHarnesses=ready")
    const botShot = script.indexOf(`path.join(outDir, "first-run-bot.png")`)
    const seedCall = script.indexOf("await seed(")
    expect(waitSetup).toBeGreaterThan(-1)
    expect(saveShot).toBeGreaterThan(waitSetup)
    expect(signInNav).toBeGreaterThan(saveShot)
    expect(signInShot).toBeGreaterThan(signInNav)
    expect(botNav).toBeGreaterThan(signInShot)
    expect(botShot).toBeGreaterThan(botNav)
    expect(seedCall).toBeGreaterThan(botShot)
    const stepIdx = script.indexOf('name: "first-run-setup"')
    expect(stepIdx).toBeGreaterThan(-1)
    const step = script.slice(stepIdx, script.indexOf('name: "sidebar-bots"'))
    expect(step).toContain("first-run-setup.png")
    expect(step).toContain("first-run-signin.png")
    expect(step).toContain("first-run-bot.png")
    expect(step).toContain('[data-slot="first-run-setup"]')
  })

  it("includes coding-agents and coding-agents-signed-out steps saving both screenshots", () => {
    const missingIdx = script.indexOf('name: "coding-agents"')
    const signedOutIdx = script.indexOf('name: "coding-agents-signed-out"')
    expect(missingIdx).toBeGreaterThan(-1)
    expect(signedOutIdx).toBeGreaterThan(missingIdx)
    expect(script).toContain("/settings?simulateHarnesses=missing")
    expect(script).toContain("/settings?simulateHarnesses=signed-out")
    expect(script).toContain("settings-coding-agents.png")
    expect(script).toContain("settings-signed-out.png")
  })

  it("includes chat-sign-in step saving chat-sign-in.png", () => {
    const idx = script.indexOf('name: "chat-sign-in"')
    expect(idx).toBeGreaterThan(-1)
    expect(script).toContain("chat-sign-in.png")
    expect(script).toContain("Sign in to Claude Code")
  })

  it("includes answer-while-working step asserting side-reply while composer-stop and one bot-thinking show", () => {
    const idx = script.indexOf('name: "answer-while-working"')
    expect(idx).toBeGreaterThan(-1)
    const step = script.slice(idx, script.indexOf('name: "error-copy"'))
    expect(step).toContain("STUB_CLAUDE_SIDE_REPLY_TEXT")
    expect(step).toContain('testId(page, "composer-stop")')
    expect(step).toContain('testId(page, "bot-thinking")')
    expect(step).toContain("indicatorCount === 1")
    expect(step).toContain("answer-while-working.png")
  })

  it("includes batch-idle, batch-before-text, and batch-while-working steps with screenshots", () => {
    for (const [name, screenshot] of [
      ["batch-idle", "batch-idle.png"],
      ["batch-before-text", "batch-before-text.png"],
      ["batch-while-working", "batch-while-working.png"],
    ] as const) {
      expect(script).toContain(`name: "${name}"`)
      expect(script).toContain(screenshot)
    }
  })

  it("includes grouped-messages step after batch-idle and before batch-before-text with height check and screenshot", () => {
    const batchIdleIdx = script.indexOf('name: "batch-idle"')
    const groupedIdx = script.indexOf('name: "grouped-messages"')
    const batchBeforeIdx = script.indexOf('name: "batch-before-text"')
    expect(batchIdleIdx).toBeGreaterThan(-1)
    expect(groupedIdx).toBeGreaterThan(batchIdleIdx)
    expect(batchBeforeIdx).toBeGreaterThan(groupedIdx)
    const step = script.slice(groupedIdx, batchBeforeIdx)
    expect(step).toContain("grouped-messages.png")
    expect(step).toContain("3 * maxBubbleHeight + 12")
    expect(step).toContain("groupHeight <= maxGroupHeight")
  })

  it("includes memory-panel step opening Memory tab, hiding Orchestrator, adding, editing, deleting with Undo toast, and saving memory-panel.png", () => {
    const idx = script.indexOf('name: "memory-panel"')
    expect(idx).toBeGreaterThan(-1)
    const step = script.slice(idx, script.indexOf('name: "memory-learn"'))
    expect(step).toContain('getByRole("button", { name: "Memory" })')
    expect(step).toContain('getByRole("region", { name: "Orchestrator" })')
    expect(step).toContain("Orchestrator section should not be visible on the Memory tab")
    expect(step).toContain('testId(page, "memory-add-input")')
    expect(step).toContain('testId(page, "memory-edit-input")')
    expect(step).toContain('getByTestId("memory-delete")')
    expect(step).toContain('getByRole("button", { name: "Undo" })')
    expect(step).toContain("memory-panel.png")
  })

  it("includes memory-learn step sending the Russian preference, clicking Remembered, hiding Orchestrator, and focusing the Memory item", () => {
    const idx = script.indexOf('name: "memory-learn"')
    expect(idx).toBeGreaterThan(-1)
    const step = script.slice(idx, script.indexOf('name: "memory-recall"'))
    expect(step).toContain("I prefer answers in Russian")
    expect(step).toContain('testId(page, "memory-saved-line")')
    expect(step).toContain("Remembered:")
    expect(step).toContain('getByRole("region", { name: "Orchestrator" })')
    expect(step).toContain("Orchestrator section should not be visible on the Memory tab")
    expect(step).toContain('data-memory-id="${memoryId}"')
    expect(step).toContain("memory-learn.png")
  })

  it("includes search-messages step searching a stub word, clicking the first result, waiting for highlight and saving search-messages.png", () => {
    const idx = script.indexOf('name: "search-messages"')
    expect(idx).toBeGreaterThan(-1)
    const step = script.slice(idx, script.indexOf('name: "update-check"'))
    expect(step).toContain('testId(page, "message-search-result")')
    expect(step).toContain('[data-highlighted="true"]')
    expect(step).toContain("search-messages.png")
  })

  it.skipIf(process.platform === "win32")(
    "walkthrough stub claude toggles auth status via its flag file",
    () => {
      const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "stub-claude-test-"))
      try {
        const stub = installStubClaudeBin(binDir)
        const signedIn = JSON.parse(
          execFileSync(stub.wrapper, ["auth", "status", "--json"], { encoding: "utf8" })
        )
        expect(signedIn).toEqual({ loggedIn: true, subscriptionType: "max" })
        fs.writeFileSync(stub.signedOutFlag, "1")
        const signedOut = JSON.parse(
          execFileSync(stub.wrapper, ["auth", "status", "--json"], { encoding: "utf8" })
        )
        expect(signedOut).toEqual({ loggedIn: false })
      } finally {
        fs.rmSync(binDir, { recursive: true, force: true })
      }
    }
  )
})

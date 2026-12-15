// `npm run walkthrough`: opens the real Ghost Electron app from this repo,
// clicks through each main feature and saves one screenshot per step plus a
// report.json under walkthrough/<timestamp>/. Builds nothing: run
// `npm run build` first.
//
// Each run gets a throwaway data folder, its own Electron profile and a free
// port, so it never touches data/, ~/Library/Application Support/Ghost or a
// Ghost that is already running. The test bot talks to a local stub model
// (scripts/walkthrough-stub-model.mjs): no network, no cost.

import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { STUB_FINAL_TEXT, STUB_MODEL, startStubModel } from "./walkthrough-stub-model.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const MAIN_ENTRY = path.join(ROOT, "electron", "main.mjs")
export const MAX_DURATION_MS = 180_000
const STEP_TIMEOUT_MS = 45_000
const BOT_NAME = "Walkthrough Bot"
export const ISSUE_TITLES = ["Walkthrough issue one", "Walkthrough issue two"]
const WORKER_TITLE = "Walkthrough worker"
const GHOST_WORKER_TITLE = "Walkthrough Ghost worker"
const NEW_ISSUE_TITLE = "Walkthrough new issue"
const FAILING_ISSUE_TITLE = "Walkthrough issue the server refuses"
const STEER_TEXT = "Walkthrough steer: please mention the steer."
// A 1×1 transparent PNG
const PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="

// Two new folders under the OS temp dir: the Ghost data dir and the
// Electron profile. Never data/ in the repo.
export async function makeTempDirs() {
  const dataDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "ghost-walkthrough-data-")
  )
  const userDataDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "ghost-walkthrough-profile-")
  )
  return { dataDir, userDataDir }
}

export function removeTempDirs({ dataDir, userDataDir } = {}) {
  for (const dir of [dataDir, userDataDir]) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
}

// The env Ghost is launched with: only the temp folders, the free port and
// the stub model; any desktop smoke flag from the shell is dropped
export function walkthroughEnv(
  { dataDir, userDataDir, port, stubUrl },
  base = process.env
) {
  const env = { ...base }
  delete env.BOTDECK_ELECTRON_SMOKE
  return {
    ...env,
    XIRYN_DATA_DIR: dataDir,
    XIRYN_USER_DATA_DIR: userDataDir,
    XIRYN_PORT: String(port),
    XIRYN_WALKTHROUGH: "1",
    CUSTOM_BASE_URL: stubUrl,
    CUSTOM_API_KEY: "walkthrough",
  }
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

// Click-to-visible budget for each optimistic action, measured inside the page
export const LATENCY_LIMIT_MS = 100
export const LATENCY_ACTIONS = [
  "send",
  "stop",
  "switchBot",
  "createIssue",
  "moveIssue",
  "workerFinish",
]

export function newReport(startedAt = new Date()) {
  return {
    startedAt: startedAt.toISOString(),
    durationMs: 0,
    steps: [],
    latencies: Object.fromEntries(LATENCY_ACTIONS.map((action) => [action, null])),
    pageErrors: [],
    consoleErrors: [],
  }
}

// Why a latency fails its step, or null when it is within budget
export function latencyError(action, ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms))
    return `${action}: no latency measured`
  if (ms >= LATENCY_LIMIT_MS)
    return `${action}: ${ms} ms from click to screen (limit ${LATENCY_LIMIT_MS} ms)`
  return null
}

// Runs in the page: stamps performance.now(), fires a DOM click() or Enter on
// `trigger`, and resolves once any `expect` condition holds (a MutationObserver
// watches the DOM). Resolves to null when nothing changes within timeoutMs.
function measureInPage({ trigger, expect, timeoutMs }) {
  const find = ({ css, text }) =>
    [...document.querySelectorAll(css)].find(
      (el) => (!text || el.textContent?.includes(text)) && el.getClientRects().length > 0
    ) ?? null
  const count = (css) => document.querySelectorAll(css).length
  const target = find(trigger)
  if (!target) return Promise.resolve(null)
  const checks = expect.map((condition) => {
    if (condition.appears) {
      const before = count(condition.appears)
      return () => count(condition.appears) > before
    }
    if (condition.gone) return () => count(condition.gone) === 0
    if (condition.attr) {
      const read = () => find(condition)?.getAttribute(condition.attr) ?? null
      const before = read()
      return () => read() !== before
    }
    const before = location.href
    return () => location.href !== before
  })
  const done = () => checks.some((check) => check())
  return new Promise((resolve) => {
    let start = 0
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      observer.disconnect()
      clearTimeout(timer)
      resolve(value)
    }
    const observer = new MutationObserver(() => {
      if (done()) finish(performance.now() - start)
    })
    observer.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    })
    const timer = setTimeout(() => finish(null), timeoutMs)
    start = performance.now()
    if (trigger.key) {
      target.focus()
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: trigger.key,
          bubbles: true,
          cancelable: true,
        })
      )
    } else {
      target.click()
    }
    if (done()) finish(performance.now() - start)
  })
}

// Records latencies[action] and throws when it is missing or over budget
export async function measureLatency(page, latencies, action, trigger, expect) {
  const raw = await page.evaluate(measureInPage, {
    trigger,
    expect: Array.isArray(expect) ? expect : [expect],
    timeoutMs: 5_000,
  })
  const ms = typeof raw === "number" ? Math.round(raw * 10) / 10 : null
  latencies[action] = ms
  const error = latencyError(action, ms)
  if (error) throw new Error(error)
  return ms
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(check, { timeoutMs = 60_000, what = "condition" } = {}) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await sleep(250)
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

// Seeds the bot straight into the database, then issues and a worker
// through the local API with the data dir's api.token
async function seed({ dataDir, baseUrl }) {
  const dbPath = path.join(dataDir, "xiryn.db")
  const tokenPath = path.join(dataDir, "api.token")
  await waitFor(() => fs.existsSync(dbPath) && fs.existsSync(tokenPath), {
    what: "xiryn.db and api.token in the temp data dir",
  })
  const { default: Database } = await import("better-sqlite3")
  const db = new Database(dbPath)
  const agentId = `walkthrough-${randomUUID().slice(0, 8)}`
  try {
    db.pragma("busy_timeout = 5000")
    const now = Date.now()
    db.prepare(
      "INSERT INTO agents (id, name, role, model, glyph, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(
      agentId,
      BOT_NAME,
      "Walkthrough",
      `custom/${STUB_MODEL}`,
      "walkthrough",
      now,
      now
    )
  } finally {
    db.close()
  }

  const token = fs.readFileSync(tokenPath, "utf8").trim()
  const post = async (pathname, body) => {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok)
      throw new Error(`POST ${pathname} → ${res.status} ${JSON.stringify(data)}`)
    return data
  }
  const issues = []
  for (const title of ISSUE_TITLES) {
    const data = await post("/api/issues", { title, agentId })
    issues.push(data.issue ?? data)
  }
  const data = await post("/api/workers", {
    agentId,
    source: "orchestrator",
    title: WORKER_TITLE,
  })
  const worker = data.worker ?? data
  assert(typeof worker?.id === "string", "POST /api/workers returned no worker id")
  // A Ghost worker (not the orchestrator's) offers "Mark finished"
  const ghost = await post("/api/workers", {
    agentId,
    source: "ghost",
    title: GHOST_WORKER_TITLE,
  })
  const ghostWorker = ghost.worker ?? ghost
  assert(
    typeof ghostWorker?.id === "string",
    "POST /api/workers returned no Ghost worker"
  )
  return { agentId, issues, workerId: worker.id, ghostWorkerId: ghostWorker.id }
}

// Last resort when the app could not stop its server: free the port
function killPortListener(port) {
  if (!port || process.platform === "win32") return
  try {
    const pids = execFileSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], {
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean)
    for (const pid of pids) process.kill(Number(pid), "SIGTERM")
  } catch {}
}

const testId = (page, id) => page.getByTestId(id)
const visibleTestId = (page, id) => page.getByTestId(id).locator("visible=true").first()

function buildSteps(ctx) {
  const { page, electronApp, baseUrl, latencies } = ctx
  const measure = (action, trigger, expect) =>
    measureLatency(page, latencies, action, trigger, expect)
  const optimisticRow = '[data-testid="issue-row"][data-optimistic]'
  const submitIssue = async (title) => {
    await visibleTestId(page, "issue-new").click()
    const dialog = page.getByRole("dialog").first()
    await dialog.getByPlaceholder("What needs to be done").fill(title)
  }
  const steer = () => testId(page, "steer-part").filter({ hasText: STEER_TEXT })
  const clipboardText = () =>
    electronApp.evaluate(({ clipboard }) => clipboard.readText())
  const send = async (text, { viaEnter = false } = {}) => {
    const input = testId(page, "composer-input")
    await input.fill(text)
    if (viaEnter) await input.press("Enter")
    else await testId(page, "composer-send").click()
  }

  return [
    {
      name: "app-opens",
      run: async () => {
        await page.waitForLoadState("domcontentloaded")
        assert(
          page.url().startsWith(baseUrl),
          `window is on ${page.url()}, not ${baseUrl}`
        )
      },
    },
    {
      name: "sidebar-bots",
      run: async () => {
        await testId(page, "bot-item").filter({ hasText: BOT_NAME }).first().waitFor()
      },
    },
    {
      name: "open-chat",
      run: async () => {
        await measure("switchBot", { css: '[data-testid="bot-item"]', text: BOT_NAME }, [
          { url: true },
          { appears: '[data-testid="bot-item"][aria-current="page"]' },
        ])
        await page.waitForURL(`**/a/${ctx.agentId}**`)
        await testId(page, "composer-input").waitFor()
      },
    },
    {
      name: "send-reply",
      run: async () => {
        await testId(page, "composer-input").fill("Hello from the walkthrough.")
        await measure(
          "send",
          { css: '[data-testid="composer-input"]', key: "Enter" },
          { appears: '[data-testid="user-message"]' }
        )
        // Proof: the user bubble and the thinking dot, before any reply
        await visibleTestId(page, "bot-thinking")
          .waitFor({ timeout: 5_000 })
          .then(() =>
            page.screenshot({ path: path.join(ctx.outDir, "send-optimistic.png") })
          )
          .catch(() => {})
        await waitFor(async () => (await page.getByText(STUB_FINAL_TEXT).count()) >= 1, {
          timeoutMs: 30_000,
          what: `the reply "${STUB_FINAL_TEXT}"`,
        })
        await testId(page, "message-copy").last().waitFor()
      },
    },
    {
      name: "steer",
      run: async () => {
        const replies = await page.getByText(STUB_FINAL_TEXT).count()
        await send("Walkthrough, list the issues again.")
        // Step one streams for ~4 s; steer while it is still going
        await sleep(1_500)
        await send(STEER_TEXT, { viaEnter: true })
        await steer().first().waitFor({ timeout: 30_000 })
        await waitFor(
          async () => (await page.getByText(STUB_FINAL_TEXT).count()) > replies,
          {
            timeoutMs: 30_000,
            what: "the steered reply to finish",
          }
        )
        const note = (await steer().first().textContent()) ?? ""
        assert(note.includes("You steered"), `steer was not read: "${note}"`)
      },
    },
    {
      name: "paste-picture",
      run: async () => {
        await testId(page, "composer-input").evaluate((input, base64) => {
          const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
          const data = new DataTransfer()
          data.items.add(new File([bytes], "pixel.png", { type: "image/png" }))
          input.focus()
          input.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData: data,
              bubbles: true,
              cancelable: true,
            })
          )
        }, PIXEL_PNG)
        await testId(page, "composer-thumbnail").first().waitFor()
      },
    },
    {
      name: "copy-reply",
      run: async () => {
        await page.bringToFront()
        await testId(page, "message-copy").last().click()
        const text = await waitFor(
          async () => {
            const value = await clipboardText()
            return value.includes(STUB_FINAL_TEXT) ? value : null
          },
          { timeoutMs: 5_000, what: "the reply on the clipboard" }
        )
        assert(text.includes(STUB_FINAL_TEXT), "clipboard is missing the reply")
      },
    },
    {
      name: "stop",
      run: async () => {
        // Drop the picture the paste step left, so this turn is text only
        const remove = page.getByRole("button", { name: "Remove picture" })
        while ((await remove.count()) > 0) await remove.first().click()
        await send("Walkthrough, list the issues and then stop.")
        await testId(page, "composer-stop").first().waitFor()
        await measure(
          "stop",
          { css: '[data-testid="composer-stop"] button' },
          { gone: '[data-testid="composer-stop"]' }
        )
        await testId(page, "composer-send").first().waitFor()
      },
    },
    {
      name: "issues",
      run: async () => {
        await visibleTestId(page, "issues-tab").click()
        for (const title of ISSUE_TITLES) {
          await testId(page, "issue-row").filter({ hasText: title }).first().waitFor()
        }
        await testId(page, "issue-row")
          .filter({ hasText: ISSUE_TITLES[0] })
          .first()
          .click()
        await page.getByRole("dialog").first().waitFor()
      },
    },
    {
      name: "move-issue",
      run: async () => {
        await page.keyboard.press("Escape")
        await page.getByRole("dialog").first().waitFor({ state: "hidden" })
        const title = ISSUE_TITLES[1]
        await measure(
          "moveIssue",
          {
            css: `[data-testid="issue-row"][aria-label*="${title}"] button[aria-label^="Change status"]`,
          },
          { css: '[data-testid="issue-row"]', text: title, attr: "aria-label" }
        )
      },
    },
    {
      name: "create-issue",
      run: async () => {
        await submitIssue(NEW_ISSUE_TITLE)
        await measure(
          "createIssue",
          { css: '[role="dialog"] button[type="submit"]' },
          { appears: optimisticRow }
        )
        // The server's issue replaces the temporary row
        await testId(page, "issue-row")
          .filter({ hasText: NEW_ISSUE_TITLE })
          .and(page.locator(":not([data-optimistic])"))
          .first()
          .waitFor()
        await waitFor(async () => (await page.locator(optimisticRow).count()) === 0, {
          timeoutMs: 10_000,
          what: "the temporary issue row to be replaced",
        })
      },
    },
    {
      name: "create-issue-fails",
      run: async () => {
        await page.route("**/api/issues", (route) =>
          route.request().method() === "POST"
            ? route.fulfill({ status: 500 })
            : route.continue()
        )
        try {
          await submitIssue(FAILING_ISSUE_TITLE)
          await page.locator('[role="dialog"] button[type="submit"]').first().click()
          await page.getByRole("button", { name: "Copy error" }).first().waitFor()
          await waitFor(
            async () =>
              (await page.locator(optimisticRow).count()) === 0 &&
              (await testId(page, "issue-row")
                .filter({ hasText: FAILING_ISSUE_TITLE })
                .count()) === 0,
            { timeoutMs: 10_000, what: "the temporary issue row to be removed" }
          )
          // The dialog reopens with what was typed
          const typed = await page
            .getByRole("dialog")
            .first()
            .getByPlaceholder("What needs to be done")
            .inputValue()
          assert(typed === FAILING_ISSUE_TITLE, `the dialog reopened with "${typed}"`)
        } finally {
          await page.unroute("**/api/issues")
        }
      },
    },
    {
      name: "worker-finish",
      run: async () => {
        await page.keyboard.press("Escape")
        await page.goto(`${baseUrl}/a/${ctx.agentId}?worker=${ctx.ghostWorkerId}`)
        await testId(page, "worker-finish").first().waitFor()
        await measure(
          "workerFinish",
          { css: '[data-testid="worker-finish"]' },
          { appears: '[data-testid="worker-status"][data-status="finished"]' }
        )
      },
    },
    {
      name: "worker-session",
      run: async () => {
        await page.keyboard.press("Escape")
        const row = page.locator(
          `[data-testid="worker-row"][data-worker-id="${ctx.workerId}"]`
        )
        await row.first().click()
        await page.waitForURL(`**/o/${ctx.workerId}**`)
      },
    },
    {
      name: "settings",
      run: async () => {
        await visibleTestId(page, "settings-link").click()
        await page.waitForURL("**/settings**")
      },
    },
    {
      name: "error-copy",
      expectsErrors: true,
      run: async () => {
        await page.goto(`${baseUrl}/walkthrough-error`)
        const shown = ((await testId(page, "error-message").textContent()) ?? "").trim()
        assert(shown, "the error screen shows no message")
        await page.bringToFront()
        await testId(page, "error-copy").click()
        await waitFor(async () => (await clipboardText()).includes(shown), {
          timeoutMs: 5_000,
          what: "the error message on the clipboard",
        })
      },
    },
    {
      name: "update-check",
      run: async () => {
        const status = await page.evaluate(
          async () => (await fetch("/api/updates")).status
        )
        assert(status >= 200 && status < 300, `/api/updates returned ${status}`)
        const unexpected = ctx.pageErrors.filter((error) => !error.expected)
        assert(
          unexpected.length === 0,
          `page errors: ${unexpected.map((e) => e.message).join(" | ")}`
        )
      },
    },
  ]
}

const withTimeout = (promise, ms, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${what} took over ${ms / 1000}s`)), ms).unref()
    ),
  ])

export async function runWalkthrough({ outRoot = path.join(ROOT, "walkthrough") } = {}) {
  const startedAt = new Date()
  const outDir = path.join(outRoot, startedAt.toISOString().replace(/:/g, "-"))
  fs.mkdirSync(outDir, { recursive: true })
  const report = newReport(startedAt)
  const ctx = {
    pageErrors: [],
    currentStep: null,
    latencies: report.latencies,
    outDir,
  }
  let dirs = null
  let stub = null
  let electronApp = null
  let port = null
  let launchError = null

  try {
    dirs = await makeTempDirs()
    stub = await startStubModel()
    port = await freePort()
    ctx.baseUrl = `http://127.0.0.1:${port}`
    const { _electron } = await import("@playwright/test")
    electronApp = await _electron.launch({
      args: [MAIN_ENTRY],
      cwd: ROOT,
      env: walkthroughEnv({ ...dirs, port, stubUrl: stub.url }),
      timeout: 150_000,
    })
    ctx.electronApp = electronApp
    const page = await electronApp.firstWindow({ timeout: 150_000 })
    ctx.page = page
    page.on("pageerror", (error) => {
      const entry = { step: ctx.currentStep, message: String(error?.message ?? error) }
      report.pageErrors.push(entry)
      ctx.pageErrors.push({ ...entry, expected: ctx.currentStepExpectsErrors === true })
    })
    page.on("console", (message) => {
      if (message.type() === "error")
        report.consoleErrors.push({ step: ctx.currentStep, message: message.text() })
    })
    // The first window lands on / once the unlock redirect is done
    await page.waitForURL((url) => !url.pathname.startsWith("/unlock"), {
      timeout: 120_000,
    })
    await page.waitForLoadState("domcontentloaded")
    Object.assign(ctx, await seed({ dataDir: dirs.dataDir, baseUrl: ctx.baseUrl }))
    await page.reload()
    await page.waitForLoadState("domcontentloaded")
  } catch (error) {
    launchError = error
    report.steps.push({
      name: "launch",
      ok: false,
      error: String(error?.stack ?? error),
      screenshot: null,
    })
  }

  if (!launchError) {
    const steps = buildSteps(ctx)
    for (const [index, step] of steps.entries()) {
      const name = `${String(index + 1).padStart(2, "0")}-${step.name}`
      const screenshot = path.join(outDir, `${name}.png`)
      ctx.currentStep = name
      ctx.currentStepExpectsErrors = step.expectsErrors === true
      let error = null
      try {
        await withTimeout(step.run(), STEP_TIMEOUT_MS, name)
        // Let animations and fetches settle before the picture
        await ctx.page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {})
        await sleep(300)
      } catch (caught) {
        error = caught
      }
      try {
        await ctx.page.screenshot({ path: screenshot })
      } catch (caught) {
        error ??= caught
      }
      report.steps.push({
        name,
        ok: !error,
        ...(error && { error: String(error?.message ?? error) }),
        screenshot: path.relative(outDir, screenshot),
      })
      console.log(
        `${error ? "✗" : "✓"} ${name}${error ? `: ${error.message ?? error}` : ""}`
      )
      if (error) break
    }
    ctx.currentStep = null
  }

  // Always close the app (which stops its server), the stub and temp folders
  try {
    await electronApp?.close()
  } catch {}
  killPortListener(port)
  try {
    await stub?.close()
  } catch {}
  removeTempDirs(dirs ?? {})

  report.durationMs = Date.now() - startedAt.getTime()
  const failed = report.steps.some((step) => !step.ok)
  const tooSlow = report.durationMs > MAX_DURATION_MS
  if (tooSlow) report.timeoutExceeded = true
  fs.writeFileSync(
    path.join(outDir, "report.json"),
    `${JSON.stringify(report, null, 2)}\n`
  )
  console.log(
    `walkthrough ${failed || tooSlow ? "FAILED" : "passed"} in ${Math.round(report.durationMs / 1000)}s → ${path.relative(ROOT, outDir)}`
  )
  return { report, outDir, exitCode: failed || tooSlow ? 1 : 0 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runWalkthrough().then(
    ({ exitCode }) => process.exit(exitCode),
    (error) => {
      console.error(error)
      process.exit(1)
    }
  )
}

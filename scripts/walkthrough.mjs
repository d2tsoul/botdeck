// `npm run walkthrough`: opens the real Ghost Electron app from this repo,
// clicks through each main feature and saves one screenshot per step plus a
// report.json under walkthrough/<timestamp>/. Builds nothing: run
// `npm run build` first.
//
// Needs the dev packages electron (with its downloaded binary) and
// @playwright/test. If either is missing, run
//   npm install --include=dev
//   node node_modules/electron/install.js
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

import {
  installStubClaudeBin,
  STUB_CLAUDE_FINAL_TEXT,
  STUB_CLAUDE_SIDE_REPLY_TEXT,
  STUB_CLAUDE_START_TEXT,
} from "./walkthrough-stub-claude.mjs"
import {
  STUB_FINAL_TEXT,
  STUB_LEARNED_MEMORY,
  STUB_LONG_REPLY_FIRST_LINE,
  STUB_LONG_REPLY_MARKER,
  STUB_MODEL,
  STUB_RECALL_REPLY,
  startStubModel,
} from "./walkthrough-stub-model.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const MAIN_ENTRY = path.join(ROOT, "electron", "main.mjs")
export const MAX_DURATION_MS = 180_000
const STEP_TIMEOUT_MS = 45_000
const BOT_NAME = "Walkthrough Bot"
const SECOND_BOT_NAME = "Walkthrough Second Bot"
export const ISSUE_TITLES = ["Walkthrough issue one", "Walkthrough issue two"]
const WORKER_TITLE = "Walkthrough worker"
const GHOST_WORKER_TITLE = "Walkthrough Ghost worker"
const NEW_ISSUE_TITLE = "Walkthrough new issue"
// Longer than the milestone filter is wide, so its label must end in "…"
export const LONG_MILESTONE_NAME =
  "Walkthrough milestone with a name far too long to fit the filter"
const FAILING_ISSUE_TITLE = "Walkthrough issue the server refuses"
// Sent while the bot is still answering; it joins the conversation as is
const MID_ANSWER_TEXT = "Walkthrough, also mention the second issue."

const TABLE_CLASS = (() => {
  const src = fs.readFileSync(
    path.join(ROOT, "components", "ghost", "markdown-cards.tsx"),
    "utf8"
  )
  const match = src.match(/export const TABLE_CLASS\s*=\s*"([^"]+)"/)
  if (!match) throw new Error("TABLE_CLASS not found in markdown-cards.tsx")
  return match[1]
})()

export const DEV_DEPS_FIX = [
  "npm install --include=dev",
  "node node_modules/electron/install.js",
]

// The dev packages the walkthrough needs that are missing under root:
// electron (its package or its downloaded binary) and @playwright/test
export function missingDevDeps(root = ROOT) {
  const has = (...parts) => fs.existsSync(path.join(root, "node_modules", ...parts))
  const missing = []
  if (!has("electron", "package.json") || !has("electron", "path.txt"))
    missing.push("electron")
  if (!has("@playwright", "test", "package.json")) missing.push("@playwright/test")
  return missing
}

// Two new folders under the OS temp dir: the Ghost data dir and the
// Electron profile. Never data/ in the repo.
export async function makeTempDirs() {
  const dataDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "ghost-walkthrough-data-")
  )
  const userDataDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "ghost-walkthrough-profile-")
  )
  const stubBinDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "ghost-walkthrough-bin-")
  )
  return { dataDir, userDataDir, stubBinDir }
}

export function removeTempDirs({ dataDir, userDataDir, stubBinDir } = {}) {
  for (const dir of [dataDir, userDataDir, stubBinDir]) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
}

// The env Ghost is launched with: only the temp folders, the free port and
// the stub model; any desktop smoke flag from the shell is dropped
export function walkthroughEnv(
  { dataDir, userDataDir, stubBinDir, port, stubUrl },
  base = process.env
) {
  const env = { ...base }
  delete env.BOTDECK_ELECTRON_SMOKE
  delete env.GHOST_SIMULATE_SIGNED_OUT_HARNESSES
  const pathValue = stubBinDir
    ? `${stubBinDir}${path.delimiter}${env.PATH ?? ""}`
    : env.PATH
  return {
    ...env,
    ...(pathValue !== undefined ? { PATH: pathValue } : {}),
    XIRYN_DATA_DIR: dataDir,
    XIRYN_USER_DATA_DIR: userDataDir,
    XIRYN_PORT: String(port),
    XIRYN_WALKTHROUGH: "1",
    XIRYN_SIDE_REPLY_AFTER_MS: "1000",
    XIRYN_STEER_BATCH_MS: "500",
    XIRYN_CLAUDE_INPUT_IDLE_MS: "3000",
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
    whisperEnsureRequests: [],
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

// POSTs JSON to the local API with the data dir's api.token
async function apiPost({ baseUrl, token }, pathname, body) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`POST ${pathname} → ${res.status} ${JSON.stringify(data)}`)
  return data
}

// Seeds two bots straight into the database, then issues and a worker
// through the local API with the data dir's api.token
async function seed({ dataDir, baseUrl }) {
  const dbPath = path.join(dataDir, "xiryn.db")
  const tokenPath = path.join(dataDir, "api.token")
  await waitFor(() => fs.existsSync(dbPath) && fs.existsSync(tokenPath), {
    what: "xiryn.db and api.token in the temp data dir",
  })
  const { default: Database } = await import("better-sqlite3")
  const db = new Database(dbPath)
  const newId = () => `walkthrough-${randomUUID().slice(0, 8)}`
  const agentId = newId()
  const secondAgentId = newId()
  try {
    db.pragma("busy_timeout = 5000")
    const now = Date.now()
    const insert = db.prepare(
      "INSERT INTO agents (id, name, role, model, glyph, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    for (const [id, name] of [
      [agentId, BOT_NAME],
      [secondAgentId, SECOND_BOT_NAME],
    ]) {
      insert.run(id, name, "Walkthrough", `custom/${STUB_MODEL}`, "walkthrough", now, now)
    }
  } finally {
    db.close()
  }

  const token = fs.readFileSync(tokenPath, "utf8").trim()
  const post = (pathname, body) => apiPost({ baseUrl, token }, pathname, body)
  const issues = []
  for (const title of ISSUE_TITLES) {
    const data = await post("/api/issues", { title, agentId })
    issues.push(data.issue ?? data)
  }
  await post("/api/milestones", { name: LONG_MILESTONE_NAME })
  const data = await post("/api/workers", {
    agentId,
    source: "orchestrator",
    title: WORKER_TITLE,
  })
  const worker = data.worker ?? data
  assert(typeof worker?.id === "string", "POST /api/workers returned no worker id")
  return { agentId, secondAgentId, issues, workerId: worker.id, token }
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

// page.screenshot crops a zoomed window to its CSS size; take the whole
// window from Electron instead
async function captureWindow(electronApp, file) {
  const png = await electronApp.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage())
      .toPNG()
      .toString("base64")
  )
  fs.writeFileSync(file, Buffer.from(png, "base64"))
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
  const clipboardText = () =>
    electronApp.evaluate(({ clipboard }) => clipboard.readText())
  const send = async (text, { viaEnter = false } = {}) => {
    const input = testId(page, "composer-input")
    await input.fill(text)
    if (viaEnter) await input.press("Enter")
    else await testId(page, "composer-send").click()
  }
  // The send slot holds exactly one button: Send when idle, Stop while busy
  const expectOneSendSlotButton = (label) =>
    waitFor(
      async () => {
        const buttons = page.locator('[data-testid="composer-send"] button')
        return (
          (await buttons.count()) === 1 &&
          (await buttons.first().getAttribute("aria-label")) === label
        )
      },
      { timeoutMs: 5_000, what: `one "${label}" button in the send slot` }
    )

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
      name: "first-run-setup",
      run: async () => {
        for (const file of [
          "first-run-setup.png",
          "first-run-signin.png",
          "first-run-bot.png",
        ]) {
          const shot = path.join(ctx.outDir, file)
          assert(fs.existsSync(shot), `${file} was not saved on fresh launch`)
        }
        await page.goto(`${baseUrl}/`)
        await page.waitForLoadState("domcontentloaded")
        assert(
          (await page.locator('[data-slot="first-run-setup"]').count()) === 0,
          "first-run setup still appeared after bots were seeded"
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
        // The app opens on the only chat, so start on the second bot's
        await page.goto(`${baseUrl}/a/${ctx.secondAgentId}`)
        await page
          .locator(
            `[data-testid="bot-item"][href="/a/${ctx.secondAgentId}"][aria-current="page"]`
          )
          .first()
          .waitFor()
        await measure(
          "switchBot",
          { css: `[data-testid="bot-item"][href="/a/${ctx.agentId}"]` },
          { url: true }
        )
        await page.waitForURL(`**/a/${ctx.agentId}**`)
        await testId(page, "composer-input").waitFor()
        const composerText = (await testId(page, "composer").textContent()) ?? ""
        assert(
          composerText.includes("Return to send · Shift + Return for a new line"),
          `composer hint missing, got: "${composerText}"`
        )
        assert(
          !composerText.includes("Downloading Whisper medium"),
          `composer unexpectedly shows Whisper download line: "${composerText}"`
        )
      },
    },
    {
      name: "edit-bot-dblclick",
      run: async () => {
        // Double-clicking the active bot opens its settings and stays in its chat
        await page
          .locator(`[data-testid="bot-item"][href="/a/${ctx.agentId}"]`)
          .first()
          .dblclick()
        const dialog = page.getByRole("dialog").filter({ hasText: "Edit bot" })
        await dialog.waitFor()
        // Proof: the filled Edit bot dialog, once its open animation settles
        await dialog.evaluate((el) =>
          Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished))
        )
        await page.screenshot({ path: path.join(ctx.outDir, "edit-bot-dblclick.png") })
        await page.keyboard.press("Escape")
        await dialog.waitFor({ state: "hidden" })
        await page.waitForURL(`**/a/${ctx.agentId}**`)
        await page
          .locator(
            `[data-testid="bot-item"][href="/a/${ctx.agentId}"][aria-current="page"]`
          )
          .first()
          .waitFor()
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
        // The to-do list is its own bubble, apart from the reply's text bubble
        await page.locator('[data-bubble="todo"]').last().waitFor()
        const ownBubble = await page.evaluate((finalText) => {
          const todo = [...document.querySelectorAll('[data-bubble="todo"]')].at(-1)
          const text = [...document.querySelectorAll('[data-bubble="text"]')].find((el) =>
            el.textContent.includes(finalText)
          )
          return Boolean(todo && text && todo !== text && !text.contains(todo))
        }, STUB_FINAL_TEXT)
        assert(
          ownBubble,
          "the to-do list is not its own bubble apart from the reply text"
        )
        const readMessageTypography = () =>
          page.evaluate((tableClass) => {
            const composer = document.querySelector('[data-testid="composer-input"]')
            const user =
              [...document.querySelectorAll('[data-testid="user-message"]')]
                .at(-1)
                ?.querySelector(".whitespace-pre-wrap") ?? null
            const bot = [
              ...document.querySelectorAll(
                '[data-testid="bot-bubble"][data-bubble="text"] .prose-xiryn'
              ),
            ].at(-1)
            const lastBotBubble = [
              ...document.querySelectorAll('[data-testid="bot-bubble"]'),
            ].at(-1)
            if (!composer || !user || !bot || !lastBotBubble) {
              return {
                missing: {
                  composer: !composer,
                  user: !user,
                  bot: !bot,
                  lastBotBubble: !lastBotBubble,
                },
              }
            }
            const table = document.createElement("table")
            table.className = tableClass
            const tbody = document.createElement("tbody")
            const tr = document.createElement("tr")
            const td = document.createElement("td")
            td.textContent = "probe"
            tr.appendChild(td)
            tbody.appendChild(tr)
            table.appendChild(tbody)
            lastBotBubble.appendChild(table)
            try {
              const pick = (el) => {
                const style = getComputedStyle(el)
                return { fontSize: style.fontSize, lineHeight: style.lineHeight }
              }
              return {
                composer: pick(composer),
                user: pick(user),
                bot: pick(bot),
                td: pick(td),
              }
            } finally {
              table.remove()
            }
          }, TABLE_CLASS)

        const formatTypography = (label, values) =>
          `${label}: ${Object.entries(values)
            .map(([k, v]) => `${k}=${v.fontSize}/${v.lineHeight}`)
            .join(" ")}`

        const baseline = await readMessageTypography()
        assert(
          !baseline.missing,
          `missing typography elements: ${JSON.stringify(baseline.missing)}`
        )
        console.log(`  [send-reply] ${formatTypography("typography", baseline)}`)
        const baseSizes = Object.values(baseline).map((v) => v.fontSize)
        const baseLeadings = Object.values(baseline).map((v) => v.lineHeight)
        assert(
          new Set(baseSizes).size === 1,
          `font-size mismatch: ${formatTypography("baseline", baseline)}`
        )
        assert(
          new Set(baseLeadings).size === 1,
          `line-height mismatch: ${formatTypography("baseline", baseline)}`
        )

        let overridden
        await page.evaluate(() => {
          document.documentElement.style.setProperty("--message-text", "20px")
        })
        try {
          overridden = await readMessageTypography()
        } finally {
          await page.evaluate(() => {
            document.documentElement.style.removeProperty("--message-text")
          })
        }
        assert(
          !overridden.missing,
          `missing typography elements under 20px override: ${JSON.stringify(overridden.missing)}`
        )
        console.log(`  [send-reply] ${formatTypography("typography@20px", overridden)}`)
        const overSizes = Object.values(overridden).map((v) => v.fontSize)
        const overLeadings = Object.values(overridden).map((v) => v.lineHeight)
        assert(
          overSizes.every((size) => size === "20px"),
          `expected 20px everywhere under override: ${formatTypography("20px", overridden)}`
        )
        assert(
          new Set(overLeadings).size === 1,
          `line-height mismatch under 20px override: ${formatTypography("20px", overridden)}`
        )

        await page.screenshot({ path: path.join(ctx.outDir, "send-reply.png") })
        const lists = await page.evaluate(() => {
          const lastBotBubble = [
            ...document.querySelectorAll('[data-testid="bot-bubble"]'),
          ].at(-1)
          if (!lastBotBubble) return { missing: "bot-bubble" }
          const ul = lastBotBubble.querySelector("ul")
          const ol = lastBotBubble.querySelector("ol")
          const firstOlLi = ol?.querySelector(":scope > li") ?? null
          if (!ul || !ol || !firstOlLi) {
            return { missing: { ul: !ul, ol: !ol, firstOlLi: !firstOlLi } }
          }
          const beforeContent = getComputedStyle(firstOlLi, "::before").content
          const counterMatch = beforeContent.match(/^counter\(([^,)]+)/)
          let firstCounter = beforeContent
          if (counterMatch) {
            const name = counterMatch[1].trim()
            const parseCounter = (value, fallback) => {
              const m = value.match(new RegExp(`(?:^|\\s)${name}\\s+(-?\\d+)`))
              return m ? Number(m[1]) : fallback
            }
            const reset = parseCounter(getComputedStyle(ol).counterReset, 0)
            const inc = parseCounter(getComputedStyle(firstOlLi).counterIncrement, 0)
            firstCounter = JSON.stringify(String(reset + inc))
          }
          return {
            ulListStyle: getComputedStyle(ul).listStyleType,
            olListStyle: getComputedStyle(ol).listStyleType,
            firstCounter,
          }
        })
        assert(!lists.missing, `missing list elements: ${JSON.stringify(lists.missing)}`)
        assert(
          lists.ulListStyle === "none",
          `expected ul list-style-type none, got ${lists.ulListStyle}`
        )
        assert(
          lists.olListStyle === "none",
          `expected ol list-style-type none, got ${lists.olListStyle}`
        )
        assert(
          lists.firstCounter === '"1"',
          `expected first ol > li::before content to be "1", got ${lists.firstCounter}`
        )
        await page.screenshot({ path: path.join(ctx.outDir, "send-reply-lists.png") })
        await testId(page, "composer-input").fill("Same size in the chat box.")
        await page.screenshot({ path: path.join(ctx.outDir, "send-reply-typed.png") })
        await testId(page, "composer-input").fill("")
        // The whole composer stays above the bottom edge of the window
        const box = await testId(page, "composer").boundingBox()
        const innerHeight = await page.evaluate(() => window.innerHeight)
        // 1.1 zoom lays out in fractional px while innerHeight is rounded
        // (800 / 1.1 = 727.27 -> 727), so compare whole pixels
        const bottom = box ? Math.floor(box.y + box.height) : Infinity
        assert(
          bottom <= innerHeight,
          `the composer ends at ${bottom}px, below the window's innerHeight of ${innerHeight}px`
        )
        // Idle: the send slot holds only Send
        await expectOneSendSlotButton("Send")
      },
    },
    {
      name: "steer",
      run: async () => {
        const replies = await page.getByText(STUB_FINAL_TEXT).count()
        await send("Walkthrough, list the issues again.")
        // Step one streams for ~4 s; send again while it is still going
        await testId(page, "composer-stop").first().waitFor()
        await sleep(1_500)
        // While it answers, Stop replaces Send; Return still sends
        assert(
          await testId(page, "composer-stop").first().isVisible(),
          "the answer ended before the mid-answer send"
        )
        assert(
          !(await page.locator('button[aria-label="Send"]').first().isVisible()),
          "Send shows next to Stop while the bot answers"
        )
        await send(MID_ANSWER_TEXT, { viaEnter: true })
        // It shows as a plain user message while the answer still runs
        await testId(page, "user-message")
          .filter({ hasText: MID_ANSWER_TEXT })
          .first()
          .waitFor({ timeout: 5_000 })
        assert(
          await testId(page, "composer-stop").first().isVisible(),
          "the answer stopped before the mid-answer message showed"
        )
        const indicators = testId(page, "bot-thinking")
        const indicatorCount = await indicators.count()
        assert(
          indicatorCount === 1,
          `expected 1 bot-thinking indicator, found ${indicatorCount}`
        )
        const indicatorAfterUser = await page.evaluate((midText) => {
          const user = [...document.querySelectorAll('[data-testid="user-message"]')]
            .filter((el) => el.textContent?.includes(midText))
            .at(-1)
          const indicator = document.querySelector('[data-testid="bot-thinking"]')
          if (!user || !indicator) return false
          return Boolean(
            user.compareDocumentPosition(indicator) & Node.DOCUMENT_POSITION_FOLLOWING
          )
        }, MID_ANSWER_TEXT)
        assert(
          indicatorAfterUser,
          "bot-thinking indicator does not come after the mid-turn user message"
        )
        const indicatorBox = await waitFor(
          async () => {
            const box = await indicators.first().boundingBox()
            const composer = await testId(page, "composer").boundingBox()
            if (!box || !composer) return null
            const bottom = Math.floor(box.y + box.height)
            const composerTop = Math.ceil(composer.y)
            return box.height > 0 && bottom <= composerTop
              ? { box, bottom, composerTop }
              : null
          },
          { timeoutMs: 2_000, what: "bot-thinking indicator scrolled above the composer" }
        )
        assert(indicatorBox.box.height > 0, "bot-thinking indicator has zero height")
        assert(
          indicatorBox.bottom <= indicatorBox.composerTop,
          `bot-thinking bottom (${indicatorBox.bottom}px) is below composer top (${indicatorBox.composerTop}px)`
        )
        assert(
          await testId(page, "composer-stop").first().isVisible(),
          "the answer ended before steer-indicator.png was captured"
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "steer-indicator.png"))
        await waitFor(
          async () => (await page.getByText(STUB_FINAL_TEXT).count()) > replies,
          { timeoutMs: 30_000, what: "the reply to finish" }
        )
        const body = (await page.locator("body").textContent()) ?? ""
        assert(!/steer/i.test(body), 'the page still says "steer"')
      },
    },
    {
      name: "paste-picture",
      run: async () => {
        // 1600×1000, so the viewer fits it below 100% and can zoom in
        await testId(page, "composer-input").evaluate(async (input) => {
          const canvas = document.createElement("canvas")
          canvas.width = 1600
          canvas.height = 1000
          const ctx = canvas.getContext("2d")
          const gradient = ctx.createLinearGradient(0, 0, 1600, 1000)
          gradient.addColorStop(0, "#3B82F6")
          gradient.addColorStop(1, "#F97316")
          ctx.fillStyle = gradient
          ctx.fillRect(0, 0, 1600, 1000)
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"))
          const data = new DataTransfer()
          data.items.add(new File([blob], "walkthrough.png", { type: "image/png" }))
          input.focus()
          input.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData: data,
              bubbles: true,
              cancelable: true,
            })
          )
        })
        await testId(page, "composer-thumbnail").first().waitFor()
      },
    },
    {
      name: "open-picture",
      run: async () => {
        await testId(page, "composer-thumbnail").first().click()
        const viewer = testId(page, "image-viewer")
        await viewer.waitFor()
        const zoom = testId(page, "image-viewer-zoom")
        const percent = async () => Number.parseInt((await zoom.textContent()) ?? "", 10)
        const fit = await waitFor(async () => (await percent()) || null, {
          timeoutMs: 5_000,
          what: "the fit percent",
        })
        await page.keyboard.press("+")
        const zoomed = await waitFor(
          async () => ((await percent()) > fit ? percent() : null),
          { timeoutMs: 5_000, what: "the zoom percent to go up" }
        )
        assert(zoomed > fit, `zoom stayed at ${zoomed}% (fit ${fit}%)`)
        await electronApp.evaluate(({ clipboard }) => clipboard.clear())
        await viewer.getByRole("button", { name: "Copy picture" }).click()
        // Electron 45's main clipboard is async (no readImage): has() is the check
        await waitFor(
          async () =>
            (await electronApp.evaluate(({ clipboard }) => clipboard.has("image/png"))) ||
            null,
          { timeoutMs: 5_000, what: "the picture on the clipboard" }
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "open-picture.png"))
        await page.keyboard.press("Escape")
        await viewer.waitFor({ state: "detached", timeout: 5_000 })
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
      name: "react-reply",
      run: async () => {
        await page.locator('[data-testid="bot-bubble"]').last().hover()
        await testId(page, "message-react").last().click()
        await page.locator('[data-testid="reaction-option"][aria-label="❤️"]').click()
        await page
          .locator('[data-testid="reaction-option"]')
          .first()
          .waitFor({ state: "detached", timeout: 5_000 })
        await testId(page, "message-reaction")
          .filter({ hasText: "❤️" })
          .last()
          .waitFor({ timeout: 5_000 })
        await page.screenshot({ path: path.join(ctx.outDir, "react-reply.png") })
      },
    },
    {
      name: "long-reply-anchor",
      run: async () => {
        // Drop any picture the paste step left so the question stays compact
        const remove = page.getByRole("button", { name: "Remove picture" })
        while ((await remove.count()) > 0) await remove.first().click()
        await send(`Write a long walkthrough reply (${STUB_LONG_REPLY_MARKER}).`)
        await testId(page, "composer-stop").first().waitFor({ timeout: 10_000 })
        await testId(page, "composer-stop").waitFor({
          state: "detached",
          timeout: 30_000,
        })
        const firstLine = page.getByText(STUB_LONG_REPLY_FIRST_LINE).last()
        await firstLine.waitFor({ state: "visible", timeout: 10_000 })
        await sleep(500)
        const rectCheck = await firstLine.evaluate((el) => {
          const log = el.closest('[role="log"]')
          const scroller = log?.firstElementChild ?? log
          if (!scroller) return null
          const lineRect = el.getBoundingClientRect()
          const scrollerRect = scroller.getBoundingClientRect()
          return {
            lineTop: lineRect.top,
            lineBottom: lineRect.bottom,
            scrollerTop: scrollerRect.top,
            scrollerBottom: scrollerRect.bottom,
            inside:
              lineRect.top >= scrollerRect.top - 1 &&
              lineRect.bottom <= scrollerRect.bottom + 1,
          }
        })
        assert(
          rectCheck?.inside,
          `first line of long reply is outside the transcript viewport: ${JSON.stringify(rectCheck)}`
        )
        const scrollLatest = page.getByRole("button", { name: "Scroll to latest" })
        await scrollLatest.waitFor({ state: "visible", timeout: 5_000 })
        await page.screenshot({ path: path.join(ctx.outDir, "long-reply-anchor.png") })
      },
    },
    {
      name: "add-to-chat",
      run: async () => {
        // Drop any picture the paste step left so this turn is text + quote only
        const remove = page.getByRole("button", { name: "Remove picture" })
        while ((await remove.count()) > 0) await remove.first().click()
        const passage = await page.evaluate(() => {
          const bubble = [...document.querySelectorAll('[data-testid="bot-bubble"]')].at(
            -1
          )
          if (!bubble) throw new Error("no bot-bubble found")
          const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT)
          let node = null
          while ((node = walker.nextNode())) {
            if ((node.textContent ?? "").trim().length >= 8) break
          }
          if (!node) throw new Error("no text node in bot-bubble")
          const raw = node.textContent ?? ""
          const start = raw.search(/\S/)
          const end = Math.min(raw.length, start + Math.min(24, raw.trim().length))
          const range = document.createRange()
          range.setStart(node, start)
          range.setEnd(node, end)
          const selection = window.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
          document.dispatchEvent(new Event("selectionchange"))
          return selection?.toString().replace(/\s+/g, " ").trim() ?? ""
        })
        assert(passage.length > 0, "expected a non-empty selected passage")
        const addBtn = testId(page, "add-to-chat")
        await addBtn.waitFor({ state: "visible", timeout: 5_000 })
        await addBtn.click()
        const chip = testId(page, "composer-quote")
        await chip.waitFor({ state: "visible", timeout: 5_000 })
        const chipText = (await chip.textContent()) ?? ""
        assert(
          chipText.includes(passage),
          `composer-quote did not contain "${passage}": "${chipText}"`
        )
        await send("Can you explain this part?")
        const userQuote = testId(page, "user-message-quote").last()
        await userQuote.waitFor({ state: "visible", timeout: 5_000 })
        const quoteText = (await userQuote.textContent()) ?? ""
        assert(
          quoteText.includes(passage),
          `user-message-quote did not contain "${passage}": "${quoteText}"`
        )
        await testId(page, "composer-stop").waitFor({
          state: "detached",
          timeout: 15_000,
        })
        await page.reload({ waitUntil: "domcontentloaded" })
        const reloadedQuote = testId(page, "user-message-quote").last()
        await reloadedQuote.waitFor({ state: "visible", timeout: 10_000 })
        const reloadedText = (await reloadedQuote.textContent()) ?? ""
        assert(
          reloadedText.includes(passage),
          `reloaded user-message-quote did not contain "${passage}": "${reloadedText}"`
        )
        await reloadedQuote.scrollIntoViewIfNeeded()
        await page.screenshot({ path: path.join(ctx.outDir, "add-to-chat.png") })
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
        // Busy: the send slot holds only Stop
        await expectOneSendSlotButton("Stop the agent")
        await captureWindow(electronApp, path.join(ctx.outDir, "stop-busy.png"))
        await measure(
          "stop",
          { css: '[data-testid="composer-stop"] button' },
          { gone: '[data-testid="composer-stop"]' }
        )
        await testId(page, "composer-send").first().waitFor()
        await expectOneSendSlotButton("Send")
        // The stopped reply leaves no empty bot bubble behind
        await waitFor(
          () =>
            page.evaluate(() =>
              [...document.querySelectorAll('[data-testid="bot-bubble"]')].every(
                (el) => el.innerText.trim() !== "" || el.querySelector("img") !== null
              )
            ),
          { timeoutMs: 5_000, what: "no empty bot bubble after Stop" }
        ).catch(() => {
          throw new Error("an empty bot bubble is left after Stop")
        })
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
      name: "milestone-filter",
      run: async () => {
        const select = page.getByRole("combobox", { name: "Milestone filter" }).first()
        const label = visibleTestId(page, "milestone-filter-label")
        const fit = () =>
          label.evaluate((el) => ({
            text: el.textContent,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            textOverflow: getComputedStyle(el).textOverflow,
          }))
        // Every header control on one line, none clipped, no sideways scroll
        const oneLineHeader = async () => {
          const header = page
            .locator("div.ml-auto", { has: page.getByTestId("milestone-filter") })
            .locator("visible=true")
            .first()
          const result = await header.evaluate((row) => {
            const rowBox = row.getBoundingClientRect()
            const controls = [...row.children].map((el) => {
              const box = el.getBoundingClientRect()
              return { top: box.top, left: box.left, right: box.right }
            })
            return {
              controls,
              rowLeft: rowBox.left,
              rowRight: rowBox.right,
              scrolls: row.scrollWidth > row.clientWidth,
              pageScrolls:
                document.documentElement.scrollWidth >
                document.documentElement.clientWidth,
            }
          })
          const tops = result.controls.map((c) => c.top)
          assert(
            Math.max(...tops) - Math.min(...tops) <= 2,
            `header controls are on more than one line: ${JSON.stringify(tops)}`
          )
          assert(
            result.controls.every(
              (c) => c.left >= result.rowLeft - 1 && c.right <= result.rowRight + 1
            ),
            `a header control is clipped: ${JSON.stringify(result)}`
          )
          assert(!result.scrolls && !result.pageScrolls, "the header scrolls sideways")
        }
        const all = await fit()
        assert(all.text === "All milestones", `label reads "${all.text}"`)
        assert(
          all.scrollWidth <= all.clientWidth,
          `"All milestones" is clipped: ${all.scrollWidth} > ${all.clientWidth}`
        )
        await oneLineHeader()
        await page.getByRole("button", { name: "Filter issues" }).first().click()
        await oneLineHeader()
        await page
          .getByRole("searchbox", { name: "Filter issues" })
          .first()
          .press("Escape")

        await select.selectOption({ label: LONG_MILESTONE_NAME })
        const long = await fit()
        assert(long.text === LONG_MILESTONE_NAME, `label reads "${long.text}"`)
        assert(
          long.scrollWidth > long.clientWidth,
          `the long milestone name is not truncated: ${long.scrollWidth} <= ${long.clientWidth}`
        )
        assert(
          long.textOverflow === "ellipsis",
          `text-overflow is ${long.textOverflow}, not ellipsis`
        )
        await oneLineHeader()
      },
      // Back to every milestone after the picture so later steps see all issues
      after: async () => {
        await page
          .getByRole("combobox", { name: "Milestone filter" })
          .first()
          .selectOption("")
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
        // Made now, not in seed(): GET /api/workers marks a Ghost worker idle
        // for over 30 s failed (reconcileStaleWorkers), and a failed worker
        // has no "Mark finished"
        const data = await apiPost(ctx, "/api/workers", {
          agentId: ctx.agentId,
          source: "ghost",
          title: GHOST_WORKER_TITLE,
        })
        const ghostWorker = data.worker ?? data
        assert(
          typeof ghostWorker?.id === "string",
          "POST /api/workers returned no Ghost worker"
        )
        await page.goto(`${baseUrl}/a/${ctx.agentId}?worker=${ghostWorker.id}`)
        await testId(page, "worker-finish").first().waitFor()
        await measure(
          "workerFinish",
          { css: '[data-testid="worker-finish"]' },
          { appears: '[data-testid="worker-status"][data-status="finished"]' }
        )
        // The Activity panel moves the row to Finished in the same render
        const rowSel = `[data-testid="activity-worker-row"][data-worker-id="${ghostWorker.id}"]`
        await page
          .locator(`section[aria-label="Finished"] ${rowSel}`)
          .first()
          .waitFor({ timeout: 5_000 })
        const stillWorking = await page
          .locator(`section[aria-label="Working"] ${rowSel}`)
          .count()
        assert(stillWorking === 0, "the finished worker is still listed under Working")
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
      name: "coding-agents",
      run: async () => {
        await page.goto(`${baseUrl}/settings?simulateHarnesses=missing`)
        const section = page.locator('section[aria-label="Coding agents"]')
        await section.waitFor()
        const downloads = section.getByRole("button", { name: "Download" })
        await waitFor(async () => (await downloads.count()) === 2, {
          timeoutMs: 10_000,
          what: "two blue Download buttons in Coding agents",
        })
        const colors = await downloads.evaluateAll((buttons) =>
          buttons.map((button) => getComputedStyle(button).backgroundColor)
        )
        assert(
          colors.every((color) => color === "rgb(37, 99, 235)"),
          `expected #2563EB Download buttons, got ${JSON.stringify(colors)}`
        )
        await section.scrollIntoViewIfNeeded()
        await captureWindow(
          electronApp,
          path.join(ctx.outDir, "settings-coding-agents.png")
        )
      },
    },
    {
      name: "coding-agents-signed-out",
      run: async () => {
        await page.goto(`${baseUrl}/settings?simulateHarnesses=signed-out`)
        const section = page.locator('section[aria-label="Coding agents"]')
        await section.waitFor()
        const signInButtons = section.getByRole("button", { name: /^Sign in/ })
        await waitFor(async () => (await signInButtons.count()) >= 1, {
          timeoutMs: 10_000,
          what: "a Sign in button in Coding agents",
        })
        await section.scrollIntoViewIfNeeded()
        await captureWindow(electronApp, path.join(ctx.outDir, "settings-signed-out.png"))
      },
    },
    {
      name: "chat-sign-in",
      run: async () => {
        if (ctx.stubClaude?.signedOutFlag) {
          fs.writeFileSync(ctx.stubClaude.signedOutFlag, "1")
        }
        await page.goto(`${baseUrl}/a/${ctx.agentId}`)
        await testId(page, "composer-input").waitFor()
        await page.getByRole("button", { name: "Select model" }).click()
        await page.getByRole("menuitem", { name: /Claude Opus 5\.5/ }).click()
        const prompt = "Hello from the sign-in check."
        await send(prompt)
        await testId(page, "user-message")
          .filter({ hasText: prompt })
          .first()
          .waitFor({ timeout: 10_000 })
        const region = page.getByRole("region", { name: "Sign in to Claude Code" })
        await region.waitFor({ timeout: 10_000 })
        for (const label of [
          "Claude account (Pro, Max, Team)",
          "Anthropic Console (pay per use)",
          "Single sign-on (SSO)",
        ]) {
          await region.getByRole("button", { name: label }).waitFor({ timeout: 5_000 })
        }
        assert(
          (await page.getByText("The turn failed").count()) === 0,
          '"The turn failed" appeared alongside the sign-in card'
        )
        await region.scrollIntoViewIfNeeded()
        await page
          .getByRole("menu")
          .waitFor({ state: "detached", timeout: 5_000 })
          .catch(() => {})
        // Confirm the optimistic user message stays after any post-turn settle
        await page.waitForTimeout(800)
        assert(
          (await testId(page, "user-message").filter({ hasText: prompt }).count()) > 0,
          "optimistic user message disappeared after 428 sign-in response"
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "chat-sign-in.png"))
      },
      // Put the stub model back once the screenshot is taken so later steps are unchanged
      after: async () => {
        if (ctx.stubClaude?.signedOutFlag) {
          fs.rmSync(ctx.stubClaude.signedOutFlag, { force: true })
        }
        await page.evaluate(
          (id) => localStorage.removeItem(`ghost:model:${id}`),
          ctx.agentId
        )
      },
    },
    {
      name: "answer-while-working",
      run: async () => {
        if (ctx.stubClaude?.signedOutFlag) {
          fs.rmSync(ctx.stubClaude.signedOutFlag, { force: true })
        }
        if (ctx.stubClaude?.releaseMainFlag) {
          fs.rmSync(ctx.stubClaude.releaseMainFlag, { force: true })
        }
        await page.goto(`${baseUrl}/a/${ctx.agentId}`)
        await testId(page, "composer-input").waitFor()
        await page.getByRole("button", { name: "Select model" }).click()
        await page.getByRole("menuitem", { name: /Claude Opus 5\.5/ }).click()
        await send("Start the long build.")
        await testId(page, "composer-stop").first().waitFor({ timeout: 10_000 })
        await waitFor(
          async () => (await page.getByText(STUB_CLAUDE_START_TEXT).count()) >= 1,
          { timeoutMs: 10_000, what: "initial Claude Code output" }
        )
        const midPrompt = "Quick question while the build runs?"
        await send(midPrompt, { viaEnter: true })
        await waitFor(
          async () => (await page.getByText(STUB_CLAUDE_SIDE_REPLY_TEXT).count()) >= 1,
          { timeoutMs: 10_000, what: "side-reply bubble while main turn is busy" }
        )
        assert(
          await testId(page, "composer-stop").first().isVisible(),
          "composer-stop was not visible while side-reply bubble streamed"
        )
        const indicatorCount = await testId(page, "bot-thinking").count()
        assert(
          indicatorCount === 1,
          `expected 1 bot-thinking indicator during side reply, found ${indicatorCount}`
        )
        await captureWindow(
          electronApp,
          path.join(ctx.outDir, "answer-while-working.png")
        )
        if (ctx.stubClaude?.releaseMainFlag) {
          fs.writeFileSync(ctx.stubClaude.releaseMainFlag, "1")
        }
        await waitFor(
          async () => (await page.getByText(STUB_CLAUDE_FINAL_TEXT).count()) >= 1,
          { timeoutMs: 15_000, what: "main Claude Code turn to finish" }
        )
        await testId(page, "composer-send").first().waitFor({ timeout: 10_000 })
      },
      after: async () => {
        if (ctx.stubClaude?.releaseMainFlag) {
          fs.rmSync(ctx.stubClaude.releaseMainFlag, { force: true })
        }
        await page.evaluate(
          (id) => localStorage.removeItem(`ghost:model:${id}`),
          ctx.agentId
        )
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
      name: "batch-idle",
      run: async () => {
        await page.goto(`${baseUrl}/a/${ctx.secondAgentId}`)
        await testId(page, "composer-input").waitFor()
        const repliesBefore = await page.getByText(STUB_FINAL_TEXT).count()
        const texts = ["Batch idle one", "Batch idle two", "Batch idle three"]
        for (const text of texts) {
          await send(text, { viaEnter: true })
        }
        await waitFor(
          async () =>
            (await page
              .getByText(
                "Batched reply: Batch idle one + Batch idle two + Batch idle three"
              )
              .count()) >= 1,
          { timeoutMs: 30_000, what: "one batched reply covering all three messages" }
        )
        await testId(page, "composer-send").first().waitFor({ timeout: 10_000 })
        for (const text of texts) {
          assert(
            (await testId(page, "user-message").filter({ hasText: text }).count()) === 1,
            `missing user bubble for "${text}"`
          )
        }
        const repliesAfter = await page.getByText(STUB_FINAL_TEXT).count()
        assert(
          repliesAfter === repliesBefore + 1,
          `expected 1 reply for 3 batched messages, got ${repliesAfter - repliesBefore}`
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "batch-idle.png"))
      },
    },
    {
      name: "grouped-messages",
      run: async () => {
        await page.goto(`${baseUrl}/a/${ctx.secondAgentId}`)
        await testId(page, "composer-input").waitFor()
        const texts = ["Grouped one", "Grouped two", "Grouped three"]
        for (const text of texts) {
          await send(text, { viaEnter: true })
        }
        await waitFor(
          async () =>
            (await page
              .getByText("Batched reply: Grouped one + Grouped two + Grouped three")
              .count()) >= 1,
          {
            timeoutMs: 30_000,
            what: "one batched reply covering all three grouped messages",
          }
        )
        await testId(page, "composer-send").first().waitFor({ timeout: 10_000 })
        const rects = await page.evaluate((labels) => {
          const users = [...document.querySelectorAll('[data-testid="user-message"]')]
          const bubbles = labels.map((label) => {
            const msg = users.find((el) => el.textContent?.includes(label))
            const bubble = msg?.querySelector('[data-testid="user-bubble"]')
            if (!bubble) return null
            const r = bubble.getBoundingClientRect()
            return { top: r.top, bottom: r.bottom, height: r.height }
          })
          const lastMsg = users.find((el) =>
            el.textContent?.includes(labels[labels.length - 1])
          )
          const lastWrapper = lastMsg?.closest("[data-message-id]")
          let botRect = null
          let sibling = lastWrapper?.nextElementSibling ?? null
          while (sibling) {
            const botBubble = sibling.querySelector?.('[data-testid="bot-bubble"]')
            if (botBubble) {
              const r = botBubble.getBoundingClientRect()
              botRect = { top: r.top, bottom: r.bottom, height: r.height }
              break
            }
            sibling = sibling.nextElementSibling
          }
          return { bubbles, botRect }
        }, texts)
        assert(
          rects.bubbles.every(Boolean),
          `missing owner bubbles for grouped-messages: ${JSON.stringify(rects.bubbles)}`
        )
        assert(rects.botRect, "missing bot bubble after grouped owner messages")
        const [first, second, third] = rects.bubbles
        const gap01 = second.top - first.bottom
        const gap12 = third.top - second.bottom
        assert(
          gap01 >= 2 && gap01 <= 6,
          `expected gap between Grouped one and Grouped two in 2..6px, got ${gap01.toFixed(1)}px`
        )
        assert(
          gap12 >= 2 && gap12 <= 6,
          `expected gap between Grouped two and Grouped three in 2..6px, got ${gap12.toFixed(1)}px`
        )
        const groupHeight = third.bottom - first.top
        const maxBubbleHeight = Math.max(first.height, second.height, third.height)
        const maxGroupHeight = 3 * maxBubbleHeight + 12
        assert(
          groupHeight <= maxGroupHeight,
          `expected grouped height <= ${maxGroupHeight.toFixed(1)}px, got ${groupHeight.toFixed(1)}px`
        )
        const botGap = rects.botRect.top - third.bottom
        assert(
          botGap >= 16,
          `expected gap from last owner bubble to first bot bubble >= 16px, got ${botGap.toFixed(1)}px`
        )
        console.log(
          `  [grouped-messages] groupHeight=${groupHeight.toFixed(1)}px (max ${maxGroupHeight.toFixed(1)}px), gaps=[${gap01.toFixed(1)}px, ${gap12.toFixed(1)}px], botGap=${botGap.toFixed(1)}px`
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "grouped-messages.png"))
      },
    },
    {
      name: "row-no-jump",
      run: async () => {
        await page.goto(`${baseUrl}/a/${ctx.secondAgentId}`)
        await testId(page, "composer-input").waitFor()
        const texts = ["Row no jump one", "Row no jump two", "Row no jump three"]
        await send(texts[0], { viaEnter: true })
        await testId(page, "bot-thinking").first().waitFor({ timeout: 5_000 })
        await send(texts[1], { viaEnter: true })
        await send(texts[2], { viaEnter: true })
        const thirdSentAt = Date.now()
        const readThirdTop = () =>
          page.evaluate((label) => {
            const users = [...document.querySelectorAll('[data-testid="user-message"]')]
            const msg = users.find((el) => el.textContent?.includes(label))
            const bubble = msg?.querySelector('[data-testid="user-bubble"]')
            if (!bubble) return null
            const log = bubble.closest('[role="log"]')
            const scroller = log?.firstElementChild ?? log
            const bubbleTop = bubble.getBoundingClientRect().top
            if (!scroller) return bubbleTop
            return bubbleTop - scroller.getBoundingClientRect().top + scroller.scrollTop
          }, texts[2])
        await sleep(50)
        const top50 = await waitFor(readThirdTop, {
          timeoutMs: 2_000,
          what: "third user bubble at ~50 ms",
        })
        await captureWindow(electronApp, path.join(ctx.outDir, "row-no-jump.png"))
        const remaining = 1_500 - (Date.now() - thirdSentAt)
        if (remaining > 0) await sleep(remaining)
        const top1500 = await readThirdTop()
        assert(typeof top1500 === "number", "third user bubble missing at ~1,500 ms")
        const delta = Math.abs(top1500 - top50)
        console.log(
          `  [row-no-jump] top50=${top50.toFixed(1)}px, top1500=${top1500.toFixed(1)}px, delta=${delta.toFixed(1)}px`
        )
        assert(
          delta <= 2,
          `third user bubble jumped: top50=${top50.toFixed(1)}px, top1500=${top1500.toFixed(1)}px (delta ${delta.toFixed(1)}px > 2px)`
        )
        await waitFor(
          async () =>
            (await page
              .getByText(
                "Batched reply: Row no jump one + Row no jump two + Row no jump three"
              )
              .count()) >= 1,
          {
            timeoutMs: 30_000,
            what: "one batched reply covering all three row-no-jump messages",
          }
        )
        await testId(page, "composer-send").first().waitFor({ timeout: 10_000 })
      },
    },
    {
      name: "batch-before-text",
      run: async () => {
        await page.goto(`${baseUrl}/a/${ctx.secondAgentId}`)
        await testId(page, "composer-input").waitFor()
        const repliesBefore = await page.getByText(STUB_FINAL_TEXT).count()
        const expectedReply =
          "Batched reply: Batch before text one + Batch before text two + Batch before text three"
        await page.evaluate((replyText) => {
          const isVisible = (selector) => {
            const el = document.querySelector(selector)
            if (!el) return false
            const rect = el.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0
          }
          const tracker = {
            started: false,
            stopped: false,
            samples: 0,
            gaps: [],
          }
          window.__batchBusyTracker = tracker
          const tick = () => {
            if (tracker.stopped) return
            if (document.body.textContent?.includes(replyText)) {
              tracker.stopped = true
              return
            }
            const thinking = isVisible('[data-testid="bot-thinking"]')
            const stop = isVisible('[data-testid="composer-stop"]')
            if (!tracker.started) {
              if (thinking || stop) {
                tracker.started = true
                tracker.samples++
              }
            } else {
              tracker.samples++
              if (!thinking && !stop) {
                tracker.gaps.push({ t: Math.round(performance.now()) })
              }
            }
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }, expectedReply)
        await send("Batch before text one", { viaEnter: true })
        await waitFor(
          async () =>
            (await testId(page, "bot-thinking")
              .filter({ hasText: "Typing\u2026" })
              .count()) >= 1,
          { timeoutMs: 5_000, what: 'bot-thinking indicator showing "Typing…"' }
        )
        await send("Batch before text two", { viaEnter: true })
        await send("Batch before text three", { viaEnter: true })
        await waitFor(async () => (await page.getByText(expectedReply).count()) >= 1, {
          timeoutMs: 30_000,
          what: "one batched reply covering all three messages",
        })
        const tracker = await page.evaluate(() => {
          const state = window.__batchBusyTracker
          if (state) state.stopped = true
          delete window.__batchBusyTracker
          return state
            ? {
                started: state.started,
                samples: state.samples,
                gaps: state.gaps,
              }
            : null
        })
        assert(
          tracker && tracker.started && tracker.samples > 0,
          `expected rAF busy samples during batch-before-text, got ${JSON.stringify(tracker)}`
        )
        console.log(
          `  [batch-before-text] samples=${tracker.samples}, gaps=${tracker.gaps.length}`
        )
        assert(
          tracker.gaps.length === 0,
          `typing dots and Stop disappeared for ${tracker.gaps.length} of ${tracker.samples} frames during batch-before-text`
        )
        await testId(page, "composer-send").first().waitFor({ timeout: 10_000 })
        const repliesAfter = await page.getByText(STUB_FINAL_TEXT).count()
        assert(
          repliesAfter === repliesBefore + 1,
          `expected 1 reply for batch-before-text, got ${repliesAfter - repliesBefore}`
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "batch-before-text.png"))
      },
    },
    {
      name: "batch-while-working",
      run: async () => {
        if (ctx.stubClaude?.signedOutFlag) {
          fs.rmSync(ctx.stubClaude.signedOutFlag, { force: true })
        }
        if (ctx.stubClaude?.releaseMainFlag) {
          fs.rmSync(ctx.stubClaude.releaseMainFlag, { force: true })
        }
        await page.goto(`${baseUrl}/a/${ctx.secondAgentId}`)
        await testId(page, "composer-input").waitFor()
        await page.getByRole("button", { name: "Select model" }).click()
        await page.getByRole("menuitem", { name: /Claude Opus 5\.5/ }).click()
        const sideRepliesBefore = await page.locator('[data-side-reply="true"]').count()
        await send("Start the batched build.")
        await testId(page, "composer-stop").first().waitFor({ timeout: 10_000 })
        await waitFor(
          async () => (await page.getByText(STUB_CLAUDE_START_TEXT).count()) >= 1,
          {
            timeoutMs: 10_000,
            what: "initial Claude Code output for batch-while-working",
          }
        )
        await send("Batch steer one?", { viaEnter: true })
        await send("Batch steer two?", { viaEnter: true })
        await waitFor(
          async () =>
            (await testId(page, "bot-thinking")
              .filter({ hasText: "Reading your new message" })
              .count()) >= 1,
          {
            timeoutMs: 5_000,
            what: 'bot-thinking indicator showing "Reading your new message"',
          }
        )
        await waitFor(
          async () =>
            (await page.locator('[data-side-reply="true"]').count()) > sideRepliesBefore,
          { timeoutMs: 15_000, what: "one batched side reply while Claude Code works" }
        )
        // Give any stray second side reply time to show if batching failed
        await sleep(800)
        const sideRepliesAfter = await page.locator('[data-side-reply="true"]').count()
        assert(
          sideRepliesAfter === sideRepliesBefore + 1,
          `expected 1 side reply for two debounced steers, got ${sideRepliesAfter - sideRepliesBefore}`
        )
        assert(
          await testId(page, "composer-stop").first().isVisible(),
          "composer-stop was not visible during batched side reply"
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "batch-while-working.png"))
        if (ctx.stubClaude?.releaseMainFlag) {
          fs.writeFileSync(ctx.stubClaude.releaseMainFlag, "1")
        }
        await waitFor(
          async () => (await page.getByText(STUB_CLAUDE_FINAL_TEXT).count()) >= 1,
          { timeoutMs: 15_000, what: "main Claude Code turn to finish" }
        )
        await testId(page, "composer-send").first().waitFor({ timeout: 10_000 })
      },
      after: async () => {
        if (ctx.stubClaude?.releaseMainFlag) {
          fs.rmSync(ctx.stubClaude.releaseMainFlag, { force: true })
        }
        await page.evaluate(
          (id) => localStorage.removeItem(`ghost:model:${id}`),
          ctx.secondAgentId
        )
      },
    },
    {
      name: "claude-idle-settle",
      run: async () => {
        if (ctx.stubClaude?.signedOutFlag) {
          fs.rmSync(ctx.stubClaude.signedOutFlag, { force: true })
        }
        if (ctx.stubClaude?.releaseMainFlag) {
          fs.writeFileSync(ctx.stubClaude.releaseMainFlag, "1")
        }
        await page.goto(`${baseUrl}/a/${ctx.secondAgentId}`)
        await testId(page, "composer-input").waitFor()
        await page.getByRole("button", { name: "Select model" }).click()
        await page.getByRole("menuitem", { name: /Claude Opus 5\.5/ }).click()

        // Arm an in-page MutationObserver before sending so we capture the exact
        // frame the final reply text appears and the frame bot-thinking clears
        // and composer-send returns (with XIRYN_CLAUDE_INPUT_IDLE_MS=3000).
        await page.evaluate((finalText) => {
          const countMatches = () => {
            const text = document.body.innerText ?? ""
            let count = 0
            let idx = 0
            while ((idx = text.indexOf(finalText, idx)) !== -1) {
              count++
              idx += finalText.length
            }
            return count
          }
          const isSettled = () => {
            const thinking = document.querySelectorAll('[data-testid="bot-thinking"]')
            const sendBtn = document.querySelector('[data-testid="composer-send"]')
            return (
              thinking.length === 0 &&
              Boolean(sendBtn && sendBtn.getClientRects().length > 0)
            )
          }
          const beforeCount = countMatches()
          window.__claudeSettleMeasure = new Promise((resolve) => {
            let textAt = null
            const check = () => {
              if (textAt === null && countMatches() > beforeCount) {
                textAt = performance.now()
              }
              if (textAt !== null && isSettled()) {
                observer.disconnect()
                clearTimeout(timer)
                resolve(Math.round((performance.now() - textAt) * 10) / 10)
              }
            }
            const observer = new MutationObserver(check)
            observer.observe(document.body, {
              childList: true,
              subtree: true,
              characterData: true,
              attributes: true,
            })
            const timer = setTimeout(() => {
              observer.disconnect()
              resolve(null)
            }, 15_000)
          })
        }, STUB_CLAUDE_FINAL_TEXT)

        await send("Quick Claude settle check.")
        const settleMs = await page.evaluate(() => window.__claudeSettleMeasure)
        console.log(
          `  claude-idle-settle: ${settleMs} ms from final text to settled UI (limit 500 ms)`
        )
        assert(
          typeof settleMs === "number" && Number.isFinite(settleMs),
          "claude-idle-settle: timed out waiting for UI to settle after final reply text"
        )
        assert(
          settleMs < 500,
          `claude-idle-settle: UI took ${settleMs} ms to settle after final text (limit 500 ms)`
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "claude-idle-settle.png"))
      },
      after: async () => {
        if (ctx.stubClaude?.releaseMainFlag) {
          fs.rmSync(ctx.stubClaude.releaseMainFlag, { force: true })
        }
        await page.evaluate(
          (id) => localStorage.removeItem(`ghost:model:${id}`),
          ctx.secondAgentId
        )
      },
    },
    {
      name: "memory-panel",
      run: async () => {
        await page.goto(`${baseUrl}/a/${ctx.agentId}`)
        await testId(page, "composer-input").waitFor()
        const panel = page.locator('[data-slot="persistent-right-panel"]')
        await panel.waitFor()
        await panel.getByRole("button", { name: "Memory" }).click()
        await testId(page, "memory-panel").waitFor()
        await page
          .locator('[aria-label="Orchestrator"]')
          .waitFor({ state: "attached", timeout: 10_000 })
        assert(
          !(await page.getByRole("region", { name: "Orchestrator" }).isVisible()),
          "Orchestrator section should not be visible on the Memory tab"
        )
        await testId(page, "memory-group-bot").waitFor({ timeout: 10_000 })

        const keptText = "Prefers concise bullet summaries"
        await testId(page, "memory-add-input").fill(keptText)
        await testId(page, "memory-add-submit").click()
        await testId(page, "memory-item")
          .filter({ hasText: keptText })
          .first()
          .waitFor({ timeout: 10_000 })

        const initialText = "Walkthrough remembers concise bullets"
        const editedText = "Walkthrough remembers concise bullet points"

        await testId(page, "memory-add-input").fill(initialText)
        await testId(page, "memory-add-submit").click()
        const addedItem = testId(page, "memory-item")
          .filter({ hasText: initialText })
          .first()
        await addedItem.waitFor({ timeout: 10_000 })

        await addedItem.getByTestId("memory-content").click()
        const editInput = testId(page, "memory-edit-input")
        await editInput.waitFor({ timeout: 5_000 })
        await editInput.fill(editedText)
        await editInput.press("Enter")
        const editedItem = testId(page, "memory-item")
          .filter({ hasText: editedText })
          .first()
        await editedItem.waitFor({ timeout: 10_000 })

        await editedItem.hover()
        await editedItem.getByTestId("memory-delete").click()
        await page.getByRole("button", { name: "Undo" }).waitFor({ timeout: 5_000 })
        await waitFor(
          async () =>
            (await testId(page, "memory-item")
              .filter({ hasText: editedText })
              .count()) === 0,
          { timeoutMs: 5_000, what: "deleted memory to disappear" }
        )
        // Let the toast finish its slide-in transition before capturing
        await sleep(500)
        await captureWindow(electronApp, path.join(ctx.outDir, "memory-panel.png"))
      },
    },
    {
      name: "memory-learn",
      run: async () => {
        await page.goto(`${baseUrl}/a/${ctx.agentId}`)
        await testId(page, "composer-input").waitFor()
        const panel = page.locator('[data-slot="persistent-right-panel"]')
        await panel.waitFor()
        // Switch away from Memory so clicking "Remembered:" proves it opens the Memory tab
        await panel.getByRole("button", { name: "Activity" }).click()
        await send("I prefer answers in Russian", { viaEnter: true })
        const remembered = testId(page, "memory-saved-line")
          .filter({ hasText: `Remembered: ${STUB_LEARNED_MEMORY}` })
          .last()
        await remembered.waitFor({ timeout: 30_000 })
        const memoryId = await remembered.getAttribute("data-memory-id")
        assert(memoryId, "Remembered line is missing data-memory-id")
        await remembered.click()
        await testId(page, "memory-panel").waitFor({ timeout: 10_000 })
        await page
          .locator('[aria-label="Orchestrator"]')
          .waitFor({ state: "attached", timeout: 10_000 })
        assert(
          !(await page.getByRole("region", { name: "Orchestrator" }).isVisible()),
          "Orchestrator section should not be visible on the Memory tab"
        )
        const focusedItem = page.locator(
          `[data-testid="memory-item"][data-memory-id="${memoryId}"]`
        )
        await focusedItem.waitFor({ state: "visible", timeout: 10_000 })
        const itemText = (await focusedItem.textContent()) ?? ""
        assert(
          itemText.includes(STUB_LEARNED_MEMORY),
          `expected focused memory item to include "${STUB_LEARNED_MEMORY}", got "${itemText}"`
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "memory-learn.png"))
      },
    },
    {
      name: "memory-recall",
      run: async () => {
        const startNewChat = async () => {
          await page.goto(`${baseUrl}/settings`)
          await page.waitForLoadState("domcontentloaded")
          await page
            .getByText("Clear all threads", { exact: true })
            .waitFor({ timeout: 10_000 })
          const clearRow = page
            .locator("div")
            .filter({
              has: page.getByText("Clear all threads", { exact: true }),
              hasText: "Deletes every conversation with every bot.",
            })
            .last()
          await clearRow.getByRole("button", { name: "Clear" }).click()
          const dialog = page.getByRole("alertdialog").first()
          await dialog.getByRole("button", { name: "Clear all threads" }).click()
          await dialog.waitFor({ state: "hidden", timeout: 10_000 })
          await page.goto(`${baseUrl}/a/${ctx.agentId}`)
          await testId(page, "composer-input").waitFor({ timeout: 15_000 })
        }

        // Start a fresh chat: the learned Russian preference shapes the reply quietly
        await startNewChat()
        await send("Hello", { viaEnter: true })
        await page
          .getByText(STUB_RECALL_REPLY, { exact: true })
          .waitFor({ timeout: 30_000 })
        await expectOneSendSlotButton("Send")
        // Give any stray memory-saved event time to arrive, then assert none appeared
        await sleep(800)
        const savedLineCount = await testId(page, "memory-saved-line").count()
        assert(
          savedLineCount === 0,
          `expected no memory-saved-line on recall turn, found ${savedLineCount}`
        )

        // Delete the memory in the Memory panel
        const panel = page.locator('[data-slot="persistent-right-panel"]')
        await panel.waitFor()
        await panel.getByRole("button", { name: "Memory" }).click()
        await testId(page, "memory-panel").waitFor({ timeout: 10_000 })
        const learnedItem = testId(page, "memory-item")
          .filter({ hasText: STUB_LEARNED_MEMORY })
          .first()
        await learnedItem.waitFor({ timeout: 10_000 })
        await learnedItem.hover()
        await learnedItem.getByTestId("memory-delete").click()
        await waitFor(
          async () =>
            (await testId(page, "memory-item")
              .filter({ hasText: STUB_LEARNED_MEMORY })
              .count()) === 0,
          { timeoutMs: 5_000, what: "learned memory to disappear after delete" }
        )

        // Start another fresh chat: the reply no longer uses the deleted preference
        await startNewChat()
        await send("Hello", { viaEnter: true })
        await page.getByText(STUB_FINAL_TEXT).first().waitFor({ timeout: 30_000 })
        await expectOneSendSlotButton("Send")
        const recallCount = await page.getByText(STUB_RECALL_REPLY).count()
        assert(
          recallCount === 0,
          `expected reply after deleting memory not to contain "${STUB_RECALL_REPLY}"`
        )
        await captureWindow(electronApp, path.join(ctx.outDir, "memory-recall.png"))
      },
    },
    {
      name: "search-messages",
      run: async () => {
        // Switch to the second bot so clicking the result proves cross-chat jump
        await page.goto(`${baseUrl}/a/${ctx.secondAgentId}`)
        await testId(page, "composer-input").waitFor({ timeout: 15_000 })
        const sidebar = page.locator('[data-slot="ghost-sidebar"]')
        await sidebar.getByRole("button", { name: "Search" }).click()
        const searchInput = sidebar.locator('input[type="search"]').first()
        await searchInput.waitFor({ state: "visible", timeout: 5_000 })
        await searchInput.fill("Walkthrough")
        const firstResult = testId(page, "message-search-result").first()
        await firstResult.waitFor({ state: "visible", timeout: 10_000 })
        await firstResult.click()
        const highlighted = page.locator('[data-highlighted="true"]').first()
        await highlighted.waitFor({ state: "visible", timeout: 10_000 })
        await sleep(400)
        await captureWindow(electronApp, path.join(ctx.outDir, "search-messages.png"))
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
        assert(
          ctx.whisperEnsureRequests.length === 0,
          `unexpected /api/voice/whisper?ensure=1 requests: ${ctx.whisperEnsureRequests.map((r) => `${r.step ?? "launch"}: ${r.url}`).join(" | ")}`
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

// Runs every step, even after one fails, with a screenshot after each.
// onStart(name, step) fires before a step, onStep(entry) after it.
// capture(file) takes the picture; page.screenshot by default.
// A step's optional after() runs once its picture is taken, to undo its state.
export async function runSteps(
  steps,
  {
    page,
    outDir,
    onStart,
    onStep,
    capture = (file) => page.screenshot({ path: file }),
    timeoutMs = STEP_TIMEOUT_MS,
    settleMs = 300,
  }
) {
  const entries = []
  for (const [index, step] of steps.entries()) {
    const name = `${String(index + 1).padStart(2, "0")}-${step.name}`
    const screenshot = path.join(outDir, `${name}.png`)
    onStart?.(name, step)
    let error = null
    try {
      await withTimeout(step.run(), timeoutMs, name)
      // Let animations and fetches settle before the picture
      await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {})
      await sleep(settleMs)
    } catch (caught) {
      error = caught
    }
    try {
      await capture(screenshot)
    } catch (caught) {
      error ??= caught
    }
    if (step.after) {
      try {
        await withTimeout(step.after(), timeoutMs, `${name} after`)
      } catch (caught) {
        error ??= caught
      }
    }
    const entry = {
      name,
      ok: !error,
      ...(error && { error: String(error?.message ?? error) }),
      screenshot: path.relative(outDir, screenshot),
    }
    entries.push(entry)
    onStep?.(entry)
  }
  return { steps: entries, failed: entries.some((entry) => !entry.ok) }
}

export async function runWalkthrough({ outRoot = path.join(ROOT, "walkthrough") } = {}) {
  const startedAt = new Date()
  const outDir = path.join(outRoot, startedAt.toISOString().replace(/:/g, "-"))
  fs.mkdirSync(outDir, { recursive: true })
  const report = newReport(startedAt)
  const ctx = {
    pageErrors: [],
    whisperEnsureRequests: [],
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
    const missing = missingDevDeps(ROOT)
    if (missing.length > 0) {
      const fix = DEV_DEPS_FIX.map((command) => `  ${command}`).join("\n")
      console.error(
        `Missing dev packages: ${missing.join(", ")}. Install them with:\n${fix}`
      )
      throw new Error(
        `missing dev packages: ${missing.join(", ")}; run ${DEV_DEPS_FIX.join(" && ")}`
      )
    }
    dirs = await makeTempDirs()
    ctx.stubClaude = installStubClaudeBin(dirs.stubBinDir)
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
    // Smallest supported window; the app keeps its 1.1 zoom
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1280, 800)
    )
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
    page.on("request", (request) => {
      try {
        const parsed = new URL(request.url())
        if (
          parsed.pathname === "/api/voice/whisper" &&
          parsed.searchParams.get("ensure") === "1"
        ) {
          const entry = { step: ctx.currentStep, url: request.url() }
          ctx.whisperEnsureRequests.push(entry)
          report.whisperEnsureRequests.push(entry)
        }
      } catch {}
    })
    // The first window lands on / once the unlock redirect is done
    await page.waitForURL((url) => !url.pathname.startsWith("/unlock"), {
      timeout: 120_000,
    })
    await page.waitForLoadState("domcontentloaded")
    await page.locator('[data-slot="first-run-setup"]').waitFor({ timeout: 30_000 })
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {})
    await captureWindow(electronApp, path.join(outDir, "first-run-setup.png"))

    // Fresh-launch sign-in step: three Claude sign-in buttons visible
    await page.goto(`${ctx.baseUrl}/?simulateHarnesses=signed-out`)
    await page.waitForLoadState("domcontentloaded")
    await page
      .locator('[data-slot="first-run-setup"][data-step="choose"]')
      .waitFor({ timeout: 30_000 })
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {})
    await testId(page, "setup-choice-claude").click()
    const signInRoot = page.locator('[data-slot="first-run-setup"][data-step="signin"]')
    await signInRoot.waitFor({ timeout: 15_000 })
    for (const label of [
      "Claude account (Pro, Max, Team)",
      "Anthropic Console (pay per use)",
      "Single sign-on (SSO)",
    ]) {
      await signInRoot.getByRole("button", { name: label }).waitFor({ timeout: 5_000 })
    }
    await captureWindow(electronApp, path.join(outDir, "first-run-signin.png"))

    // Fresh-launch bot step: name input filled, Start visible (do not click Start)
    await page.goto(`${ctx.baseUrl}/?simulateHarnesses=ready`)
    await page.waitForLoadState("domcontentloaded")
    await page
      .locator('[data-slot="first-run-setup"][data-step="choose"]')
      .waitFor({ timeout: 30_000 })
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {})
    await testId(page, "setup-choice-claude").click()
    const botRoot = page.locator('[data-slot="first-run-setup"][data-step="bot"]')
    await botRoot.waitFor({ timeout: 15_000 })
    const botNameValue = await testId(page, "setup-bot-name").inputValue()
    assert(botNameValue.trim().length > 0, "setup bot name input was not pre-filled")
    await botRoot.getByRole("button", { name: "Start" }).waitFor({ timeout: 5_000 })
    await captureWindow(electronApp, path.join(outDir, "first-run-bot.png"))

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
    const { steps } = await runSteps(buildSteps(ctx), {
      page: ctx.page,
      outDir,
      capture: (file) => captureWindow(electronApp, file),
      onStart: (name, step) => {
        ctx.currentStep = name
        ctx.currentStepExpectsErrors = step.expectsErrors === true
      },
      onStep: (entry) => {
        console.log(
          `${entry.ok ? "✓" : "✗"} ${entry.name}${entry.ok ? "" : `: ${entry.error.split("\n")[0]}`}`
        )
      },
    })
    report.steps.push(...steps)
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
  const failed =
    report.steps.some((step) => !step.ok) || report.whisperEnsureRequests.length > 0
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

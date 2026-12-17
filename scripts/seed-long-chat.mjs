// Seeds one agent, one thread and N mixed messages into `<data-dir>/xiryn.db`
// for measuring long-chat open and scroll performance.
//
// Usage:
//   node scripts/seed-long-chat.mjs --data-dir <dir> --count 500

import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

export const DEFAULT_MESSAGE_COUNT = 500
export const SEED_AGENT_NAME = "Long Chat Bench Bot"
export const SEED_THREAD_TITLE = "Long chat performance benchmark"

// Valid 1x1 PNG data URL so image file parts render without network requests.
export const SAMPLE_IMAGE_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

export function parseArgs(argv) {
  let dataDir = null
  let count = DEFAULT_MESSAGE_COUNT

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--data-dir") {
      dataDir = argv[++i] ?? null
    } else if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length)
    } else if (arg === "--count") {
      count = Number(argv[++i])
    } else if (arg.startsWith("--count=")) {
      count = Number(arg.slice("--count=".length))
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  if (!dataDir) {
    throw new Error("Missing required --data-dir <dir> argument.")
  }
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`--count must be a positive integer (received: ${count}).`)
  }

  return { dataDir: path.resolve(dataDir), count }
}

function buildUserParts(turn) {
  const parts = [
    {
      type: "text",
      text: `Turn ${turn}: Check the latest metrics, inspect the build output, and summarize any regressions we should fix before release.`,
    },
  ]
  if (turn % 10 === 0) {
    parts.push({
      type: "file",
      mediaType: "image/png",
      filename: `user-capture-${turn}.png`,
      url: SAMPLE_IMAGE_DATA_URL,
    })
  }
  return parts
}

function buildAssistantParts(turn) {
  const variant = Math.floor((turn - 1) / 2) % 6

  switch (variant) {
    case 0:
      return [
        {
          type: "reasoning",
          text: `Comparing benchmark samples for turn ${turn} against the previous baseline.`,
          state: "done",
        },
        {
          type: "text",
          text: [
            `Benchmark summary for turn ${turn}:`,
            "",
            "| Metric | Baseline | Current | Delta |",
            "| --- | --- | --- | --- |",
            `| Open time | 420 ms | ${380 + (turn % 30)} ms | -6.4% |`,
            `| Scroll FPS | 58 | 60 | +3.4% |`,
            `| Rendered rows | 500 | 500 | 0% |`,
            "",
            "All sampled intervals stayed inside the expected range.",
          ].join("\n"),
        },
      ]

    case 1:
      return [
        {
          type: "reasoning",
          text: `Drafting a small helper for turn ${turn} and checking boundary conditions.`,
          state: "done",
        },
        {
          type: "text",
          text: [
            `Here is the helper updated in turn ${turn}:`,
            "",
            "```ts",
            `export function frameStats_${turn}(samples: readonly number[]) {`,
            "  const sorted = [...samples].sort((a, b) => a - b)",
            "  const mid = Math.floor(sorted.length / 2)",
            "  return { median: sorted[mid] ?? 0, min: sorted[0] ?? 0 }",
            "}",
            "```",
            "",
            "The helper keeps the input immutable and handles empty arrays cleanly.",
          ].join("\n"),
        },
      ]

    case 2:
      return [
        {
          type: "tool-shell",
          toolCallId: `tool-ok-${turn}`,
          state: "output-available",
          input: { command: `git status -sb # turn ${turn}` },
          output: {
            output: "## main\n M components/thread/transcript.tsx",
            exitCode: 0,
            durationMs: 38 + (turn % 25),
          },
        },
        {
          type: "text",
          text: `Checked the repository status for turn ${turn}. Only the expected transcript files are modified.`,
        },
      ]

    case 3:
      return [
        {
          type: "tool-shell",
          toolCallId: `tool-err-${turn}`,
          state: "output-error",
          input: { command: `npm run verify -- --turn ${turn}` },
          errorText: `Command exited with code 1: frame budget exceeded on turn ${turn}`,
        },
        {
          type: "text",
          text: `The verification command failed on turn ${turn}. Reviewing the trace before retrying.`,
        },
      ]

    case 4:
      return [
        {
          type: "file",
          mediaType: "image/png",
          filename: `frame-chart-${turn}.png`,
          url: SAMPLE_IMAGE_DATA_URL,
        },
        {
          type: "text",
          text: `Attached the captured frame-time chart for turn ${turn}.`,
        },
      ]

    default:
      return [
        {
          type: "text",
          text: `Turn ${turn} update: verified that message ordering, deep links, and scroll anchoring remain consistent across long conversations with mixed tool calls and markdown blocks.`,
        },
      ]
  }
}

export function generateLongChatMessages(
  count = DEFAULT_MESSAGE_COUNT,
  { baseTime = Date.now(), idPrefix = "long-msg" } = {}
) {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`count must be a positive integer (received: ${count})`)
  }
  const messages = []
  for (let i = 0; i < count; i++) {
    const role = i % 2 === 0 ? "user" : "assistant"
    const turn = i + 1
    const createdAt = baseTime - (count - i) * 60_000
    messages.push({
      id: `${idPrefix}-${String(turn).padStart(4, "0")}`,
      role,
      parts: role === "user" ? buildUserParts(turn) : buildAssistantParts(turn),
      metadata: null,
      createdAt,
    })
  }
  return messages
}

export async function seedLongChat({
  dataDir,
  count = DEFAULT_MESSAGE_COUNT,
  baseTime = Date.now(),
}) {
  const dbPath = path.join(dataDir, "xiryn.db")
  if (!fs.existsSync(dbPath)) {
    throw new Error(
      `Database not found at ${dbPath}. Start Ghost once to initialize xiryn.db.`
    )
  }

  const { default: Database } = await import("better-sqlite3")
  const db = new Database(dbPath)
  const suffix = randomUUID().slice(0, 8)
  const agentId = `bench-agent-${suffix}`
  const threadId = `bench-thread-${suffix}`
  const generated = generateLongChatMessages(count, {
    baseTime,
    idPrefix: `bench-${suffix}`,
  })
  const lastText =
    generated
      .at(-1)
      ?.parts.find((part) => part.type === "text")
      ?.text?.slice(0, 120) ?? SEED_THREAD_TITLE

  try {
    db.pragma("busy_timeout = 5000")
    const insertAgent = db.prepare(
      "INSERT INTO agents (id, name, role, model, glyph, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    const insertThread = db.prepare(
      "INSERT INTO threads (id, agent_id, title, preview, active_at, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
    const insertMessage = db.prepare(
      "INSERT INTO messages (id, thread_id, role, parts, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    )

    const run = db.transaction(() => {
      insertAgent.run(
        agentId,
        SEED_AGENT_NAME,
        "Benchmark",
        "custom/walkthrough-stub",
        "bench",
        baseTime,
        baseTime
      )
      insertThread.run(
        threadId,
        agentId,
        SEED_THREAD_TITLE,
        lastText,
        baseTime,
        generated[0]?.createdAt ?? baseTime
      )
      for (const message of generated) {
        insertMessage.run(
          message.id,
          threadId,
          message.role,
          JSON.stringify(message.parts),
          message.metadata ? JSON.stringify(message.metadata) : null,
          message.createdAt
        )
      }
    })
    run()
  } finally {
    db.close()
  }

  return {
    agentId,
    threadId,
    count: generated.length,
    urlPath: `/a/${agentId}/${threadId}`,
    messageIds: generated.map((m) => m.id),
  }
}

async function main() {
  try {
    const { dataDir, count } = parseArgs(process.argv.slice(2))
    const result = await seedLongChat({ dataDir, count })
    console.log(result.urlPath)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}

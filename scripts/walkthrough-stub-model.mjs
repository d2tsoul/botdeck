// A local OpenAI-compatible model for `npm run walkthrough`: serves
// POST /v1/chat/completions as SSE on 127.0.0.1, so the walkthrough bot costs
// nothing and needs no network.
//
// Step one (no `tool` message in this turn yet): text in 5+ chunks ~600 ms apart, then an
// `issue_list` call. Step two (this turn has a `tool` message): "Walkthrough
// reply done." The pause before step two lets a steer sent during step one be
// read in the same turn.

import http from "node:http"

export const STUB_MODEL = "walkthrough-stub"
export const STUB_FINAL_TEXT = "Walkthrough reply done."
export const STUB_LONG_REPLY_MARKER = "WALKTHROUGH_LONG_REPLY"
export const STUB_LONG_REPLY_FIRST_LINE = "Long walkthrough reply opening line."
export const STUB_MEMORY_EXTRACT_MARKER = "XIRYN_MEMORY_EXTRACT"
export const STUB_LEARNED_MEMORY = "Prefers answers in Russian"
export const STUB_RECALL_REPLY = "Привет! Чем я могу тебе помочь сегодня?"
export const STUB_LIST_MARKDOWN = [
  "- **First check:** issues are loaded",
  "- Second item with no bullet marker",
  "",
  "1. Review the open issues",
  "2. Pick the next one to build",
].join("\n")
export const STUB_CHUNK_DELAY_MS = 600
export const STUB_STEP_ONE_CHUNKS = [
  "Walkthrough ",
  "bot ",
  "is ",
  "checking ",
  "the ",
  "issues.",
]

// True once this turn has a tool result. Earlier turns' tool results don't
// count: a turn ends with an assistant message that calls no tools.
export function turnHasToolResult(messages = []) {
  let start = 0
  messages.forEach((message, index) => {
    if (message?.role === "assistant" && !message.tool_calls?.length) start = index + 1
  })
  return messages.slice(start).some((message) => message?.role === "tool")
}

function messageText(message) {
  if (typeof message?.content === "string") return message.content
  if (Array.isArray(message?.content)) {
    return message.content.map((part) => part?.text ?? "").join("")
  }
  return ""
}

export function isMemoryExtractRequest(messages = []) {
  return messages.some((message) =>
    messageText(message).includes(STUB_MEMORY_EXTRACT_MARKER)
  )
}

export function systemHasLearnedMemory(messages = []) {
  return messages.some(
    (message) =>
      message?.role === "system" && messageText(message).includes(STUB_LEARNED_MEMORY)
  )
}

export function stubMemoryExtractContent(messages = []) {
  const full = messages.map(messageText).join("\n")
  const existingIdx = full.indexOf("Existing memories:")
  const ownerIdx = full.indexOf("Owner message:")
  const existingSection =
    existingIdx >= 0 && ownerIdx > existingIdx ? full.slice(existingIdx, ownerIdx) : ""
  const ownerSection = ownerIdx >= 0 ? full.slice(ownerIdx) : full
  if (
    /prefer answers in russian/i.test(ownerSection) &&
    !existingSection.toLowerCase().includes(STUB_LEARNED_MEMORY.toLowerCase())
  ) {
    return JSON.stringify({ items: [{ content: STUB_LEARNED_MEMORY }] })
  }
  return JSON.stringify({ items: [] })
}

// The ordered SSE payloads (without the "data: " framing) for one request
export function stubReply(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : []
  const hasTool = turnHasToolResult(messages)
  const id = `chatcmpl-walkthrough-${Date.now()}`
  const created = Math.floor(Date.now() / 1000)
  const model = typeof body?.model === "string" ? body.model : STUB_MODEL
  const chunk = (delta, finishReason = null) => ({
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })
  const usage = {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  }
  if (isMemoryExtractRequest(messages)) {
    return [
      chunk({ role: "assistant", content: "" }),
      chunk({ content: stubMemoryExtractContent(messages) }),
      chunk({}, "stop"),
      usage,
    ]
  }
  if (systemHasLearnedMemory(messages)) {
    return [
      chunk({ role: "assistant", content: "" }),
      chunk({ content: STUB_RECALL_REPLY }),
      chunk({}, "stop"),
      usage,
    ]
  }
  if (hasTool) {
    const lastUser = [...messages].reverse().find((m) => m?.role === "user")
    const lastUserText =
      typeof lastUser?.content === "string"
        ? lastUser.content
        : Array.isArray(lastUser?.content)
          ? lastUser.content.map((p) => p?.text ?? "").join("")
          : ""
    if (lastUserText.includes(STUB_LONG_REPLY_MARKER)) {
      const paragraphs = [
        STUB_LONG_REPLY_FIRST_LINE,
        ...Array.from(
          { length: 79 },
          (_, i) =>
            `Section ${i + 2}: walkthrough filler paragraph so this reply extends well past the transcript viewport.`
        ),
      ]
      return [
        chunk({ role: "assistant", content: "" }),
        ...paragraphs.map((paragraph, i) =>
          chunk({ content: i === 0 ? paragraph : `\n\n${paragraph}` })
        ),
        chunk({}, "stop"),
        usage,
      ]
    }
    const batchPrefix =
      "The owner sent these messages in a row. Answer them together in one reply.\n"
    const batchLines = lastUserText.startsWith(batchPrefix)
      ? lastUserText.slice(batchPrefix.length).split("\n").filter(Boolean)
      : null
    const finalContent =
      batchLines && batchLines.length >= 2
        ? `Batched reply: ${batchLines.join(" + ")}\n\n${STUB_FINAL_TEXT}\n\n${STUB_LIST_MARKDOWN}`
        : `${STUB_FINAL_TEXT}\n\n${STUB_LIST_MARKDOWN}`
    return [
      chunk({ role: "assistant", content: "" }),
      chunk({ content: finalContent }),
      chunk({}, "stop"),
      usage,
    ]
  }
  return [
    chunk({ role: "assistant", content: "" }),
    ...STUB_STEP_ONE_CHUNKS.map((content) => chunk({ content })),
    chunk({
      tool_calls: [
        {
          index: 0,
          id: `call_walkthrough_${Date.now()}`,
          type: "function",
          function: { name: "issue_list", arguments: "{}" },
        },
      ],
    }),
    chunk({}, "tool_calls"),
    usage,
  ]
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function readJson(req) {
  let raw = ""
  for await (const piece of req) raw += piece
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

// Starts the stub; resolves { url (the /v1 base URL), port, close() }
export async function startStubModel({ chunkDelayMs = STUB_CHUNK_DELAY_MS } = {}) {
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname
    if (req.method === "GET" && pathname === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({ object: "list", data: [{ id: STUB_MODEL, object: "model" }] })
      )
      return
    }
    if (req.method !== "POST" || pathname !== "/v1/chat/completions") {
      res.writeHead(404, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: { message: "Not found" } }))
      return
    }
    const body = await readJson(req)
    if (!body) {
      res.writeHead(400, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: { message: "Invalid JSON body" } }))
      return
    }
    const messages = Array.isArray(body.messages) ? body.messages : []
    if (!body.stream) {
      const content = isMemoryExtractRequest(messages)
        ? stubMemoryExtractContent(messages)
        : stubReply(body)
            .map((payload) => payload.choices?.[0]?.delta?.content ?? "")
            .join("")
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          id: `chatcmpl-walkthrough-${Date.now()}`,
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: typeof body.model === "string" ? body.model : STUB_MODEL,
          choices: [
            {
              index: 0,
              message: { role: "assistant", content },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        })
      )
      return
    }
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    })
    let closed = false
    res.on("close", () => (closed = true))
    const payloads = stubReply(body)
    const pacedStep =
      !isMemoryExtractRequest(messages) &&
      !systemHasLearnedMemory(messages) &&
      !turnHasToolResult(messages)
    for (const [index, payload] of payloads.entries()) {
      if (closed) return
      // Pace the step-one text and the tool call so a steer can land mid-stream
      if (pacedStep && index > 0 && payload.choices?.length) await sleep(chunkDelayMs)
      res.write(`data: ${JSON.stringify(payload)}\n\n`)
    }
    if (!closed) res.end("data: [DONE]\n\n")
  })
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  const { port } = server.address()
  return {
    port,
    url: `http://127.0.0.1:${port}/v1`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      }),
  }
}

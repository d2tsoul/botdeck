import { getSetting } from "@/lib/config"

// Web access goes through Firecrawl when it is set up (a key for the hosted
// service, or the address of your own server): search returns ranked
// results, fetch returns any page as clean markdown. Without it, search uses
// Exa's hosted MCP server, which needs no key, and fetch reads the page itself.

const CLOUD = "https://api.firecrawl.dev"

function firecrawlBase() {
  return (getSetting("firecrawl.apiUrl") ?? CLOUD).replace(/\/+$/, "")
}

// A server of your own may run without keys
function isSelfHosted() {
  return firecrawlBase() !== CLOUD
}

export function isWebConfigured() {
  return !!getSetting("firecrawl.apiKey") || isSelfHosted()
}

async function firecrawl<T>(
  path: string,
  init: { method?: string; body?: unknown } = {}
) {
  const apiKey = getSetting("firecrawl.apiKey")
  if (!apiKey && !isSelfHosted()) {
    throw new Error(
      "Web access is off: add FIRECRAWL_API_KEY to .env or paste a key in Settings → Integrations."
    )
  }
  const response = await fetch(`${firecrawlBase()}${path}`, {
    method: init.method ?? "POST",
    headers: {
      ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
      "Content-Type": "application/json",
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(60_000),
    cache: "no-store",
  })
  const json = (await response.json().catch(() => null)) as {
    success: boolean
    data?: T
    error?: string
  } | null
  if (!response.ok || !json?.success) {
    throw new Error(
      json?.error ?? `Firecrawl answered ${response.status} ${response.statusText}`
    )
  }
  return json.data as T
}

const clip = (text: string, max: number) =>
  text.length <= max
    ? text
    : `${text.slice(0, max)}\n… ${text.length - max} more characters`

/* ───────────────────────── Exa MCP (zero-key) ───────────────────── */

export const EXA_MCP_URL = "https://mcp.exa.ai/mcp"

export type WebResult = { title: string; url: string; snippet: string }

const snippetOf = (text: string) => clip(text.replace(/\s+/g, " ").trim(), 400)

// The streamable-HTTP answer is JSON or SSE ("data: {…}" lines). The tool's
// text is either JSON ({ results: [...] }) or "Title: …\nURL: …\nText: …" blocks.
export function parseExaMcpResponse(body: string): WebResult[] {
  const payloads = body.trimStart().startsWith("{")
    ? [body]
    : body
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
  type RpcResult = {
    result?: { content?: { type: string; text?: string }[]; isError?: boolean }
    error?: { message?: string }
  }
  const results: WebResult[] = []
  for (const payload of payloads) {
    let message: RpcResult
    try {
      message = JSON.parse(payload) as RpcResult
    } catch {
      continue
    }
    if (message.error)
      throw new Error(`Exa search failed: ${message.error.message ?? "error"}`)
    const texts = (message.result?.content ?? []).flatMap((c) =>
      c.type === "text" && c.text ? [c.text] : []
    )
    if (message.result?.isError) throw new Error(`Exa search failed: ${texts.join(" ")}`)
    for (const text of texts) results.push(...parseExaText(text))
  }
  return results
}

function parseExaText(text: string): WebResult[] {
  try {
    const json = JSON.parse(text) as {
      results?: { title?: string; url?: string; text?: string; summary?: string }[]
    }
    return (json.results ?? []).flatMap((r) =>
      r.url
        ? [
            {
              title: r.title || r.url,
              url: r.url,
              snippet: snippetOf(r.summary ?? r.text ?? ""),
            },
          ]
        : []
    )
  } catch {
    // Plain-text blocks, one per result, each starting at "Title:"
    return text.split(/\n(?=Title:)/).flatMap((block) => {
      const field = (name: string) =>
        block.match(new RegExp(`^${name}:[ \\t]*(.*)$`, "m"))?.[1]?.trim() ?? ""
      const url = field("URL")
      if (!url) return []
      const body = block.match(/^(?:Text|Summary|Highlights):\s*([\s\S]*)$/m)?.[1] ?? ""
      return [{ title: field("Title") || url, url, snippet: snippetOf(body) }]
    })
  }
}

async function exaSearch(query: string, limit: number): Promise<WebResult[]> {
  const apiKey = process.env.EXA_API_KEY?.trim()
  const response = await fetch(EXA_MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(apiKey && { "x-api-key": apiKey }),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "web_search_exa", arguments: { query, numResults: limit } },
    }),
    signal: AbortSignal.timeout(60_000),
    cache: "no-store",
  })
  const body = await response.text()
  if (!response.ok)
    throw new Error(`Exa answered ${response.status} ${response.statusText}`)
  return parseExaMcpResponse(body).slice(0, limit)
}

export async function webSearch(query: string, limit = 5): Promise<WebResult[]> {
  if (!isWebConfigured()) return exaSearch(query, limit)
  const data = await firecrawl<{
    web?: { url: string; title?: string; description?: string }[]
  }>("/v2/search", { body: { query, limit } })

  return (data.web ?? []).map((result) => ({
    title: result.title ?? result.url,
    url: result.url,
    snippet: snippetOf(result.description ?? ""),
  }))
}

// Without Firecrawl: the page itself, tags stripped
async function plainFetch(url: string, maxChars: number) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
    redirect: "follow",
  })
  const raw = await response.text()
  const html = /html/i.test(response.headers.get("content-type") ?? "")
  const text = html
    ? raw
        .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/[ \t]+/g, " ")
        .replace(/\n\s*\n+/g, "\n\n")
        .trim()
    : raw
  return {
    url: response.url || url,
    title: html
      ? (raw.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? null)
      : null,
    status: response.status,
    markdown: clip(text, maxChars),
  }
}

export async function webFetch(url: string, maxChars = 12_000) {
  if (!isWebConfigured()) return plainFetch(url, maxChars)
  const data = await firecrawl<{
    markdown?: string
    metadata?: { title?: string; sourceURL?: string; statusCode?: number }
  }>("/v2/scrape", { body: { url, formats: ["markdown"], onlyMainContent: true } })

  return {
    url: data.metadata?.sourceURL ?? url,
    title: data.metadata?.title ?? null,
    status: data.metadata?.statusCode ?? null,
    markdown: clip(data.markdown ?? "", maxChars),
  }
}

// Used by Settings to prove Firecrawl answers. The hosted service has a free
// call that reports credits; a server of your own has no credits to report
// (and no such call), so it reads a small page instead.
export async function pingFirecrawl() {
  if (isSelfHosted()) {
    await firecrawl("/v2/scrape", {
      body: { url: "https://example.com", formats: ["markdown"] },
    })
    return { selfHosted: true, remainingCredits: null, planCredits: null }
  }
  const data = await firecrawl<{ remainingCredits?: number; planCredits?: number }>(
    "/v2/team/credit-usage",
    { method: "GET" }
  )
  return {
    selfHosted: false,
    remainingCredits: data.remainingCredits ?? null,
    planCredits: data.planCredits ?? null,
  }
}

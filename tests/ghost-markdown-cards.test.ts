import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

function openTestDb() {
  const sqlite = new Database(":memory:")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({ conn: null as null | ReturnType<typeof openTestDb> }))

vi.mock("@/db", () => ({
  get db() {
    current.conn ??= openTestDb()
    return current.conn.db
  },
  get sqlite() {
    current.conn ??= openTestDb()
    return current.conn.sqlite
  },
  DATA_DIR: "",
  DB_PATH: ":memory:",
}))

const toastAdd = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/toast", () => ({ toast: { add: toastAdd } }))

const {
  writeClipboard,
  GhostCodeCard,
  GhostLi,
  GhostOl,
  GhostTableCard,
  GhostUl,
  isNumericTableCell,
  numericCellOffsets,
  CODE_CARD_CLASS,
  TABLE_CARD_CLASS,
  TABLE_CLASS,
  TH_CLASS,
} = await import("@/components/ghost/markdown-cards")
const { MetricCard, metricTrendOf, parseMetricCard } =
  await import("@/components/ghost/metric-card")
const { Markdown } = await import("@/components/thread/markdown")
const {
  AgentMessage,
  BOT_BUBBLE_CLASS,
  BOT_MESSAGE_BUBBLE_CLASS,
  MESSAGE_BUBBLE_CLASS,
  splitRichAssistantText,
  splitTextWithPriceCards,
} = await import("@/components/thread/transcript")
const { buildInstructions, ghostFormattingPrompt } =
  await import("@/lib/agent/instructions")

const html = (el: React.ReactElement) => renderToStaticMarkup(el)
const md = (text: string) => html(React.createElement(Markdown, null, text))
const read = (file: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8")

const PRICE_TABLE = `Bitcoin is steady today.

| Source | Price | 24h |
| --- | --- | --- |
| Binance | $46,680.37 | -0.6% |
| Coinbase | $46,702.10 | +0.4% |`

describe("isNumericTableCell", () => {
  it.each(["$46,680.37", "-0.6%", "+0.4%", "1,234", "42", "€ 12.5", "3.2M", "−7"])(
    "treats %s as numeric",
    (cell) => expect(isNumericTableCell(cell)).toBe(true)
  )
  it.each(["", "Binance", "BTC", "v1.2.3", "12 apples", "2024-01-05", "$"])(
    "treats %s as text",
    (cell) => expect(isNumericTableCell(cell)).toBe(false)
  )
})

describe("GhostTableCard", () => {
  it("renders Markdown tables as a bare card with no Streamdown chrome", () => {
    const out = md(PRICE_TABLE)
    expect(out).toContain('data-ghost-card="table"')
    expect(out).toContain(TABLE_CARD_CLASS)
    expect(TABLE_CARD_CLASS).not.toMatch(
      /\bbg-|\bborder\b|rounded-\[20px\]|\bpx-|\bmy-3\b/
    )
    expect(TABLE_CARD_CLASS).toContain("max-w-[540px]")
    expect(out).toContain("tabular-nums")
    expect(out).toContain("border-[#2B2B2E]")
    expect(out).toContain("border-[#222226]")
    expect(out).toContain('aria-label="Copy table"')
    expect(out).toContain('aria-label="Download table"')
    expect(out).toContain('aria-label="Expand table"')
    expect(out).not.toContain('data-streamdown="table-wrapper"')
    expect(out).toContain("Bitcoin is steady today.")
  })

  it("right-aligns numeric columns and their headers, leaving text columns left", () => {
    const out = md(PRICE_TABLE)
    expect(out).toMatch(/<th[^>]*text-right[^>]*>Price<\/th>/)
    expect(out).toMatch(/<td[^>]*text-right[^>]*>\$46,680\.37<\/td>/)
    expect(out).toMatch(/<td[^>]*text-right[^>]*>-0\.6%<\/td>/)
    expect(out).not.toMatch(/<th[^>]*text-right[^>]*>Source<\/th>/)
    expect(out).not.toMatch(/<td[^>]*text-right[^>]*>Binance<\/td>/)
  })

  it("collects numeric cell offsets from the table tree", () => {
    const cell = (tag: string, text: string, offset: number) => ({
      type: "element",
      tagName: tag,
      position: { start: { offset } },
      children: [{ type: "text", value: text }],
    })
    const table = {
      type: "element",
      tagName: "table",
      children: [
        { tagName: "tr", children: [cell("th", "Name", 1), cell("th", "Qty", 2)] },
        { tagName: "tr", children: [cell("td", "Pens", 3), cell("td", "1,234", 4)] },
      ],
    }
    expect([...numericCellOffsets(table)].sort()).toEqual([2, 4])
    expect(numericCellOffsets(undefined).size).toBe(0)
  })

  it("renders a direct table with the default label", () => {
    const out = html(
      React.createElement(
        GhostTableCard,
        null,
        React.createElement(
          "tbody",
          null,
          React.createElement("tr", null, React.createElement("td", null, "x"))
        )
      )
    )
    expect(out).toContain(">Table<")
  })
})

describe("message text size", () => {
  const TOKEN = "text-[length:var(--message-text)]"
  const FIXED_SIZES = ["text-[12px]", "text-[13px]", "text-[14px]"]

  it("sizes table cells and headers with the message text token", () => {
    for (const cls of [TABLE_CLASS, TH_CLASS]) {
      expect(cls).toContain(TOKEN)
      for (const size of FIXED_SIZES) expect(cls).not.toContain(size)
    }
    expect(TABLE_CLASS).toContain("tabular-nums")
    expect(TH_CLASS).toContain("text-[#9A9AA0]")
    expect(TH_CLASS).toContain("font-normal")
  })

  it("renders table and code cards with no fixed text sizes", () => {
    const table = md(PRICE_TABLE)
    const direct = html(
      React.createElement(
        GhostTableCard,
        null,
        React.createElement(
          "tbody",
          null,
          React.createElement("tr", null, React.createElement("td", null, "x"))
        )
      )
    )
    const code = html(
      React.createElement(GhostCodeCard, { code: "x = 1", language: "ts" })
    )
    for (const out of [table, direct, code]) {
      expect(out).toContain(TOKEN)
      for (const size of FIXED_SIZES) expect(out).not.toContain(size)
    }
    expect(code).toContain(
      `font-mono ${TOKEN} leading-[var(--message-leading)] text-[#ADBAC7]`
    )
  })

  it("keeps every .prose-xiryn rule at the message text size, headings bold", () => {
    const css = read("app/globals.css")
    const prose = css
      .split("\n")
      .filter(
        (line, i, lines) =>
          /\.prose-xiryn/.test(lines[i - 1] ?? "") || /\.prose-xiryn/.test(line)
      )
      .join("\n")
    for (const size of ["text-[18px]", "text-[21px]", "text-[24px]", "0.86em"]) {
      expect(prose).not.toContain(size)
    }
    expect(css).toMatch(
      /\.prose-xiryn \{\n {2}@apply text-\[length:var\(--message-text\)\] leading-\[var\(--message-leading\)\]/
    )
    expect(css).toMatch(
      /\.prose-xiryn :where\(h1, h2, h3, h4\) \{\n {2}@apply font-semibold/
    )
    expect(css).toMatch(/font-mono text-\[1em\]/)
  })
})

describe("writeClipboard", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    toastAdd.mockReset()
  })
  const errorToast = { type: "error", title: "Couldn't copy to the clipboard" }

  it("returns true without a toast when the write resolves", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    await expect(writeClipboard("hello")).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith("hello")
    expect(toastAdd).not.toHaveBeenCalled()
  })

  it("returns false and shows the error toast when the write rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("NotAllowedError"))
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    await expect(writeClipboard("hello")).resolves.toBe(false)
    expect(toastAdd).toHaveBeenCalledWith(errorToast)
  })

  it("returns false and shows the error toast when navigator.clipboard is missing", async () => {
    vi.stubGlobal("navigator", {})
    await expect(writeClipboard("hello")).resolves.toBe(false)
    expect(toastAdd).toHaveBeenCalledWith(errorToast)
  })
})

describe("GhostCodeCard", () => {
  it("renders fenced code as a bare card with a language header and actions", () => {
    const out = md("Run this:\n\n```bash\nnpm run build\n```")
    expect(out).toContain('data-ghost-card="code"')
    expect(out).toContain(CODE_CARD_CLASS)
    expect(CODE_CARD_CLASS).not.toMatch(
      /\bbg-|\bborder\b|rounded-\[20px\]|\bpx-|\bmy-3\b/
    )
    expect(out).toContain(">bash<")
    expect(out).toContain('aria-label="Copy code"')
    expect(out).toContain('aria-label="Expand code"')
    expect(out).toContain("npm run build")
    expect(out).toContain(
      "text-[length:var(--message-text)] leading-[var(--message-leading)]"
    )
    expect(out).not.toContain('data-streamdown="code-block"')
  })

  it("labels untagged code as Code", () => {
    const out = html(React.createElement(GhostCodeCard, { code: "x = 1" }))
    expect(out).toContain(">Code<")
    expect(out).toContain("x = 1")
  })

  it("keeps inline code inline with Ghost styling", () => {
    const out = md("Use `npm test` here.")
    expect(out).not.toContain("data-ghost-card")
    expect(out).toContain("bg-[#222226]")
    expect(out).toContain("npm test")
  })
})

describe("MetricCard", () => {
  const block = {
    title: "This week",
    items: [
      { label: "Revenue", value: "$12.4k", delta: "+8%", trend: "up" },
      { label: "Churn", value: "2.1%", delta: "-0.3%", trend: "down" },
      { label: "NPS", value: "54", delta: "0", trend: "flat" },
    ],
  }

  it("parses a metric-card block into a card with trend colors", () => {
    const data = parseMetricCard(JSON.stringify(block))!
    expect(data.title).toBe("This week")
    expect(data.items).toHaveLength(3)
    const out = html(React.createElement(MetricCard, data))
    expect(out).toContain('data-ghost-card="metric"')
    expect(out).not.toContain("rounded-[20px]")
    expect(out).not.toContain("bg-[#1A1A1D]")
    expect(out).toContain("tabular-nums")
    expect(out).toContain("text-[#34D17A]")
    expect(out).toContain("text-[#FF7A4D]")
    expect(out).toContain("$12.4k")
  })

  it("infers trend from the delta sign and caps items at four", () => {
    expect(metricTrendOf({ label: "a", value: "1", delta: "+2%" })).toBe("up")
    expect(metricTrendOf({ label: "a", value: "1", delta: "-2%" })).toBe("down")
    expect(metricTrendOf({ label: "a", value: "1" })).toBe("flat")
    const many = {
      items: Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, value: i })),
    }
    expect(parseMetricCard(JSON.stringify(many))!.items).toHaveLength(4)
  })

  it.each(["", "{", "[]", '{"items":[]}', '{"items":[{"label":"x"}]}', "null"])(
    "rejects malformed body %j",
    (raw) => expect(parseMetricCard(raw)).toBeNull()
  )
})

describe("splitRichAssistantText", () => {
  it("splits prose, metric cards and price cards into sibling segments", () => {
    const text = [
      "Here is the summary.",
      "```metric-card",
      '{"items":[{"label":"Users","value":"1,204","delta":"+3%","trend":"up"}]}',
      "```",
      "And the price:",
      "```price-card",
      '{"symbol":"BTC","window":"1D"}',
      "```",
    ].join("\n")
    const kinds = splitRichAssistantText(text).map((s) => s.kind)
    expect(kinds).toEqual(["markdown", "metric-card", "markdown", "price-card"])
    expect(splitTextWithPriceCards).toBe(splitRichAssistantText)
  })

  it("keeps a malformed metric-card block as Markdown", () => {
    const segs = splitRichAssistantText("Numbers:\n```metric-card\n{not json\n```")
    expect(segs.map((s) => s.kind)).toEqual(["markdown", "markdown"])
    expect(segs[1]).toMatchObject({
      kind: "markdown",
      text: expect.stringContaining("{not json"),
    })
  })

  it("renders metric cards and malformed fallbacks inside an agent message without crashing", () => {
    const render = (text: string) =>
      html(
        React.createElement(AgentMessage, {
          message: {
            id: "m",
            role: "assistant",
            parts: [{ type: "text", text }],
          } as never,
          members: [
            { id: "a", name: "Grok", role: "bot", glyph: "g", model: null },
          ] as never,
          streaming: false,
        })
      )
    const good = render(
      'KPIs:\n```metric-card\n{"items":[{"label":"Users","value":"1,204"}]}\n```'
    )
    expect(good).toContain('data-ghost-card="metric"')
    expect(good).toContain("gap-3")
    const bad = render("KPIs:\n```metric-card\n{oops\n```")
    expect(bad).not.toContain('data-ghost-card="metric"')
    expect(bad).toContain('data-ghost-card="code"')
  })
})

describe("bot prose bubble", () => {
  it("shares the message bubble shape on --fill-strong", () => {
    expect(BOT_MESSAGE_BUBBLE_CLASS).toContain(MESSAGE_BUBBLE_CLASS)
    expect(BOT_MESSAGE_BUBBLE_CLASS).toContain("bg-[var(--fill-strong)]")
    expect(BOT_MESSAGE_BUBBLE_CLASS).not.toMatch(/\bborder\b/)
    // The prose inside adds no second background or padding
    expect(BOT_BUBBLE_CLASS).toContain("leading-[var(--message-leading)]")
    expect(BOT_BUBBLE_CLASS).toContain("text-[#F2F2F3]")
    expect(BOT_BUBBLE_CLASS).not.toMatch(/\bbg-|\bborder\b|rounded|px-4|py-3/)
  })

  it("uses the message text tokens on price-card fallback with no fixed 15px text", () => {
    const priceCard = read("components/ghost/price-card.tsx")
    expect(priceCard).not.toContain("text-[15px]")
    expect(priceCard).toContain(
      "text-[length:var(--message-text)] leading-[var(--message-leading)]"
    )
  })

  it("styles prose links, inline code and quotes without blue chrome", () => {
    const css = read("app/globals.css")
    expect(css).toContain("decoration-[#8F8F91]/60")
    expect(css).toContain("rounded-[6px] bg-[#222226] px-[0.38em] py-[0.12em]")
    expect(css).toContain("border-l-2 border-[#2B2B2E] pl-3.5 text-[#C8C8CC]")
    expect(css).not.toContain("text-rigel underline")
  })
})

describe("Ghost lists", () => {
  const STREAMDOWN_LIST_CLASSES = [
    "list-disc",
    "list-decimal",
    "list-inside",
    "[li_&]:pl-6",
  ]

  it("renders unordered and ordered lists without Streamdown list classes", () => {
    const unordered = md("- a\n- b")
    const ordered = md("1. a\n2. b")
    expect(unordered).toContain("<ul>")
    expect(unordered).toContain("<li>a</li>")
    expect(ordered).toContain("<ol>")
    expect(ordered).toContain("<li>a</li>")
    for (const out of [unordered, ordered]) {
      for (const cls of STREAMDOWN_LIST_CLASSES) {
        expect(out).not.toContain(cls)
      }
      expect(out).not.toContain("data-streamdown")
    }
  })

  it("sets counter-reset from the start prop on ordered lists", () => {
    const out = md("3. third\n4. fourth")
    expect(out).toContain('start="3"')
    expect(out).toContain("counter-reset:ghost-list 2")

    const direct = html(
      React.createElement(
        GhostOl,
        { start: 5 },
        React.createElement(GhostLi, null, "fifth")
      )
    )
    expect(direct).toContain('start="5"')
    expect(direct).toContain("counter-reset:ghost-list 4")

    const plainUl = html(
      React.createElement(GhostUl, null, React.createElement(GhostLi, null, "item"))
    )
    expect(plainUl).toBe("<ul><li>item</li></ul>")
  })

  it("renders <strong> inside a list item for bold leads", () => {
    const out = md("- **Lead:** text\n- plain")
    expect(out).toContain("<li><strong>Lead:</strong> text</li>")
  })

  it("scopes marker-free list, counter, muted number, hairline divider and nesting rules to .prose-xiryn", () => {
    const css = read("app/globals.css")
    expect(css).toContain(".prose-xiryn :where(ul, ol)")
    expect(css).toContain("list-style: none;")
    expect(css).toContain("padding-left: 0;")
    expect(css).toContain(".prose-xiryn :where(li) + :where(li)")
    expect(css).toContain("border-top: 1px solid var(--hairline);")
    expect(css).toContain(".prose-xiryn :where(ol > li)::before")
    expect(css).toContain("content: counter(ghost-list);")
    expect(css).toContain("color: var(--ink-muted);")
    expect(css).toContain("font-variant-numeric: tabular-nums;")
    expect(css).toContain(".prose-xiryn :where(li) :where(ul, ol)")
    expect(css).toContain(".prose-xiryn :where(li > p)")
    expect(css).not.toContain("@apply list-disc pl-5;")
    expect(css).not.toContain("@apply list-decimal pl-5;")
  })

  it("leaves non-chat lists in components/ui/field.tsx untouched", () => {
    const field = read("components/ui/field.tsx")
    expect(field).toContain("list-disc")
  })
})

describe("ghostFormattingPrompt", () => {
  it("teaches the Ghost card contract", () => {
    const prompt = ghostFormattingPrompt()
    expect(prompt).toContain("```price-card")
    expect(prompt).toContain("```metric-card")
    expect(prompt).toContain("Markdown tables")
    expect(prompt).toContain("file://")
  })

  it("is part of buildInstructions, which names Ghost instead of Xiryn", () => {
    const agent = { id: "a1", name: "Grok", role: "analyst", instructions: null } as never
    const out = buildInstructions(agent, { workstation: false, web: false } as never)
    expect(out).toContain(ghostFormattingPrompt())
    expect(out).toContain("You run inside Ghost")
    expect(out).not.toContain("You run inside Xiryn")
  })

  it("is part of the native harness system prompt", () => {
    const src = read("lib/agent/runtime.ts")
    const body = src.slice(src.indexOf("function harnessSystemPrompt"))
    expect(body.slice(0, body.indexOf("\n}"))).toContain("ghostFormattingPrompt()")
  })

  it("sets a 2–4 line default length rule and names exceptions while preserving card contracts", () => {
    const prompt = ghostFormattingPrompt()
    expect(prompt).not.toContain(
      "- Be concise. Lead with one short plain sentence before any table or card."
    )
    expect(prompt).toContain("2–4 lines")
    expect(prompt).toMatch(/lead with the answer/i)
    expect(prompt).toMatch(/comparison/i)
    expect(prompt).toMatch(/report/i)
    expect(prompt).toContain("```price-card")
    expect(prompt).toContain("```metric-card")
    expect(prompt).toContain("```ghost-task")
  })
})

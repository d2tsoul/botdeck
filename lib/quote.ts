export const MAX_QUOTE_LENGTH = 500
export const SHORT_QUOTE_LENGTH = 80

export function normalizeQuote(raw: string): string | null {
  const collapsed = raw.replace(/\s+/g, " ").trim()
  if (!collapsed) return null
  if (collapsed.length <= MAX_QUOTE_LENGTH) return collapsed
  return `${collapsed.slice(0, MAX_QUOTE_LENGTH - 1).trimEnd()}…`
}

export function shortenQuote(quote: string, max = SHORT_QUOTE_LENGTH): string {
  const collapsed = quote.replace(/\s+/g, " ").trim()
  if (collapsed.length <= max) return collapsed
  return `${collapsed.slice(0, max - 1).trimEnd()}…`
}

export function frameQuote(text: string, quote: string): string {
  const prefix = `About this part of your reply: "${quote}"`
  return text ? `${prefix}\n\n${text}` : prefix
}

export function quoteOf(
  message: { metadata?: { quote?: unknown } } | null | undefined
): string | null {
  const raw = message?.metadata?.quote
  return typeof raw === "string" ? normalizeQuote(raw) : null
}

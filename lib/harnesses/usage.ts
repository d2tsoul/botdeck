import { toMicros } from "@/lib/providers/pricing"

// What Claude Code reports in its stream-json `result` event: the turn's
// tokens and cost, and how full its context window is after the turn.

export type HarnessUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  costUsd: number
  // What the model read on its last step: its context right now
  contextTokens: number
  contextWindow: number | null
}

type Json = Record<string, unknown>

const num = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0
const record = (value: unknown): Json | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null

// Everything a step read: fresh input plus cache reads and writes
const promptTokens = (usage: Json) =>
  num(usage.input_tokens) +
  num(usage.cache_read_input_tokens) +
  num(usage.cache_creation_input_tokens)

function contextWindowOf(modelUsage: Json | null, model?: string | null): number | null {
  if (!modelUsage) return null
  const exact = model ? record(modelUsage[model])?.contextWindow : undefined
  if (typeof exact === "number") return exact
  for (const entry of Object.values(modelUsage)) {
    const window = record(entry)?.contextWindow
    if (typeof window === "number") return window
  }
  return null
}

// A claude `result` event → its usage, or null when it has none
export function parseClaudeUsage(
  event: Json,
  model?: string | null
): HarnessUsage | null {
  const usage = record(event.usage)
  if (!usage) return null
  const iterations = Array.isArray(usage.iterations) ? usage.iterations : []
  const last = record(iterations[iterations.length - 1]) ?? usage
  return {
    inputTokens: num(usage.input_tokens),
    outputTokens: num(usage.output_tokens),
    cacheReadTokens: num(usage.cache_read_input_tokens),
    cacheCreationTokens: num(usage.cache_creation_input_tokens),
    costUsd: num(event.total_cost_usd),
    contextTokens: promptTokens(last),
    contextWindow: contextWindowOf(record(event.modelUsage), model),
  }
}

// Several results in one run (steering): tokens and cost add up, the
// context is the last one's
export function sumHarnessUsage(
  total: HarnessUsage | null,
  next: HarnessUsage
): HarnessUsage {
  if (!total) return next
  return {
    inputTokens: total.inputTokens + next.inputTokens,
    outputTokens: total.outputTokens + next.outputTokens,
    cacheReadTokens: total.cacheReadTokens + next.cacheReadTokens,
    cacheCreationTokens: total.cacheCreationTokens + next.cacheCreationTokens,
    costUsd: total.costUsd + next.costUsd,
    contextTokens: next.contextTokens,
    contextWindow: next.contextWindow,
  }
}

// The `turns` columns for a harness turn. As with the AI SDK, cached
// tokens are part of the input; the CLI's own cost is kept as given.
export function harnessTurnValues(usage: HarnessUsage | null | undefined) {
  if (!usage) {
    return {
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      costMicros: 0,
      costUsd: 0,
      contextTokens: null,
      contextWindow: null,
    }
  }
  return {
    inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens,
    cachedTokens: usage.cacheReadTokens,
    outputTokens: usage.outputTokens,
    costMicros: toMicros(usage.costUsd),
    costUsd: usage.costUsd,
    contextTokens: usage.contextTokens,
    contextWindow: usage.contextWindow,
  }
}

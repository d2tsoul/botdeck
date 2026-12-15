import { generateText, isStepCount, type LanguageModelUsage, type ToolSet } from "ai"

import { db } from "@/db"
import { agents, type Agent } from "@/db/schema"
import { buildInstructions } from "@/lib/agent/instructions"
import { createMessageBotTool, type MessageBotResult } from "@/lib/agent/tools"
import { parseHarnessSpec } from "@/lib/harnesses/runner"
import { callCost, findPrice, type CustomPrices } from "@/lib/providers/pricing"
import { createModel, resolveModelSpec } from "@/lib/providers/registry"

/* ─────────────────────────── bot messages ─────────────────────────
 * A bot asks another bot something and gets its answer back as a tool
 * result, keeping the turn. The recipient answers once on its own model,
 * with no tools but message_bot: nothing acts on the host. One counter
 * covers the whole turn, recipients' messages included, so two bots
 * can't loop.
 * ────────────────────────────────────────────────────────────────── */

export const MESSAGE_LIMIT = 5

// The one model call the recipient makes; swapped out in tests
export type GenerateReply = (args: {
  spec: string
  instructions: string
  prompt: string
  tools: ToolSet
  abortSignal?: AbortSignal
  onUsage: (usage: LanguageModelUsage) => void
}) => Promise<string>

const generateReply: GenerateReply = async ({
  spec,
  instructions,
  prompt,
  tools,
  abortSignal,
  onUsage,
}) => {
  const result = await generateText({
    model: createModel(spec),
    instructions,
    prompt,
    tools,
    // Room to message on and still answer
    stopWhen: isStepCount(4),
    abortSignal,
    onLanguageModelCallEnd: (call) => onUsage(call.usage),
  })
  return result.text
}

// A model spec the recipient can answer on, or null when it can't take messages
function replySpec(agent: Agent) {
  const spec = resolveModelSpec(agent.model)
  if (!spec || parseHarnessSpec(spec)) return null
  try {
    createModel(spec)
    return spec
  } catch {
    return null
  }
}

export function createMessenger({
  channel,
  addUsage,
  abortSignal,
  describeError = (error) => (error instanceof Error ? error.message : String(error)),
  generate = generateReply,
  listAgents = () => db.select().from(agents).all(),
  specOf = replySpec,
}: {
  channel?: "web" | "telegram"
  // The turn's meter: each call priced at the model that made it
  addUsage: (usage: LanguageModelUsage, spec: string) => void
  abortSignal?: AbortSignal
  describeError?: (error: unknown, spec: string) => string
  generate?: GenerateReply
  listAgents?: () => Agent[]
  specOf?: (agent: Agent) => string | null
}) {
  let sent = 0

  const send = async (
    from: Agent,
    to: string,
    message: string
  ): Promise<MessageBotResult> => {
    const name = to.trim()
    const wanted = name.toLowerCase()
    const matches = listAgents().filter(
      (agent) => agent.name.trim().toLowerCase() === wanted
    )
    if (matches.length === 0) throw new Error(`No bot is called ${name}.`)
    if (matches.length > 1) {
      throw new Error(
        `More than one bot is called ${name}, so it's ambiguous who to message.`
      )
    }
    const recipient = matches[0]
    if (recipient.id === from.id) throw new Error("You can't message yourself.")
    if (sent >= MESSAGE_LIMIT) {
      throw new Error(`Message limit reached (${MESSAGE_LIMIT} per turn).`)
    }
    const spec = specOf(recipient)
    if (!spec) throw new Error(`${recipient.name} can't take messages right now.`)
    abortSignal?.throwIfAborted()
    sent++

    let reply: string
    try {
      reply = await generate({
        spec,
        instructions:
          buildInstructions(recipient, { workstation: false, web: false, channel }) +
          `\n\n# Message from another bot\n${from.name} is messaging you directly. Answer them in one reply; it goes back to ${from.name}, not to the person. You have no tools here except message_bot.`,
        prompt: message,
        tools: createMessageBotTool((next, text) => send(recipient, next, text)),
        abortSignal,
        onUsage: (usage) => addUsage(usage, spec),
      })
    } catch (error) {
      throw new Error(describeError(error, spec))
    }
    return {
      agentId: recipient.id,
      name: recipient.name,
      from: from.id,
      fromName: from.name,
      message,
      reply,
    }
  }

  return { send, sent: () => sent }
}

// A turn's tokens and cost. Priced call by call at the rate of whichever
// model made the call; null once any call ran on a model without a price.
export function createUsageMeter(custom: CustomPrices = {}) {
  const meter = {
    input: 0,
    output: 0,
    reasoning: 0,
    cached: 0,
    steps: 0,
    toolCalls: 0,
    cost: 0 as number | null,
    add(step: LanguageModelUsage, spec: string) {
      const call = {
        input: step.inputTokens ?? 0,
        output: step.outputTokens ?? 0,
        cached: step.inputTokenDetails?.cacheReadTokens ?? 0,
      }
      meter.input += call.input
      meter.output += call.output
      meter.reasoning += step.outputTokenDetails?.reasoningTokens ?? 0
      meter.cached += call.cached
      const callUsd = callCost(findPrice(spec, { custom }), call)
      meter.cost = meter.cost === null || callUsd === null ? null : meter.cost + callUsd
    },
  }
  return meter
}

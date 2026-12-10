import { getBotInfo } from "@/lib/bot-info"

// Live summary for the Bot Information panel
export async function GET(_: Request, ctx: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await ctx.params
  const info = await getBotInfo(agentId)
  if (!info) return Response.json({ error: "Bot not found" }, { status: 404 })
  return Response.json(info)
}

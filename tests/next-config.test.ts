import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import nextConfig from "../next.config"

describe("next.config.ts", () => {
  it("disables experimental.agentUpgrade so builds do not edit AGENTS.md", () => {
    expect(nextConfig.experimental?.agentUpgrade).toBe(false)
  })

  it("keeps agentRules disabled", () => {
    expect(nextConfig.agentRules).toBe(false)
  })

  it("leaves AGENTS.md free of the Next.js agent-upgrade block", () => {
    const agentsMd = fs.readFileSync(path.join(__dirname, "../AGENTS.md"), "utf8")
    expect(agentsMd).not.toContain("nextjs-agent-upgrade")
  })
})

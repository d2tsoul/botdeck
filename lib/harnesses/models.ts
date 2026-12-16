import type { HarnessId } from "@/db/schema"

// The models and effort levels the composer offers for the native CLI
// harnesses, and how to install each CLI. Client-safe: no Node-only imports.

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const
export type EffortLevel = (typeof EFFORT_LEVELS)[number]
export const DEFAULT_EFFORT: EffortLevel = "medium"

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === "string" && (EFFORT_LEVELS as readonly string[]).includes(value)
}

export const EFFORT_OPTIONS: { id: EffortLevel; label: string }[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra high" },
  { id: "max", label: "Max" },
]

export type ComposerHarnessModel = {
  spec: string
  label: string
  shortLabel: string
  harness: HarnessId
  group: string
}

export const COMPOSER_HARNESS_MODELS: ComposerHarnessModel[] = [
  {
    spec: "harness:claude/claude-fable-5-2",
    label: "Claude Fable 5.2",
    shortLabel: "Fable 5.2",
    harness: "claude",
    group: "Claude Code",
  },
  {
    spec: "harness:claude/claude-opus-5-5",
    label: "Claude Opus 5.5",
    shortLabel: "Opus 5.5",
    harness: "claude",
    group: "Claude Code",
  },
  {
    spec: "harness:claude/claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    shortLabel: "Sonnet 5.5",
    harness: "claude",
    group: "Claude Code",
  },
  {
    spec: "harness:claude/claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    shortLabel: "Haiku 5.5",
    harness: "claude",
    group: "Claude Code",
  },
  {
    spec: "harness:agy/gemini-4-neon-medium",
    label: "Gemini 4 Neon",
    shortLabel: "Gemini 4 Neon",
    harness: "agy",
    group: "Antigravity",
  },
  {
    spec: "harness:agy/gemini-4-carbon-medium",
    label: "Gemini 4 Carbon",
    shortLabel: "Gemini 4 Carbon",
    harness: "agy",
    group: "Antigravity",
  },
  {
    spec: "harness:agy/gemini-4-hydrogen-medium",
    label: "Gemini 4 Hydrogen",
    shortLabel: "Gemini 4 Hydrogen",
    harness: "agy",
    group: "Antigravity",
  },
]

// agy models encode effort in a suffix; "max" (and "xhigh" where there is no
// xhigh tier) maps to each model's top tier
const XHIGH_MODELS = new Set(["gemini-4-neon", "gemini-4-hydrogen"])
const HIGH_MODELS = new Set(["gemini-4-carbon", "claude-opus-5-5", "claude-sonnet-5-5"])
const EFFORT_SUFFIX = /-(low|medium|high|xhigh)$/

// "gemini-4-neon-medium" + "max" → "gemini-4-neon-xhigh"; unknown models pass through
export function resolveAgyModelForEffort(
  model: string,
  effort?: EffortLevel | null
): string {
  if (!effort) return model
  const base = model.replace(EFFORT_SUFFIX, "")
  if (XHIGH_MODELS.has(base)) return `${base}-${effort === "max" ? "xhigh" : effort}`
  if (HIGH_MODELS.has(base))
    return `${base}-${effort === "max" || effort === "xhigh" ? "high" : effort}`
  return model
}

// "harness:claude/claude-opus-5-5" → "Opus 5.5", "openai/gpt-6-luna" → "gpt-6-luna"
export function labelForModelSpec(spec: string | null | undefined): string {
  const value = spec?.trim() ?? ""
  if (!value) return ""
  const known = COMPOSER_HARNESS_MODELS.find(
    (m) => m.spec.toLowerCase() === value.toLowerCase()
  )
  if (known) return known.shortLabel
  const harness = /^harness:(claude|agy)$/i.exec(value)?.[1]?.toLowerCase()
  if (harness) return HARNESS_INSTALL_INFO[harness as HarnessId].name
  const slash = value.lastIndexOf("/")
  return slash === -1 ? value : value.slice(slash + 1)
}

export type HarnessInstallInfo = {
  id: HarnessId
  name: string
  binary: string
  commandMacLinux: string
  commandWindows: string
  docsUrl: string
  signInHint: string
}

export const HARNESS_IDS = ["claude", "agy"] as const

export function isHarnessId(value: unknown): value is HarnessId {
  return value === "claude" || value === "agy"
}

export const CLAUDE_LOGIN_METHODS = ["claudeai", "console", "sso"] as const
export type ClaudeLoginMethod = (typeof CLAUDE_LOGIN_METHODS)[number]

export const CLAUDE_LOGIN_OPTIONS: readonly { id: ClaudeLoginMethod; label: string }[] = [
  { id: "claudeai", label: "Claude account (Pro, Max, Team)" },
  { id: "console", label: "Anthropic Console (pay per use)" },
  { id: "sso", label: "Single sign-on (SSO)" },
]

export type HarnessStatusEntry = {
  id: HarnessId
  installed: boolean
  version: string | null
  signedIn: boolean
  plan: string | null
}

export type HarnessSimulationMode = "missing" | "signed-out" | "ready"

export function parseHarnessSimulation(
  value: string | string[] | null | undefined
): HarnessSimulationMode | null {
  const first = Array.isArray(value) ? value[0] : value
  const normalized = first?.trim().toLowerCase()
  if (normalized === "missing" || normalized === "signed-out" || normalized === "ready") {
    return normalized
  }
  return null
}

export const HARNESS_INSTALL_INFO: Record<HarnessId, HarnessInstallInfo> = {
  claude: {
    id: "claude",
    name: "Claude Code",
    binary: "claude",
    commandMacLinux: "curl -fsSL https://claude.ai/install.sh | bash",
    commandWindows: "irm https://claude.ai/install.ps1 | iex",
    docsUrl: "https://docs.anthropic.com/en/docs/claude-code",
    signInHint: "Run `claude` once in Terminal if you need to sign in.",
  },
  agy: {
    id: "agy",
    name: "Antigravity",
    binary: "agy",
    commandMacLinux: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    commandWindows: "irm https://antigravity.google/cli/install.ps1 | iex",
    docsUrl: "https://antigravity.google/docs/getting-started",
    signInHint: "Run `agy login` in Terminal to connect your Google account.",
  },
}

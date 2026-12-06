/** API shapes that live behind a custom base URL. */
export const CUSTOM_PROVIDERS = [
  { value: "openai", labelKey: "settings.aiOpenai" },
  { value: "openaiResponses", labelKey: "settings.aiResponses" },
  { value: "anthropic", labelKey: "settings.aiAnthropic" },
  { value: "gemini", labelKey: "settings.aiGemini" },
] as const

/**
 * Commands that launch an ACP agent over stdio. These speak JSON-RPC, so the
 * prompt travels inside the protocol instead of on argv.
 */
export const ACP_AGENTS = [
  { id: "pi", label: "Pi", command: "npx -y pi-acp", detect: "pi" },
  {
    id: "codex",
    label: "Codex",
    command: "npx -y @agentclientprotocol/codex-acp",
    detect: "codex",
  },
  {
    id: "claude",
    label: "Claude Code",
    command: "npx -y @agentclientprotocol/claude-agent-acp",
    detect: "claude",
  },
  { id: "omp", label: "Oh My Pi", command: "omp acp", detect: "omp" },
  {
    id: "deepseek",
    label: "DeepSeek Harness",
    command: "dsh --profile acp",
    detect: "dsh",
  },
  {
    id: "opencode",
    label: "OpenCode",
    command: "opencode acp",
    detect: "opencode",
  },
  {
    id: "antigravity",
    label: "Antigravity",
    command: "agy acp",
    detect: "agy",
  },
  {
    id: "copilot",
    label: "GitHub Copilot",
    command: "npx -y @github/copilot --acp",
    detect: "copilot",
  },
  {
    id: "cursor",
    label: "Cursor",
    command: "cursor-agent acp",
    detect: "cursor-agent",
  },
  {
    id: "qwen",
    label: "Qwen Code",
    command: "npx -y @qwen-code/qwen-code --acp --experimental-skills",
    detect: "qwen",
  },
  {
    id: "cline",
    label: "Cline",
    command: "npx -y cline --acp",
    detect: "cline",
  },
  { id: "amp", label: "Amp", command: "amp-acp", detect: "amp" },
  {
    id: "kimi",
    label: "Kimi Code",
    command: "npx -y @moonshot-ai/kimi-code acp",
    detect: "kimi",
  },
  {
    id: "minimax",
    label: "MiniMax Code",
    command: "npx -y @minimax-ai/code-acp acp",
    detect: "minimax",
  },
  {
    id: "mistral",
    label: "Mistral Vibe",
    command: "vibe-acp",
    detect: "vibe-acp",
  },
  {
    id: "grok",
    label: "Grok Build",
    command: "npx -y @xai-official/grok agent stdio",
    detect: "grok",
  },
  { id: "junie", label: "Junie", command: "junie --acp=true", detect: "junie" },
] as const

/** Agents the user switched on. The saved list is the only source. */
export function visibleAgents(
  enabled?: string[]
): readonly (typeof ACP_AGENTS)[number][] {
  return ACP_AGENTS.filter((agent) => enabled?.includes(agent.id))
}

/** Shown first when nothing is installed yet. */
export const TOP_AGENT_IDS = [
  "pi",
  "codex",
  "claude",
  "omp",
  "deepseek",
] as const

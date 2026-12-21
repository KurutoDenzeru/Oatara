import type { AiProvider, CustomProvider, Settings } from "@/lib/types"
/** API shapes that live behind a custom base URL. */
export const CUSTOM_PROVIDERS = [
  { value: "openai", labelKey: "settings.aiOpenai" },
  { value: "openaiResponses", labelKey: "settings.aiResponses" },
  { value: "anthropic", labelKey: "settings.aiAnthropic" },
  { value: "gemini", labelKey: "settings.aiGemini" },
  { value: "ollama", labelKey: "settings.aiOllama" },
  { value: "chatgpt", labelKey: "settings.aiChatGPT" },
] as const

/** Quick-add API provider presets. */
export const AI_PROVIDER_PRESETS = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    shape: "openai" as AiProvider,
  },
  {
    id: "anthropic",
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    shape: "anthropic" as AiProvider,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    shape: "openai" as AiProvider,
  },
  {
    id: "gemini",
    name: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    shape: "gemini" as AiProvider,
  },
  {
    id: "ollama",
    name: "Ollama",
    baseUrl: "http://127.0.0.1:11434",
    shape: "ollama" as AiProvider,
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    shape: "openai" as AiProvider,
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    baseUrl: "https://chatgpt.com/backend-api/codex/responses",
    shape: "chatgpt" as AiProvider,
  },
] as const

/** The user's custom endpoints, with a stock entry when none are saved. */
export function customProvidersOf(settings: Settings): CustomProvider[] {
  if (settings.customProviders && settings.customProviders.length > 0) {
    return settings.customProviders
  }
  return [
    {
      id: "default",
      name: "Custom provider",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      shape: "openai" as AiProvider,
    },
  ]
}

export function activeCustomProvider(
  settings: Settings
): CustomProvider | null {
  const list = customProvidersOf(settings)
  return (
    list.find((entry) => entry.id === settings.activeCustomProviderId) ??
    list[0] ??
    null
  )
}

/** Settings patch for choosing `modelId` on custom provider `providerId`. */
export function applyProviderSelection(
  settings: Settings,
  providerId: string,
  modelId: string
): Settings {
  const entry = customProvidersOf(settings).find(
    (candidate) => candidate.id === providerId
  )
  return {
    ...settings,
    activeAgentId: "",
    activeCustomProviderId:
      entry?.id ?? settings.activeCustomProviderId ?? null,
    aiModel: modelId,
  }
}

/** Settings patch for choosing `modelId` on ACP agent `agentId`. */
export function applyAgentSelection(
  settings: Settings,
  agentId: string,
  modelId: string
): Settings {
  return {
    ...settings,
    activeAgentId: agentId,
    aiModel: modelId,
  }
}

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

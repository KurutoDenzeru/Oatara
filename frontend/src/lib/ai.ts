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
  {
    id: "codex",
    label: "Codex",
    command: "npx -y @agentclientprotocol/codex-acp",
    detect: "codex",
    description: "OpenAI Codex over ACP.",
  },
  {
    id: "claude",
    label: "Claude Code",
    command: "npx -y @agentclientprotocol/claude-agent-acp",
    detect: "claude",
    description: "Anthropic Claude Code over ACP.",
  },
  {
    id: "grok",
    label: "Grok Build",
    command: "npx -y @xai-official/grok agent stdio",
    detect: "grok",
    description: "xAI Grok Build over ACP.",
  },
  {
    id: "opencode",
    label: "OpenCode",
    command: "opencode acp",
    detect: "opencode",
    description: "OpenCode agent over ACP.",
  },
  {
    id: "copilot",
    label: "GitHub Copilot",
    command: "npx -y @github/copilot --acp",
    detect: "copilot",
    description: "GitHub Copilot over ACP.",
  },
  {
    id: "antigravity",
    label: "Antigravity",
    command: "agy acp",
    detect: "agy",
    description: "Google Antigravity over ACP.",
  },
  {
    id: "pi",
    label: "Pi",
    command: "npx -y pi-acp",
    detect: "pi",
    description: "Pi coding agent over ACP.",
  },
  {
    id: "omp",
    label: "Oh My Pi",
    command: "omp acp",
    detect: "omp",
    description: "Oh My Pi coding agent over ACP.",
  },
  {
    id: "deepseek",
    label: "DeepSeek Harness",
    command: "dsh --profile acp",
    detect: "dsh",
    description: "DeepSeek coding agent over ACP.",
  },
  {
    id: "cursor",
    label: "Cursor",
    command: "cursor-agent acp",
    detect: "cursor-agent",
    description: "Cursor agent over ACP.",
  },
  {
    id: "qwen",
    label: "Qwen Code",
    command: "npx -y @qwen-code/qwen-code --acp --experimental-skills",
    detect: "qwen",
    description: "Qwen Code over ACP.",
  },
  {
    id: "cline",
    label: "Cline",
    command: "npx -y cline --acp",
    detect: "cline",
    description: "Cline coding agent over ACP.",
  },
  {
    id: "amp",
    label: "Amp",
    command: "amp-acp",
    detect: "amp",
    description: "Amp coding agent over ACP.",
  },
  {
    id: "kimi",
    label: "Kimi Code",
    command: "npx -y @moonshot-ai/kimi-code acp",
    detect: "kimi",
    description: "Kimi Code over ACP.",
  },
  {
    id: "minimax",
    label: "MiniMax Code",
    command: "npx -y @minimax-ai/code-acp acp",
    detect: "minimax",
    description: "MiniMax Code over ACP.",
  },
  {
    id: "mistral",
    label: "Mistral Vibe",
    command: "vibe-acp",
    detect: "vibe-acp",
    description: "Mistral Vibe over ACP.",
  },
  {
    id: "custom",
    label: "Custom ACP",
    command: "",
    detect: "",
    description: "Run any local ACP-compatible command.",
  },
] as const

/** Built-in agents shown first in the provider picker. */
export const BUILTIN_AGENT_IDS = [
  "codex",
  "claude",
  "grok",
  "opencode",
  "copilot",
  "antigravity",
  "pi",
] as const

/** Agents the user switched on. The saved list is the only source. */
export function visibleAgents(
  enabled?: string[]
): readonly (typeof ACP_AGENTS)[number][] {
  return ACP_AGENTS.filter((agent) => enabled?.includes(agent.id))
}

/** Brand mark kind for an API provider entry. */
export function providerMarkKind(
  entry: CustomProvider
):
  | "openai"
  | "anthropic"
  | "gemini"
  | "ollama"
  | "lmStudio"
  | "chatgpt"
  | "custom" {
  switch (entry.name.trim().toLowerCase()) {
    case "openai":
      return "openai"
    case "anthropic":
      return "anthropic"
    case "gemini":
      return "gemini"
    case "ollama":
      return "ollama"
    case "lm studio":
      return "lmStudio"
    case "chatgpt":
      return "chatgpt"
    default:
      return "custom"
  }
}

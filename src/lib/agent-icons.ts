/**
 * Official agent marks from the ACP registry (cdn.agentclientprotocol.com) and
 * the Oh My Pi repository. Vite emits each SVG and gives us its URL; the mark
 * is drawn as a CSS mask so it keeps the theme's foreground color.
 */
import amp from "@/assets/agents/amp.svg?url"
import antigravity from "@/assets/agents/antigravity.svg?url"
import claude from "@/assets/agents/claude.svg?url"
import cline from "@/assets/agents/cline.svg?url"
import codex from "@/assets/agents/codex.svg?url"
import copilot from "@/assets/agents/copilot.svg?url"
import cursor from "@/assets/agents/cursor.svg?url"
import deepseek from "@/assets/agents/deepseek.svg?url"
import grok from "@/assets/agents/grok.svg?url"
import junie from "@/assets/agents/junie.svg?url"
import kimi from "@/assets/agents/kimi.svg?url"
import minimax from "@/assets/agents/minimax.svg?url"
import mistral from "@/assets/agents/mistral.svg?url"
import omp from "@/assets/agents/omp.svg?url"
import opencode from "@/assets/agents/opencode.svg?url"
import pi from "@/assets/agents/pi.svg?url"
import qwen from "@/assets/agents/qwen.svg?url"
import zai from "@/assets/agents/zai.svg?url"

export const AGENT_ICON_URLS: Record<string, string> = {
  amp,
  antigravity,
  claude,
  cline,
  codex,
  copilot,
  cursor,
  deepseek,
  grok,
  junie,
  kimi,
  minimax,
  mistral,
  omp,
  opencode,
  pi,
  qwen,
  zai,
}

/** Brand URL for model vendors that simple-icons does not carry. */
export const BRAND_ICON_URLS = {
  openai: codex,
  zai,
} as const

/** Command hints for custom agents the preset list does not know. */
const COMMAND_HINTS: [RegExp, string][] = [
  [/oh-my-pi|\bomp\b/, "omp"],
  [/opencode/, "opencode"],
  [/claude/, "claude"],
  [/codex/, "codex"],
  [/\bagy\b|antigravity/, "antigravity"],
  [/copilot/, "copilot"],
  [/cursor/, "cursor"],
  [/qwen/, "qwen"],
  [/\bcline\b/, "cline"],
  [/\bamp-acp\b/, "amp"],
  [/kimi|moonshot/, "kimi"],
  [/minimax/, "minimax"],
  [/vibe-acp|mistral/, "mistral"],
  [/grok|xai/, "grok"],
  [/junie/, "junie"],
  [/pi-acp/, "pi"],
]

export function agentIconUrl(
  agent?: string | null,
  command?: string | null
): string | null {
  if (agent && AGENT_ICON_URLS[agent]) {
    return AGENT_ICON_URLS[agent]
  }
  if (!command) {
    return null
  }
  const match = COMMAND_HINTS.find(([hint]) => hint.test(command))
  return match ? AGENT_ICON_URLS[match[1]] : null
}

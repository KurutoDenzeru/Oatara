package app

import "strings"

// Keep these commands in sync with ACP_AGENTS in frontend/src/lib/ai.ts.
var acpAgentCommands = map[string]string{
	"pi":          "npx -y pi-acp",
	"codex":       "npx -y @agentclientprotocol/codex-acp",
	"claude":      "npx -y @agentclientprotocol/claude-agent-acp",
	"omp":         "omp acp",
	"deepseek":    "dsh --profile acp",
	"opencode":    "opencode acp",
	"antigravity": "agy acp",
	"copilot":     "npx -y @github/copilot --acp",
	"cursor":      "cursor-agent acp",
	"qwen":        "npx -y @qwen-code/qwen-code --acp --experimental-skills",
	"cline":       "npx -y cline --acp",
	"amp":         "amp-acp",
	"kimi":        "npx -y @moonshot-ai/kimi-code acp",
	"minimax":     "npx -y @minimax-ai/code-acp acp",
	"mistral":     "vibe-acp",
	"grok":        "npx -y @xai-official/grok agent stdio",
}

func acpAgentCommand(id string) string {
	return acpAgentCommands[strings.TrimSpace(id)]
}

func acpAgentIDForCommand(command string) string {
	command = strings.TrimSpace(command)
	if command == "" {
		return ""
	}
	for id, candidate := range acpAgentCommands {
		if candidate == command {
			return id
		}
	}
	return ""
}

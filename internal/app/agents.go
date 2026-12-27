package app

import (
	"path/filepath"
	"strings"
)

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

// acpAgentCommandLine returns the command for one agent, applying the saved
// executable override and literal launch arguments.
func (s Settings) acpAgentCommandLine(id string) string {
	id = strings.TrimSpace(id)
	cfg := s.AcpAgents[id]
	command := strings.TrimSpace(cfg.Command)
	if command == "" {
		command = acpAgentCommand(id)
	}
	if command == "" {
		return ""
	}
	base, err := splitCommandLine(command)
	if err != nil || len(base) == 0 {
		return command
	}
	args := append([]string{}, base[1:]...)
	for _, arg := range cfg.Args {
		if arg != "" {
			args = append(args, arg)
		}
	}
	if len(args) == 0 {
		return command
	}
	return joinCommandLine(base[0], args)
}

// acpAgentEnv returns the saved environment variables for one agent.
func (s Settings) acpAgentEnv(id string) []string {
	cfg := s.AcpAgents[strings.TrimSpace(id)]
	env := make([]string, 0, len(cfg.Env))
	for _, pair := range cfg.Env {
		key := strings.TrimSpace(pair.Key)
		if key == "" || strings.ContainsAny(key, "=\x00") {
			continue
		}
		env = append(env, key+"="+pair.Value)
	}
	return env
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
	parts, err := splitCommandLine(command)
	if err != nil || len(parts) == 0 {
		return ""
	}
	switch filepath.Base(parts[0]) {
	case "pi":
		return "pi"
	case "codex":
		return "codex"
	case "claude":
		return "claude"
	case "omp":
		return "omp"
	case "dsh":
		return "deepseek"
	case "opencode":
		return "opencode"
	case "agy":
		return "antigravity"
	case "copilot":
		return "copilot"
	case "cursor-agent":
		return "cursor"
	case "qwen":
		return "qwen"
	case "cline":
		return "cline"
	case "amp-acp":
		return "amp"
	case "kimi":
		return "kimi"
	case "minimax":
		return "minimax"
	case "vibe-acp":
		return "mistral"
	case "grok":
		return "grok"
	}
	return ""
}

package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func mustJSON(value any) []byte {
	data, err := json.Marshal(value)
	if err != nil {
		panic(err)
	}
	return data
}

const fakeAgentScript = `
import json, os, sys

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")

    sys.stdout.flush()

def notify(update):
    send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "s1", "update": update}})

options = [
    {"id": "model", "name": "Model", "category": "model", "type": "select",
     "currentValue": "m1",
     "options": [{"value": "m1", "name": "Model One"}, {"value": "m2", "name": "Model Two"}]},
    {"id": "thought_level", "name": "Thinking", "category": "thought_level", "type": "select",
     "currentValue": "max",
     "options": [{"value": "low", "name": "low"}, {"value": "high", "name": "high"}, {"value": "max", "name": "max"}]},
]

count_path = os.environ.get("FAKE_AGENT_COUNT", "")
run_number = 1
if count_path:
    try:
        with open(count_path) as fh:
            run_number = int(fh.read().strip() or "0") + 1
    except Exception:
        run_number = 1
    with open(count_path, "w") as fh:
        fh.write(str(run_number))

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    method = msg.get("method", "")
    mid = msg.get("id")
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": 1}})
    elif method == "session/new":
        send({"jsonrpc": "2.0", "id": mid, "result": {
            "sessionId": "s1", "configOptions": options,
            "_meta": {"piAcp": {"startupInfo": "BANNER v1"}}}})
        notify({"sessionUpdate": "agent_message_chunk",
                "content": {"type": "text", "text": "BANNER v1\n"}})
    elif method == "session/set_config_option":
        send({"jsonrpc": "2.0", "id": mid, "result": {"configOptions": options}})
    elif method == "session/prompt":
        empty_first = os.environ.get("FAKE_AGENT_EMPTY_FIRST") == "1"
        if empty_first and run_number == 1:
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
            continue
        send({"jsonrpc": "2.0", "id": 99, "method": "session/request_permission",
              "params": {"sessionId": "s1", "toolCall": {"toolCallId": "t1", "title": "edit"}}})
        # Peer with the client's cancelled reply before continuing.
        for reply_line in sys.stdin:
            reply = json.loads(reply_line)
            outcome = reply.get("result", {}).get("outcome", {}).get("outcome")
            if outcome == "cancelled":
                break
        notify({"sessionUpdate": "tool_call", "toolCallId": "t1", "title": "edit"})
        notify({"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Hel"}})
        notify({"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "lo"}})
        send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
`

func writeFakeAgent(t *testing.T) string {
	t.Helper()
	script := filepath.Join(t.TempDir(), "fake_agent.py")
	if err := os.WriteFile(script, []byte(fakeAgentScript), 0o644); err != nil {
		t.Fatal(err)
	}
	return "python3 " + script
}

func TestAcpEphemeralLaunchProfiles(t *testing.T) {
	command, env, err := acpLaunch("omp acp", nil)
	if err != nil || command != "omp --no-session acp" || len(env) != 0 {
		t.Fatalf("omp launch = %q, %q, %v", command, env, err)
	}
	t.Setenv("OATARA_DATA_DIR", t.TempDir())
	command, env, err = acpLaunch("npx -y pi-acp", nil)
	if err != nil || command != "npx -y pi-acp" {
		t.Fatalf("pi launch = %q, %v", command, err)
	}
	wrapper := ""
	for _, entry := range env {
		if strings.HasPrefix(entry, "PI_ACP_PI_COMMAND=") {
			wrapper = strings.TrimPrefix(entry, "PI_ACP_PI_COMMAND=")
		}
	}
	if wrapper == "" {
		t.Fatalf("pi wrapper env missing: %q", env)
	}
	script, err := os.ReadFile(wrapper)
	if err != nil || !strings.Contains(string(script), "--no-session") {
		t.Fatalf("pi wrapper = %q, err = %v", script, err)
	}
	if AcpSupportsEphemeral("npx -y @agentclientprotocol/codex-acp") {
		t.Fatal("unknown agent reported ephemeral")
	}
	if !AcpSupportsEphemeral("custom-agent --no-session") {
		t.Fatal("explicit no-session command rejected")
	}
}

func TestAcpWorkdirUsesAppData(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("OATARA_DATA_DIR", dir)
	got := AcpWorkdir()
	if !strings.HasPrefix(got, dir) {
		t.Fatalf("AcpWorkdir = %q, want under %q", got, dir)
	}
}

func TestAcpModelsAndCatalog(t *testing.T) {
	command := writeFakeAgent(t)
	models, err := AcpModels(command, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 2 || models[0].ID != "m1" || models[1].Name != "Model Two" {
		t.Fatalf("models = %+v", models)
	}
	catalog, err := AcpCatalogFull(command, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Models) != 2 {
		t.Fatalf("catalog models = %+v", catalog.Models)
	}
	if strings.Join(catalog.Efforts, ",") != "low,high,max" || catalog.CurrentEffort != "max" {
		t.Fatalf("catalog efforts = %+v", catalog)
	}
}

func TestAcpPromptStreamsAndStripsBanner(t *testing.T) {
	command := writeFakeAgent(t)
	var fragments []string
	var traces int
	model := "m2"
	effort := "high"
	answer, err := AcpPromptStream(command, t.TempDir(), "sys", "body", &model, &effort,
		func(text string) { fragments = append(fragments, text) },
		func(event json.RawMessage) { traces++ })
	_ = traces
	if err != nil {
		t.Fatal(err)
	}
	if answer != "Hello" {
		t.Fatalf("answer = %q, want Hello (banner stripped)", answer)
	}
	if strings.Join(fragments, "") != "Hello" {
		t.Fatalf("fragments = %v", fragments)
	}
	if len(fragments) != 2 {
		t.Fatalf("fragment count = %d, want 2 streamed pieces", len(fragments))
	}
}

func TestAcpPromptTraceSink(t *testing.T) {
	command := writeFakeAgent(t)
	var traces []string
	_, err := AcpPromptStream(command, t.TempDir(), "sys", "body", nil, nil, nil,
		func(event json.RawMessage) { traces = append(traces, string(event)) })
	if err != nil {
		t.Fatal(err)
	}
	if len(traces) != 1 || !strings.Contains(traces[0], "tool_call") {
		t.Fatalf("traces = %v", traces)
	}
}

func TestAcpEmptyAnswerRetriesWithDefaultModel(t *testing.T) {
	command := writeFakeAgent(t)
	counter := filepath.Join(t.TempDir(), "count.txt")
	t.Setenv("FAKE_AGENT_EMPTY_FIRST", "1")
	t.Setenv("FAKE_AGENT_COUNT", counter)
	model := "m2"
	answer, err := AcpPrompt(command, t.TempDir(), "sys", "body", &model, nil)
	if err != nil {
		t.Fatal(err)
	}
	if answer != "Hello" {
		t.Fatalf("answer = %q", answer)
	}
	data, err := os.ReadFile(counter)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(data)) != "2" {
		t.Fatalf("agent runs = %q, want 2 (initial plus retry)", data)
	}
}

func TestAcpAgentConfigOverrides(t *testing.T) {
	s := Settings{
		ActiveAgentID: "codex",
		EnabledAgents: []string{"codex"},
		AcpAgents: map[string]AcpAgentConfig{
			"codex": {
				Command: "my-codex",
				Args:    []string{"app-server", "two words"},
				Env: []AcpEnvVar{
					{Key: "CODEX_HOME", Value: "/tmp/codex"},
					{Key: "", Value: "skip"},
				},
			},
		},
	}
	if got := s.acpAgentCommandLine("codex"); got != `my-codex app-server "two words"` {
		t.Fatalf("command = %q", got)
	}
	route := s.aiRoute()
	if route.shape != "acp" || route.agentCommand != `my-codex app-server "two words"` {
		t.Fatalf("route = %+v", route)
	}
	if len(route.agentEnv) != 1 || route.agentEnv[0] != "CODEX_HOME=/tmp/codex" {
		t.Fatalf("env = %v", route.agentEnv)
	}

	custom := Settings{
		ActiveAgentID: "custom",
		EnabledAgents: []string{"custom"},
		AcpAgents: map[string]AcpAgentConfig{
			"custom": {Command: "npx -y custom-acp"},
		},
	}
	if got := custom.aiRoute().agentCommand; got != "npx -y custom-acp" {
		t.Fatalf("custom command = %q", got)
	}
}

func TestAcpPromptReceivesConfigEnv(t *testing.T) {
	command := writeFakeAgent(t)
	counter := filepath.Join(t.TempDir(), "count.txt")
	if _, err := AcpPrompt(command, t.TempDir(), "sys", "body", nil, nil, "FAKE_AGENT_COUNT="+counter); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(counter)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(data)) != "1" {
		t.Fatalf("agent runs = %q, want 1", data)
	}
}

func TestResolveAcpCommand(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "fakeagent")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	got := resolveAcpWith("fakeagent acp", []string{dir})
	if got != bin+" acp" {
		t.Fatalf("resolved = %q, want %q", got, bin+" acp")
	}
	// No match keeps the original command.
	if got := resolveAcpWith("missing acp", []string{dir}); got != "missing acp" {
		t.Fatalf("resolved = %q", got)
	}
	// Paths with slashes pass through unchanged.
	if got := resolveAcpWith("/opt/bin/agent run", []string{dir}); got != "/opt/bin/agent run" {
		t.Fatalf("resolved = %q", got)
	}
	if !AcpCommandInstalled(bin + " acp") {
		t.Fatal("installed check failed for real file")
	}
	if AcpCommandInstalled("definitely-not-an-agent-xyz acp") {
		t.Fatal("installed check passed for missing binary")
	}
}

func TestGroupedConfigOptionsParse(t *testing.T) {
	options := []acpConfigOption{{
		ID: "model", Category: "model", Type: "select", CurrentValue: "a",
		Options: mustJSON([]any{
			map[string]any{"name": "Group A", "options": []map[string]any{{"value": "a", "name": "A"}, {"value": "b", "name": "B"}}},
		}),
	}}
	_, models, ok := modelOption(options)
	if !ok || len(models) != 2 || models[1].ID != "b" {
		t.Fatalf("models = %+v ok=%v", models, ok)
	}
}

func TestWithoutStartupCases(t *testing.T) {
	startup := "pi v1.8.0\n---\n## Skills\n- /tmp/SKILL.md"
	if got := withoutStartup(startup+"\nOK", startup); got != "OK" {
		t.Fatalf("got %q", got)
	}
	if got := withoutStartup("OK", ""); got != "OK" {
		t.Fatalf("got %q", got)
	}
	if got := withoutStartup("OK", startup); got != "OK" {
		t.Fatalf("got %q", got)
	}
}

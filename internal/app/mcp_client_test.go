package app

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// TestMCPHelperProcess is a tiny stdio MCP server used by the client tests.
func TestMCPHelperProcess(t *testing.T) {
	if os.Getenv("GO_WANT_MCP_HELPER") != "1" {
		return
	}
	scanner := bufio.NewScanner(os.Stdin)
	encoder := json.NewEncoder(os.Stdout)
	write := func(id json.RawMessage, result any) {
		_ = encoder.Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      json.RawMessage(id),
			"result":  result,
		})
	}
	for scanner.Scan() {
		var req struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
			Params map[string]any  `json:"params"`
		}
		if json.Unmarshal(scanner.Bytes(), &req) != nil || len(req.ID) == 0 {
			continue
		}
		switch req.Method {
		case "initialize":
			write(req.ID, map[string]any{
				"protocolVersion": "2025-06-18",
				"capabilities":    map[string]any{"tools": map[string]any{}},
				"serverInfo":      map[string]any{"name": "echo", "version": "1"},
			})
		case "tools/list":
			write(req.ID, map[string]any{
				"tools": []map[string]any{{
					"name":        "echo",
					"description": "Echo text",
					"inputSchema": map[string]any{
						"type":       "object",
						"properties": map[string]any{"text": map[string]any{"type": "string"}},
						"required":   []string{"text"},
					},
				}},
			})
		case "tools/call":
			name, _ := req.Params["name"].(string)
			args, _ := req.Params["arguments"].(map[string]any)
			text, _ := args["text"].(string)
			if name != "echo" {
				write(req.ID, map[string]any{
					"content": []map[string]any{{"type": "text", "text": "unknown tool"}},
					"isError": true,
				})
				continue
			}
			write(req.ID, map[string]any{
				"content": []map[string]any{{"type": "text", "text": "echo:" + text}},
			})
		default:
			write(req.ID, map[string]any{})
		}
	}
	os.Exit(0)
}

func helperMCPConnection(name string) MCPConnection {
	return MCPConnection{
		Name:    name,
		Command: joinCommandLine(os.Args[0], []string{"-test.run=^TestMCPHelperProcess$"}),
		Env:     map[string]string{"GO_WANT_MCP_HELPER": "1"},
	}
}

func TestMCPCommandLineRoundTrip(t *testing.T) {
	parts, err := splitCommandLine(`npx -y "server with space" 'one two'`)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"npx", "-y", "server with space", "one two"}
	if !reflect.DeepEqual(parts, want) {
		t.Fatalf("split = %#v, want %#v", parts, want)
	}
	joined := joinCommandLine(parts[0], parts[1:])
	again, err := splitCommandLine(joined)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(again, parts) {
		t.Fatalf("round trip = %#v, want %#v", again, parts)
	}
	if _, err := splitCommandLine(`npx "unterminated`); err == nil {
		t.Fatal("unclosed quote should fail")
	}
}

func TestMCPSelectionAndPayload(t *testing.T) {
	connections := []MCPConnection{
		{Name: "github", Command: "gh-mcp --stdio", DisabledTools: []string{"delete_repo"}},
		{Name: "docs", Command: "docs-mcp", EnabledTools: []string{"search"}},
	}
	if !connections[0].permits("list_issues") || connections[0].permits("delete_repo") {
		t.Fatal("disabled tool should be filtered")
	}
	if !connections[1].permits("search") || connections[1].permits("write") {
		t.Fatal("enabled tool list should be filtered")
	}
	selected := mcpSelectedConnections(connections, "check @GitHub then summarize")
	if len(selected) != 1 || selected[0].Name != "github" {
		t.Fatalf("selected = %#v", selected)
	}
	if all := mcpSelectedConnections(connections, "@all summarize"); len(all) != 2 {
		t.Fatalf("all selected = %d", len(all))
	}
	if none := mcpSelectedConnections(connections, "summarize"); len(none) != 0 {
		t.Fatalf("none selected = %#v", none)
	}
	payload := acpMCPPayload([]MCPConnection{
		{Name: "github", Command: `"/Applications/Test App" --stdio`, Env: map[string]string{"TOKEN": "x"}},
	})
	if len(payload) != 1 {
		t.Fatalf("payload = %#v", payload)
	}
	entry, _ := payload[0].(map[string]any)
	if entry["name"] != "github" || entry["command"] != "/Applications/Test App" {
		t.Fatalf("entry = %#v", entry)
	}
}

func TestCodexConnectionParse(t *testing.T) {
	fields := map[string]any{
		"name": "github",
		"transport": map[string]any{
			"type":    "stdio",
			"command": "npx",
			"args":    []any{"-y", "@modelcontextprotocol/server-github"},
			"env":     map[string]any{"GITHUB_TOKEN": "x"},
		},
		"enabled_tools":  []any{"search"},
		"disabled_tools": []any{"delete"},
	}
	conn, ok := codexConnection("github", fields)
	if !ok {
		t.Fatal("expected stdio connection")
	}
	if conn.Command != "npx -y @modelcontextprotocol/server-github" || conn.Env["GITHUB_TOKEN"] != "x" {
		t.Fatalf("conn = %#v", conn)
	}
	if !conn.permits("search") || conn.permits("delete") || conn.permits("other") {
		t.Fatal("tool permissions not preserved")
	}
	if _, ok := codexConnection("remote", map[string]any{
		"transport": map[string]any{"type": "streamable_http", "url": "https://example.com/mcp"},
	}); ok {
		t.Fatal("http transport should be skipped")
	}
}

func TestImportClaudeMCP(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", dir)
	config := `{"mcpServers":{
		"local":{"command":"npx","args":["-y","server"],"env":{"TOKEN":"abc"}},
		"remote":{"type":"http","url":"https://example.com/mcp"}
	}}`
	if err := os.WriteFile(filepath.Join(dir, ".claude.json"), []byte(config), 0o600); err != nil {
		t.Fatal(err)
	}
	connections, err := importClaudeMCP()
	if err != nil {
		t.Fatal(err)
	}
	if len(connections) != 1 || connections[0].Name != "local" || connections[0].Env["TOKEN"] != "abc" {
		t.Fatalf("connections = %#v", connections)
	}
}

func TestAskWithMCPToolLoop(t *testing.T) {
	conn := helperMCPConnection("echo")
	var sawTools bool
	requests := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("decode request: %v", err)
			return
		}
		requests++
		tools, _ := body["tools"].([]any)
		if len(tools) > 0 {
			sawTools = true
			tool, _ := tools[0].(map[string]any)
			fn, _ := tool["function"].(map[string]any)
			if fn["name"] != "echo__echo" {
				t.Errorf("tool name = %v", fn["name"])
			}
		}
		messages, _ := body["messages"].([]any)
		last, _ := messages[len(messages)-1].(map[string]any)
		w.Header().Set("Content-Type", "application/json")
		if last["role"] == "tool" {
			if last["content"] != "echo:hello" {
				t.Errorf("tool result = %v", last["content"])
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []map[string]any{{
					"message": map[string]any{"role": "assistant", "content": "final: echo:hello"},
				}},
			})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{
				"message": map[string]any{
					"role":    "assistant",
					"content": "",
					"tool_calls": []map[string]any{{
						"id":   "call_1",
						"type": "function",
						"function": map[string]any{
							"name":      "echo__echo",
							"arguments": `{"text":"hello"}`,
						},
					}},
				},
			}},
		})
	}))
	defer server.Close()
	var settings Settings
	useProvider(&settings, "openai", server.URL+"/v1", "key", "test-model")
	answer, err := AskWithMCP(settings, "system", nil, "use @echo", []MCPConnection{conn}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if answer != "final: echo:hello" {
		t.Fatalf("answer = %q", answer)
	}
	if !sawTools || requests != 2 {
		t.Fatalf("sawTools=%v requests=%d", sawTools, requests)
	}
}

func TestChatGPTAuthHelpers(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("OATARA_DATA_DIR", dir)
	payload := base64.RawURLEncoding.EncodeToString([]byte(`{"chatgpt_account_id":"acct_123"}`))
	if got := chatGPTAccountIDFromJWT("header." + payload + ".sig"); got != "acct_123" {
		t.Fatalf("account = %q", got)
	}
	if err := writeChatGPTTokens(chatGPTTokens{
		AccessToken:  "token",
		RefreshToken: "refresh",
		ExpiresAtMs:  time.Now().Add(time.Hour).UnixMilli(),
		AccountID:    "acct_123",
	}); err != nil {
		t.Fatal(err)
	}
	state := NewAppState(nil, defaultSettings(), filepath.Join(dir, "settings.json"), dir, dir, dir)
	status := state.ChatGPTStatusCmd()
	if !status.SignedIn || status.AccountID != "acct_123" {
		t.Fatalf("status = %#v", status)
	}
	if err := state.ChatGPTSignOutCmd(); err != nil {
		t.Fatal(err)
	}
	if state.ChatGPTStatusCmd().SignedIn {
		t.Fatal("expected signed out")
	}
}

func TestChatGPTResponsesChat(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("OATARA_DATA_DIR", dir)
	if err := writeChatGPTTokens(chatGPTTokens{
		AccessToken: "access",
		ExpiresAtMs: time.Now().Add(time.Hour).UnixMilli(),
		AccountID:   "acct_1",
	}); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer access" {
			t.Errorf("auth = %q", r.Header.Get("Authorization"))
		}
		if r.Header.Get("ChatGPT-Account-Id") != "acct_1" {
			t.Errorf("account header = %q", r.Header.Get("ChatGPT-Account-Id"))
		}
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["model"] != "gpt-6-luna" || body["instructions"] != "rules" {
			t.Errorf("body = %#v", body)
		}
		input, _ := body["input"].([]any)
		if len(input) != 1 {
			t.Errorf("input = %#v", input)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: {\"type\":\"response.output_text.delta\",\"delta\":\"Hel\"}\n\n"))
		_, _ = w.Write([]byte("data: {\"type\":\"response.output_text.delta\",\"delta\":\"lo\"}\n\n"))
		_, _ = w.Write([]byte("data: [DONE]\n\n"))
	}))
	defer server.Close()
	var settings Settings
	useProvider(&settings, "chatgpt", server.URL, "", "gpt-6-luna")
	var deltas []string
	answer, err := ChatGPTResponsesChat(settings, []chatMessage{
		{"system", "rules"},
		{"user", "hello"},
	}, func(text string) { deltas = append(deltas, text) })
	if err != nil {
		t.Fatal(err)
	}
	if answer != "Hello" || strings.Join(deltas, "") != "Hello" {
		t.Fatalf("answer=%q deltas=%v", answer, deltas)
	}
}

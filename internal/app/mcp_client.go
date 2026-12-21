package app

// MCP client over stdio. Connections are saved in Settings, imported from
// Codex or Claude Code, and exposed to chat through @server mentions.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	mcpInitializeTimeout = 25 * time.Second
	mcpRequestTimeout    = 60 * time.Second
	mcpMaxToolResult     = 12000
)

// MCPConnection is one saved external MCP server.
type MCPConnection struct {
	Name          string            `json:"name"`
	Command       string            `json:"command"`
	Env           map[string]string `json:"env,omitempty"`
	EnabledTools  []string          `json:"enabledTools,omitempty"`
	DisabledTools []string          `json:"disabledTools,omitempty"`
}

// MCPToolInfo is one tool advertised by an MCP server.
type MCPToolInfo struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	InputSchema string `json:"inputSchema"`
}

func (c MCPConnection) permits(tool string) bool {
	if len(c.EnabledTools) > 0 {
		found := false
		for _, name := range c.EnabledTools {
			if name == tool {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	for _, name := range c.DisabledTools {
		if name == tool {
			return false
		}
	}
	return true
}

// splitCommandLine splits a command line into an executable and arguments.
func splitCommandLine(line string) ([]string, error) {
	var parts []string
	var current strings.Builder
	var quote rune
	escaped := false
	started := false
	flush := func() {
		if started {
			parts = append(parts, current.String())
			current.Reset()
			started = false
		}
	}
	for _, r := range line {
		if escaped {
			current.WriteRune(r)
			started = true
			escaped = false
			continue
		}
		if r == '\\' && quote != '\'' {
			escaped = true
			started = true
			continue
		}
		if quote != 0 {
			if r == quote {
				quote = 0
			} else {
				current.WriteRune(r)
			}
			started = true
			continue
		}
		switch r {
		case '\'', '"':
			quote = r
			started = true
		case ' ', '\t', '\n', '\r':
			flush()
		default:
			current.WriteRune(r)
			started = true
		}
	}
	if quote != 0 {
		return nil, fmt.Errorf("The command has an unclosed quote")
	}
	if escaped {
		current.WriteRune('\\')
		started = true
	}
	flush()
	return parts, nil
}

// joinCommandLine quotes arguments for storage in Settings.
func joinCommandLine(command string, args []string) string {
	parts := append([]string{command}, args...)
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if part == "" || strings.ContainsAny(part, " \t\n'\"\\") {
			out = append(out, `"`+strings.ReplaceAll(strings.ReplaceAll(part, `\`, `\\`), `"`, `\"`)+`"`)
		} else {
			out = append(out, part)
		}
	}
	return strings.Join(out, " ")
}

func resolveMCPBinary(binary string) string {
	binary = strings.TrimSpace(binary)
	if binary == "" || strings.Contains(binary, string(os.PathSeparator)) || strings.Contains(binary, "/") {
		return binary
	}
	for _, dir := range acpSearchDirs() {
		candidate := filepath.Join(dir, binary)
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	return binary
}

func mcpProcessEnv(extra map[string]string) []string {
	values := map[string]string{}
	for _, entry := range os.Environ() {
		key, value, ok := strings.Cut(entry, "=")
		if ok {
			values[key] = value
		}
	}
	for key, value := range extra {
		if strings.TrimSpace(key) != "" {
			values[key] = value
		}
	}
	if strings.TrimSpace(values["PATH"]) == "" {
		values["PATH"] = augmentedAcpPath()
	}
	out := make([]string, 0, len(values))
	for key, value := range values {
		out = append(out, key+"="+value)
	}
	sort.Strings(out)
	return out
}

type mcpClient struct {
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	stdout  io.ReadCloser
	stderr  bytes.Buffer
	scanner *bufio.Scanner
	mu      sync.Mutex
	next    int64
	closed  bool
}

func startMCPClient(ctx context.Context, conn MCPConnection) (*mcpClient, error) {
	fields, err := splitCommandLine(strings.TrimSpace(conn.Command))
	if err != nil {
		return nil, err
	}
	if len(fields) == 0 {
		return nil, fmt.Errorf("Enter a command for MCP server %s.", conn.Name)
	}
	binary := resolveMCPBinary(fields[0])
	cmd := exec.CommandContext(ctx, binary, fields[1:]...)
	cmd.Env = mcpProcessEnv(conn.Env)
	cmd.WaitDelay = 2 * time.Second
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	client := &mcpClient{cmd: cmd, stdin: stdin, stdout: stdout}
	cmd.Stderr = &client.stderr
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("Could not start MCP server %s: %w", conn.Name, err)
	}
	client.scanner = bufio.NewScanner(stdout)
	client.scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	initialized := make(chan error, 1)
	go func() {
		_, reqErr := client.request("initialize", map[string]any{
			"protocolVersion": "2025-06-18",
			"capabilities":    map[string]any{},
			"clientInfo":      map[string]any{"name": "oatara", "version": appVersion},
		})
		if reqErr == nil {
			reqErr = client.notify("notifications/initialized", map[string]any{})
		}
		initialized <- reqErr
	}()
	select {
	case reqErr := <-initialized:
		if reqErr != nil {
			client.close()
			return nil, fmt.Errorf("MCP server %s failed to initialize: %w", conn.Name, reqErr)
		}
		return client, nil
	case <-ctx.Done():
		client.close()
		return nil, fmt.Errorf("MCP server %s timed out during initialize", conn.Name)
	}
}

func (c *mcpClient) writeJSON(value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	_, err = c.stdin.Write(data)
	return err
}

func (c *mcpClient) notify(method string, params any) error {
	return c.writeJSON(map[string]any{
		"jsonrpc": "2.0",
		"method":  method,
		"params":  params,
	})
}

func (c *mcpClient) request(method string, params any) (json.RawMessage, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.next++
	id := c.next
	timer := time.AfterFunc(mcpRequestTimeout, func() {
		if c.cmd.Process != nil {
			_ = c.cmd.Process.Kill()
		}
	})
	defer timer.Stop()
	if err := c.writeJSON(map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"method":  method,
		"params":  params,
	}); err != nil {
		return nil, err
	}
	for c.scanner.Scan() {
		line := strings.TrimSpace(c.scanner.Text())
		if line == "" {
			continue
		}
		var msg struct {
			JSONRPC string          `json:"jsonrpc"`
			ID      json.RawMessage `json:"id"`
			Method  string          `json:"method"`
			Result  json.RawMessage `json:"result"`
			Error   json.RawMessage `json:"error"`
		}
		if err := json.Unmarshal([]byte(line), &msg); err != nil {
			continue
		}
		if msg.Method != "" && len(msg.ID) > 0 {
			// Answer server requests so initialize and tool calls do not wait.
			_ = c.writeJSON(map[string]any{
				"jsonrpc": "2.0",
				"id":      msg.ID,
				"error":   map[string]any{"code": -32601, "message": "Method not supported"},
			})
			continue
		}
		if len(msg.ID) == 0 || strings.TrimSpace(string(msg.ID)) != fmt.Sprintf("%d", id) {
			continue
		}
		if len(msg.Error) > 0 && string(msg.Error) != "null" {
			var rpcErr struct {
				Message string `json:"message"`
				Code    int    `json:"code"`
			}
			if json.Unmarshal(msg.Error, &rpcErr) == nil && rpcErr.Message != "" {
				return nil, fmt.Errorf("%s", rpcErr.Message)
			}
			return nil, fmt.Errorf("MCP error: %s", strings.TrimSpace(string(msg.Error)))
		}
		return msg.Result, nil
	}
	if err := c.scanner.Err(); err != nil {
		return nil, err
	}
	detail := strings.TrimSpace(c.stderr.String())
	if detail != "" {
		return nil, fmt.Errorf("MCP server exited: %s", takeRunes(detail, 300))
	}
	return nil, fmt.Errorf("MCP server closed its output")
}

func (c *mcpClient) listTools() ([]MCPToolInfo, error) {
	raw, err := c.request("tools/list", map[string]any{})
	if err != nil {
		return nil, err
	}
	var result struct {
		Tools []struct {
			Name        string          `json:"name"`
			Description string          `json:"description"`
			InputSchema json.RawMessage `json:"inputSchema"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("Could not read MCP tool list: %w", err)
	}
	out := make([]MCPToolInfo, 0, len(result.Tools))
	for _, tool := range result.Tools {
		schema := strings.TrimSpace(string(tool.InputSchema))
		if schema == "" || schema == "null" {
			schema = `{"type":"object","properties":{}}`
		}
		out = append(out, MCPToolInfo{
			Name:        tool.Name,
			Description: tool.Description,
			InputSchema: schema,
		})
	}
	return out, nil
}

func (c *mcpClient) callTool(name string, args map[string]any) (string, error) {
	raw, err := c.request("tools/call", map[string]any{
		"name":      name,
		"arguments": args,
	})
	if err != nil {
		return "", err
	}
	var result struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		StructuredContent any  `json:"structuredContent"`
		IsError           bool `json:"isError"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return "", fmt.Errorf("Could not read MCP tool result: %w", err)
	}
	parts := []string{}
	for _, item := range result.Content {
		if item.Text != "" {
			parts = append(parts, item.Text)
		}
	}
	text := strings.Join(parts, "\n")
	if text == "" && result.StructuredContent != nil {
		if encoded, err := json.Marshal(result.StructuredContent); err == nil {
			text = string(encoded)
		}
	}
	if result.IsError {
		if text == "" {
			text = "Tool returned an error"
		}
		return "", fmt.Errorf("%s", text)
	}
	return text, nil
}

func (c *mcpClient) close() {
	if c == nil || c.closed {
		return
	}
	c.closed = true
	_ = c.stdin.Close()
	if c.cmd.Process != nil {
		_ = c.cmd.Process.Kill()
	}
	_ = c.stdout.Close()
	_ = c.cmd.Wait()
}

// MCPListToolsCmd starts one saved command and returns its tool list.
func (s *AppState) MCPListToolsCmd(command string) ([]MCPToolInfo, error) {
	if strings.TrimSpace(command) == "" {
		return nil, fmt.Errorf("Enter the MCP server command first.")
	}
	ctx, cancel := context.WithTimeout(context.Background(), mcpInitializeTimeout+10*time.Second)
	defer cancel()
	client, err := startMCPClient(ctx, MCPConnection{Name: "preview", Command: command})
	if err != nil {
		return nil, err
	}
	defer client.close()
	tools, err := client.listTools()
	if err != nil {
		return nil, err
	}
	if tools == nil {
		tools = []MCPToolInfo{}
	}
	return tools, nil
}

// MCPImportCmd reads Codex or Claude Code MCP server settings.
func (s *AppState) MCPImportCmd(source string) ([]MCPConnection, error) {
	switch strings.ToLower(strings.TrimSpace(source)) {
	case "codex":
		return importCodexMCP()
	case "claude":
		return importClaudeMCP()
	default:
		return nil, fmt.Errorf("Unknown MCP import source: %s", source)
	}
}

func runImportCommand(ctx context.Context, binary string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Env = mcpProcessEnv(nil)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(out.String())
		if detail != "" {
			return nil, fmt.Errorf("%s", takeRunes(detail, 300))
		}
		return nil, err
	}
	return out.Bytes(), nil
}

func importCodexMCP() ([]MCPConnection, error) {
	binary := resolveMCPBinary("codex")
	if binary == "" {
		return nil, fmt.Errorf("Could not find the Codex CLI.")
	}
	ctx, cancel := context.WithTimeout(context.Background(), mcpInitializeTimeout)
	defer cancel()
	data, err := runImportCommand(ctx, binary, "mcp", "list", "--json")
	if err != nil {
		return nil, fmt.Errorf("Codex MCP list failed: %w", err)
	}
	var rows []map[string]any
	if err := json.Unmarshal(data, &rows); err != nil {
		var wrapper map[string]any
		if wrappedErr := json.Unmarshal(data, &wrapper); wrappedErr != nil {
			return nil, fmt.Errorf("Codex returned an unreadable server list.")
		}
		for _, key := range []string{"servers", "mcp_servers", "data", "items"} {
			if list, ok := wrapper[key].([]any); ok {
				for _, item := range list {
					if row, ok := item.(map[string]any); ok {
						rows = append(rows, row)
					}
				}
				break
			}
		}
	}
	connections := []MCPConnection{}
	for _, row := range rows {
		name := stringField(row, "name")
		if name == "" {
			continue
		}
		if enabled, ok := row["enabled"].(bool); ok && !enabled {
			continue
		}
		fields := row
		raw, getErr := runImportCommand(ctx, binary, "mcp", "get", "--json", "--", name)
		if getErr == nil {
			var full map[string]any
			if json.Unmarshal(raw, &full) == nil {
				fields = full
			}
		}
		conn, ok := codexConnection(name, fields)
		if ok {
			connections = append(connections, conn)
		}
	}
	if len(connections) == 0 {
		return nil, fmt.Errorf("Codex has no importable stdio MCP servers.")
	}
	sort.Slice(connections, func(i, j int) bool { return connections[i].Name < connections[j].Name })
	return connections, nil
}

func stringField(row map[string]any, key string) string {
	value, _ := row[key].(string)
	return strings.TrimSpace(value)
}

func stringSliceField(row map[string]any, key string) []string {
	list, ok := row[key].([]any)
	if !ok {
		return nil
	}
	out := []string{}
	for _, item := range list {
		if text, ok := item.(string); ok && strings.TrimSpace(text) != "" {
			out = append(out, strings.TrimSpace(text))
		}
	}
	return out
}

func mapField(row map[string]any, key string) map[string]any {
	value, _ := row[key].(map[string]any)
	return value
}

func codexConnection(name string, fields map[string]any) (MCPConnection, bool) {
	if enabled, ok := fields["enabled"].(bool); ok && !enabled {
		return MCPConnection{}, false
	}
	transport := mapField(fields, "transport")
	if transport == nil {
		transport = fields
	}
	kind := strings.ToLower(stringField(transport, "type"))
	if kind != "" && kind != "stdio" {
		return MCPConnection{}, false
	}
	command := stringField(transport, "command")
	if command == "" {
		return MCPConnection{}, false
	}
	args := stringSliceField(transport, "args")
	env := map[string]string{}
	if values := mapField(transport, "env"); values != nil {
		for key, value := range values {
			if text, ok := value.(string); ok {
				env[key] = text
			}
		}
	}
	conn := MCPConnection{
		Name:          name,
		Command:       joinCommandLine(command, args),
		EnabledTools:  stringSliceField(fields, "enabled_tools"),
		DisabledTools: stringSliceField(fields, "disabled_tools"),
	}
	if len(env) > 0 {
		conn.Env = env
	}
	return conn, true
}

func importClaudeMCP() ([]MCPConnection, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, fmt.Errorf("Could not find the home folder.")
	}
	configDir := strings.TrimSpace(os.Getenv("CLAUDE_CONFIG_DIR"))
	if configDir == "" {
		configDir = home
	}
	servers := map[string]any{}
	readServers := func(path string) map[string]any {
		data, readErr := os.ReadFile(path)
		if readErr != nil {
			return nil
		}
		var root map[string]any
		if json.Unmarshal(data, &root) != nil {
			return nil
		}
		return mapField(root, "mcpServers")
	}
	for key, value := range readServers(filepath.Join(configDir, ".claude.json")) {
		servers[key] = value
	}
	cwd, _ := os.Getwd()
	for key, value := range readServers(filepath.Join(cwd, ".mcp.json")) {
		servers[key] = value
	}
	if len(servers) == 0 {
		return nil, fmt.Errorf("Claude Code has no importable MCP servers.")
	}
	names := make([]string, 0, len(servers))
	for name := range servers {
		names = append(names, name)
	}
	sort.Strings(names)
	connections := []MCPConnection{}
	for _, name := range names {
		fields, ok := servers[name].(map[string]any)
		if !ok {
			continue
		}
		if stringField(fields, "url") != "" || stringField(fields, "type") == "http" || stringField(fields, "type") == "streamable-http" {
			continue
		}
		command := stringField(fields, "command")
		if command == "" {
			continue
		}
		conn := MCPConnection{
			Name:    name,
			Command: joinCommandLine(command, stringSliceField(fields, "args")),
		}
		if envFields := mapField(fields, "env"); envFields != nil {
			env := map[string]string{}
			for key, value := range envFields {
				if text, ok := value.(string); ok {
					env[key] = text
				}
			}
			if len(env) > 0 {
				conn.Env = env
			}
		}
		connections = append(connections, conn)
	}
	if len(connections) == 0 {
		return nil, fmt.Errorf("Claude Code has no importable stdio MCP servers.")
	}
	return connections, nil
}

// mcpMentionPattern extracts @server tokens from a chat question.
func mcpSelectedConnections(connections []MCPConnection, question string) []MCPConnection {
	if len(connections) == 0 {
		return nil
	}
	mentioned := map[string]bool{}
	for _, field := range strings.Fields(question) {
		word := strings.Trim(field, ".,;:!?()[]{}<>\"'")
		if !strings.HasPrefix(word, "@") || len(word) < 2 {
			continue
		}
		mentioned[strings.ToLower(word[1:])] = true
	}
	if len(mentioned) == 0 {
		return nil
	}
	all := mentioned["all"]
	out := []MCPConnection{}
	for _, conn := range connections {
		if strings.TrimSpace(conn.Name) == "" || strings.TrimSpace(conn.Command) == "" {
			continue
		}
		if all || mentioned[strings.ToLower(conn.Name)] {
			out = append(out, conn)
		}
	}
	return out
}

// acpMCPPayload formats selected connections for session/new mcpServers.
func acpMCPPayload(connections []MCPConnection) []any {
	out := []any{}
	for _, conn := range connections {
		fields, err := splitCommandLine(strings.TrimSpace(conn.Command))
		if err != nil || len(fields) == 0 {
			continue
		}
		env := []map[string]string{}
		for key, value := range conn.Env {
			env = append(env, map[string]string{"name": key, "value": value})
		}
		sort.Slice(env, func(i, j int) bool { return env[i]["name"] < env[j]["name"] })
		entry := map[string]any{
			"name":    conn.Name,
			"command": resolveMCPBinary(fields[0]),
			"args":    fields[1:],
		}
		if len(env) > 0 {
			entry["env"] = env
		}
		out = append(out, entry)
	}
	return out
}

// mcpToolPromptNote tells ACP agents which selected tools are allowed.
func mcpToolPromptNote(connections []MCPConnection) string {
	lines := []string{}
	for _, conn := range connections {
		allowed := append([]string{}, conn.EnabledTools...)
		if len(allowed) == 0 {
			allowed = []string{"all tools"}
		}
		blocked := ""
		if len(conn.DisabledTools) > 0 {
			blocked = "; never call: " + strings.Join(conn.DisabledTools, ", ")
		}
		lines = append(lines, fmt.Sprintf("- %s: allow %s%s", conn.Name, strings.Join(allowed, ", "), blocked))
	}
	if len(lines) == 0 {
		return ""
	}
	return "\n\nSelected MCP servers. Use their tools when needed and obey these tool limits:\n" + strings.Join(lines, "\n")
}

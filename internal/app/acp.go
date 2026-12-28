package app

// Agent Client Protocol client over stdio.
// One process per call: spawn, initialize, open a session, set options,
// prompt, collect streamed text, then stop the process.

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	acpModelsTimeout = 30 * time.Second
	acpPromptTimeout = 600 * time.Second
)

const acpEmptyAnswer = "The agent returned an empty answer"

// AcpModel is one model a session offers.
type AcpModel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// AiCatalogShape is defined in providers.go; this alias keeps ACP naming
// close to the Rust module without a second catalog type.

// AcpCatalog is the picker payload from one agent session.
type AcpCatalog = AiCatalog

type acpConfigOption struct {
	ID           string          `json:"id"`
	Name         string          `json:"name"`
	Category     string          `json:"category"`
	Type         string          `json:"type"`
	CurrentValue string          `json:"currentValue"`
	Options      json.RawMessage `json:"options"`
}

type acpSelectEntry struct {
	Value string `json:"value"`
	Name  string `json:"name"`
}

type acpSelectGroup struct {
	Options []acpSelectEntry `json:"options"`
}

func selectEntries(option acpConfigOption) []acpSelectEntry {
	if len(option.Options) == 0 {
		return nil
	}
	var probe []map[string]json.RawMessage
	if err := json.Unmarshal(option.Options, &probe); err != nil || len(probe) == 0 {
		return nil
	}
	if _, grouped := probe[0]["options"]; grouped {
		var groups []acpSelectGroup
		if err := json.Unmarshal(option.Options, &groups); err != nil {
			return nil
		}
		out := []acpSelectEntry{}
		for _, group := range groups {
			out = append(out, group.Options...)
		}
		return out
	}
	var flat []acpSelectEntry
	if err := json.Unmarshal(option.Options, &flat); err != nil {
		return nil
	}
	return flat
}

// modelOption finds the model selector and its choices.
func modelOption(options []acpConfigOption) (string, []AcpModel, bool) {
	for _, option := range options {
		if option.Category != "model" || option.Type != "select" {
			continue
		}
		entries := selectEntries(option)
		models := make([]AcpModel, 0, len(entries))
		for _, entry := range entries {
			models = append(models, AcpModel{ID: entry.Value, Name: entry.Name})
		}
		return option.ID, models, true
	}
	return "", nil, false
}

func modelOptions(options []acpConfigOption) []AcpModel {
	_, models, _ := modelOption(options)
	if models == nil {
		return []AcpModel{}
	}
	return models
}

// effortOption finds the thought-level selector: id, values, current.
func effortOption(options []acpConfigOption) (string, []string, string, bool) {
	for _, option := range options {
		if option.Category != "thought_level" || option.Type != "select" {
			continue
		}
		entries := selectEntries(option)
		values := make([]string, 0, len(entries))
		for _, entry := range entries {
			values = append(values, entry.Value)
		}
		return option.ID, values, option.CurrentValue, true
	}
	return "", nil, "", false
}

// ResolveAcpCommand resolves the first token of a command string against
// the agent install dirs, then PATH. A Finder-launched app inherits a bare
// PATH, so terminal tools vanish without this.
func ResolveAcpCommand(command string) string {
	return resolveAcpWith(command, acpSearchDirs())
}

func acpSearchDirs() []string {
	dirs := []string{}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		for _, entry := range []string{
			".local/bin",
			".opencode/bin",
			".bun/bin",
			".cargo/bin",
			".volta/bin",
			".asdf/shims",
			".local/share/fnm/aliases/default/bin",
		} {
			dirs = append(dirs, filepath.Join(home, entry))
		}
		if versions, err := os.ReadDir(filepath.Join(home, ".nvm", "versions", "node")); err == nil {
			for _, version := range versions {
				if version.IsDir() {
					dirs = append(dirs, filepath.Join(home, ".nvm", "versions", "node", version.Name(), "bin"))
				}
			}
		}
	}
	dirs = append(dirs, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin")
	if path := os.Getenv("PATH"); path != "" {
		dirs = append(dirs, filepath.SplitList(path)...)
	}
	return dirs
}

func augmentedAcpPath() string {
	joined := acpSearchDirs()
	seen := map[string]bool{}
	unique := []string{}
	for _, dir := range joined {
		if !seen[dir] {
			seen[dir] = true
			unique = append(unique, dir)
		}
	}
	return strings.Join(unique, string(os.PathListSeparator))
}

func resolveAcpWith(command string, dirs []string) string {
	parts, err := splitCommandLine(command)
	if err != nil || len(parts) == 0 {
		return command
	}
	binary := strings.TrimSpace(parts[0])
	if binary == "" {
		return command
	}
	if strings.Contains(binary, "/") {
		return command
	}
	resolved := ""
	for _, dir := range dirs {
		candidate := filepath.Join(dir, binary)
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			resolved = candidate
			break
		}
	}
	if resolved == "" {
		return command
	}
	return joinCommandLine(resolved, parts[1:])
}

// AcpCommandInstalled reports whether the first token resolves to a file.
func AcpCommandInstalled(command string) bool {
	resolved := ResolveAcpCommand(command)
	fields, err := splitCommandLine(resolved)
	if err != nil || len(fields) == 0 {
		return false
	}
	first := fields[0]
	if !strings.Contains(first, "/") {
		return false
	}
	info, err := os.Stat(first)
	return err == nil && !info.IsDir()
}

type acpSession struct {
	ID            string            `json:"sessionId"`
	ConfigOptions []acpConfigOption `json:"configOptions"`
	Meta          json.RawMessage   `json:"_meta"`
}

func startupInfo(session acpSession) string {
	var meta struct {
		PiAcp struct {
			StartupInfo string `json:"startupInfo"`
		} `json:"piAcp"`
	}
	if err := json.Unmarshal(session.Meta, &meta); err != nil {
		return ""
	}
	if strings.TrimSpace(meta.PiAcp.StartupInfo) == "" {
		return ""
	}
	return meta.PiAcp.StartupInfo
}

func withoutStartup(answer, startup string) string {
	trimmed := strings.TrimSpace(answer)
	body := trimmed
	if text := strings.TrimSpace(startup); text != "" {
		if stripped := strings.TrimPrefix(trimmed, text); stripped != trimmed {
			body = stripped
		}
	}
	return strings.TrimSpace(body)
}

type acpRPCResult struct {
	result json.RawMessage
	err    error
}

type acpConnection struct {
	cmd   *exec.Cmd
	stdin *bufio.Writer
	mu    sync.Mutex
	next  int64
	wait  map[int64]chan acpRPCResult

	collected   strings.Builder
	collectedMu sync.Mutex
	turnStarted atomic.Bool
	sink        DeltaSink
	trace       TraceSink
}

func mergeAcpEnv(extra []string) []string {
	values := map[string]string{}
	order := []string{}
	set := func(key, value string) {
		if _, ok := values[key]; !ok {
			order = append(order, key)
		}
		values[key] = value
	}
	for _, entry := range os.Environ() {
		key, value, ok := strings.Cut(entry, "=")
		if ok {
			set(key, value)
		}
	}
	set("PATH", augmentedAcpPath())
	for _, entry := range extra {
		key, value, ok := strings.Cut(entry, "=")
		if ok && key != "" {
			set(key, value)
		}
	}
	env := make([]string, 0, len(order))
	for _, key := range order {
		env = append(env, key+"="+values[key])
	}
	return env
}

func startAcpProcess(command string, extraEnv ...string) (*acpConnection, error) {
	parts, err := splitCommandLine(command)
	if err != nil {
		return nil, err
	}
	if len(parts) == 0 {
		return nil, fmt.Errorf("ACP command is empty")
	}
	binary := resolveAcpWith(parts[0], acpSearchDirs())
	if binary == "" {
		return nil, fmt.Errorf("ACP command is empty")
	}
	cmd := exec.Command(binary, parts[1:]...)
	cmd.Env = mergeAcpEnv(extraEnv)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	conn := &acpConnection{
		cmd:   cmd,
		stdin: bufio.NewWriter(stdin),
		wait:  map[int64]chan acpRPCResult{},
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	go conn.readLoop(stdout)
	return conn, nil
}

func (c *acpConnection) Close() {
	if c.cmd.Process != nil {
		_ = c.cmd.Process.Kill()
	}
	_ = c.cmd.Wait()
}

func (c *acpConnection) writeLine(line []byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, err := c.stdin.Write(line); err != nil {
		return err
	}
	if err := c.stdin.WriteByte('\n'); err != nil {
		return err
	}
	return c.stdin.Flush()
}

type acpWireMessage struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      *int64          `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
	Result  json.RawMessage `json:"result"`
	Error   json.RawMessage `json:"error"`
}

func (c *acpConnection) readLoop(stdout ioReadCloser) {
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 64*1024), 16*1024*1024)
	for scanner.Scan() {
		line := scanner.Bytes()
		if len(line) == 0 {
			continue
		}
		var msg acpWireMessage
		if err := json.Unmarshal(line, &msg); err != nil {
			continue
		}
		if msg.ID != nil && msg.Method == "" {
			c.mu.Lock()
			ch := c.wait[*msg.ID]
			delete(c.wait, *msg.ID)
			c.mu.Unlock()
			if ch != nil {
				if msg.Error != nil {
					ch <- acpRPCResult{err: fmt.Errorf("%s", string(msg.Error))}
				} else {
					ch <- acpRPCResult{result: msg.Result}
				}
			}
			continue
		}
		switch msg.Method {
		case "session/update":
			c.onSessionUpdate(msg.Params)
		case "session/request_permission":
			if msg.ID != nil {
				resp := map[string]any{
					"jsonrpc": "2.0",
					"id":      *msg.ID,
					"result":  map[string]any{"outcome": map[string]any{"outcome": "cancelled"}},
				}
				data, _ := json.Marshal(resp)
				_ = c.writeLine(data)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		c.failWaiters(fmt.Errorf("ACP agent read failed: %w", err))
	} else {
		c.failWaiters(fmt.Errorf("ACP agent exited"))
	}
}

func (c *acpConnection) failWaiters(err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for id, ch := range c.wait {
		delete(c.wait, id)
		select {
		case ch <- acpRPCResult{err: err}:
		default:
		}
	}
}

type ioReadCloser interface {
	Read(p []byte) (int, error)
	Close() error
}

func (c *acpConnection) onSessionUpdate(params json.RawMessage) {
	var envelope struct {
		Update json.RawMessage `json:"update"`
	}
	if err := json.Unmarshal(params, &envelope); err != nil {
		return
	}
	var update struct {
		SessionUpdate string          `json:"sessionUpdate"`
		Content       json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal(envelope.Update, &update); err != nil {
		return
	}
	switch update.SessionUpdate {
	case "agent_message_chunk":
		var content struct {
			Type string `json:"type"`
			Text string `json:"text"`
		}
		if err := json.Unmarshal(update.Content, &content); err != nil || content.Type != "text" {
			return
		}
		c.collectedMu.Lock()
		c.collected.WriteString(content.Text)
		c.collectedMu.Unlock()
		if c.turnStarted.Load() && c.sink != nil {
			c.sink(content.Text)
		}
	case "tool_call", "tool_call_update":
		if c.trace != nil {
			c.trace(envelope.Update)
		}
	}
}

func (c *acpConnection) request(ctx context.Context, method string, params any) (json.RawMessage, error) {
	id := atomic.AddInt64(&c.next, 1)
	ch := make(chan acpRPCResult, 1)
	c.mu.Lock()
	c.wait[id] = ch
	c.mu.Unlock()
	payload, err := json.Marshal(params)
	if err != nil {
		c.mu.Lock()
		delete(c.wait, id)
		c.mu.Unlock()
		return nil, err
	}
	data, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"method":  method,
		"params":  json.RawMessage(payload),
	})
	if err != nil {
		c.mu.Lock()
		delete(c.wait, id)
		c.mu.Unlock()
		return nil, err
	}
	if err := c.writeLine(data); err != nil {
		c.mu.Lock()
		delete(c.wait, id)
		c.mu.Unlock()
		return nil, err
	}
	select {
	case res := <-ch:
		return res.result, res.err
	case <-ctx.Done():
		c.mu.Lock()
		delete(c.wait, id)
		c.mu.Unlock()
		return nil, fmt.Errorf("The agent did not answer in time")
	}
}

// acpLaunch applies the ephemeral launch strategy for the selected agent.
// Pi needs a wrapper because pi-acp spawns the pi binary without exposing
// --no-session. Omp accepts the flag directly.
func acpLaunch(command string, env []string) (string, []string, error) {
	command = strings.TrimSpace(command)
	if command == "" {
		return command, env, nil
	}
	switch AcpProfile(command).ID {
	case "omp":
		if !strings.Contains(command, "--no-session") {
			parts, err := splitCommandLine(command)
			if err == nil && len(parts) >= 2 && parts[0] == "omp" && parts[1] == "acp" {
				command = joinCommandLine(parts[0], append([]string{"--no-session"}, parts[1:]...))
			}
		}
	case "pi":
		if !strings.Contains(command, "--no-session") && !envHas(env, "PI_ACP_PI_COMMAND") {
			wrapper, err := piNoSessionWrapper()
			if err != nil {
				return "", nil, err
			}
			env = append(append([]string{}, env...), "PI_ACP_PI_COMMAND="+wrapper)
		}
	}
	return command, env, nil
}

func envHas(env []string, key string) bool {
	prefix := key + "="
	for _, entry := range env {
		if strings.HasPrefix(entry, prefix) {
			return true
		}
	}
	return false
}

func piNoSessionWrapper() (string, error) {
	dir := filepath.Join(DataDir(), "agent")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	pi := ResolveAcpCommand("pi")
	if pi == "" {
		pi = "pi"
	}
	name := "pi-no-session"
	if runtime.GOOS == "windows" {
		name += ".cmd"
	}
	path := filepath.Join(dir, name)
	var content string
	if runtime.GOOS == "windows" {
		content = "@echo off\r\n\"" + strings.ReplaceAll(pi, "\"", "\"\"") + "\" --no-session %*\r\n"
	} else {
		quoted := "'" + strings.ReplaceAll(pi, "'", "'\\''") + "'"
		content = "#!/bin/sh\nexec " + quoted + " --no-session \"$@\"\n"
	}
	if existing, err := os.ReadFile(path); err != nil || string(existing) != content {
		if err := os.WriteFile(path, []byte(content), 0o700); err != nil {
			return "", err
		}
	}
	return path, nil
}

func (c *acpConnection) open(ctx context.Context, cwd string, mcpServers ...[]any) (acpSession, error) {
	if _, err := c.request(ctx, "initialize", map[string]any{
		"protocolVersion":    1,
		"clientCapabilities": map[string]any{},
	}); err != nil {
		return acpSession{}, err
	}
	servers := []any{}
	if len(mcpServers) > 0 && mcpServers[0] != nil {
		servers = mcpServers[0]
	}
	raw, err := c.request(ctx, "session/new", map[string]any{
		"cwd":        cwd,
		"mcpServers": servers,
	})
	if err != nil {
		return acpSession{}, err
	}
	var session acpSession
	if err := json.Unmarshal(raw, &session); err != nil {
		return acpSession{}, err
	}
	return session, nil
}

func (c *acpConnection) setConfigOption(ctx context.Context, sessionID, configID, value string) error {
	_, err := c.request(ctx, "session/set_config_option", map[string]any{
		"sessionId": sessionID,
		"configId":  configID,
		"type":      "value_id",
		"value":     value,
	})
	return err
}

// AcpModels reads the model list from one agent session.
func AcpModels(command, cwd string, env ...string) ([]AcpModel, error) {
	command, env, err := acpLaunch(command, env)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), acpModelsTimeout)
	defer cancel()
	conn, err := startAcpProcess(command, env...)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	session, err := conn.open(ctx, cwd)
	if err != nil {
		return nil, fmt.Errorf("ACP agent failed: %w", err)
	}
	return modelOptions(session.ConfigOptions), nil
}

// AcpCatalogFull reads models and reasoning levels from one session.
func AcpCatalogFull(command, cwd string, env ...string) (AiCatalog, error) {
	command, env, err := acpLaunch(command, env)
	if err != nil {
		return AiCatalog{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), acpModelsTimeout)
	defer cancel()
	conn, err := startAcpProcess(command, env...)
	if err != nil {
		return AiCatalog{}, err
	}
	defer conn.Close()
	session, err := conn.open(ctx, cwd)
	if err != nil {
		return AiCatalog{}, fmt.Errorf("ACP agent failed: %w", err)
	}
	catalog := AiCatalog{Models: modelOptions(session.ConfigOptions), Efforts: []string{}}
	if id, values, current, ok := effortOption(session.ConfigOptions); ok {
		_ = id
		catalog.Efforts = values
		catalog.CurrentEffort = current
	}
	return catalog, nil
}

// AcpPrompt sends one prompt and returns the whole answer.
func AcpPrompt(command, cwd, system, body string, model, effort *string, env ...string) (string, error) {
	return AcpPromptStream(command, cwd, system, body, model, effort, nil, nil, env...)
}

// AcpPromptStream sends one prompt with streamed fragments. A failed saved
// model retries once with the agent default, without streaming the retry.
func AcpPromptStream(command, cwd, system, body string, model, effort *string, sink DeltaSink, trace TraceSink, env ...string) (string, error) {
	return AcpPromptWithMCP(command, cwd, system, body, model, effort, nil, sink, trace, env...)
}

// AcpPromptWithMCP sends one prompt with selected MCP servers on the session.
func AcpPromptWithMCP(command, cwd, system, body string, model, effort *string, mcpServers []any, sink DeltaSink, trace TraceSink, env ...string) (string, error) {
	answer, err := acpPromptOnce(command, cwd, system, body, model, effort, mcpServers, sink, trace, env...)
	if err != nil && model != nil && err.Error() == acpEmptyAnswer {
		return acpPromptOnce(command, cwd, system, body, nil, effort, mcpServers, nil, nil, env...)
	}
	return answer, err
}

func acpPromptOnce(command, cwd, system, body string, model, effort *string, mcpServers []any, sink DeltaSink, trace TraceSink, env ...string) (string, error) {
	command, env, err := acpLaunch(command, env)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), acpPromptTimeout)
	defer cancel()
	conn, err := startAcpProcess(command, env...)
	if err != nil {
		return "", err
	}
	defer conn.Close()
	conn.sink = sink
	conn.trace = trace

	session, err := conn.open(ctx, cwd, mcpServers)
	if err != nil {
		return "", fmt.Errorf("ACP agent failed: %w", err)
	}
	startup := startupInfo(session)
	if model != nil && strings.TrimSpace(*model) != "" {
		if optionID, _, ok := modelOption(session.ConfigOptions); ok {
			if err := conn.setConfigOption(ctx, session.ID, optionID, *model); err != nil {
				return "", fmt.Errorf("ACP agent failed: %w", err)
			}
		}
	}
	if effort != nil && strings.TrimSpace(*effort) != "" {
		if optionID, values, _, ok := effortOption(session.ConfigOptions); ok && containsString(values, *effort) {
			if err := conn.setConfigOption(ctx, session.ID, optionID, *effort); err != nil {
				return "", fmt.Errorf("ACP agent failed: %w", err)
			}
		}
	}
	// Only text after the prompt is the answer. The gate opens before the
	// request, and the buffer clears at the same moment.
	conn.collectedMu.Lock()
	conn.collected.Reset()
	conn.collectedMu.Unlock()
	conn.turnStarted.Store(true)
	message := system + "\n\n" + body
	if _, err := conn.request(ctx, "session/prompt", map[string]any{
		"sessionId": session.ID,
		"prompt":    []map[string]any{{"type": "text", "text": message}},
	}); err != nil {
		return "", fmt.Errorf("ACP agent failed: %w", err)
	}
	conn.collectedMu.Lock()
	full := conn.collected.String()
	conn.collectedMu.Unlock()
	answer := withoutStartup(full, startup)
	if answer == "" {
		return "", fmt.Errorf("%s", acpEmptyAnswer)
	}
	return answer, nil
}

func containsString(list []string, value string) bool {
	for _, entry := range list {
		if entry == value {
			return true
		}
	}
	return false
}

package app

// MCP tool loop for chat. ACP agents receive mcpServers directly; API
// providers run a small tool loop over the selected servers and tools.

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"
)

const mcpMaxToolRounds = 8

type mcpToolSpec struct {
	CallName    string
	Server      string
	Tool        string
	Description string
	Schema      string
}

type mcpToolRuntime struct {
	clients map[string]*mcpClient
	tools   map[string]mcpToolSpec
	specs   []mcpToolSpec
}

func sanitizeMCPName(name string) string {
	var out strings.Builder
	for _, r := range name {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '_', r == '-':
			out.WriteRune(r)
		default:
			out.WriteRune('_')
		}
	}
	text := out.String()
	if text == "" {
		text = "tool"
	}
	if len(text) > 48 {
		text = text[:48]
	}
	return text
}

func (r *mcpToolRuntime) Close() {
	for name, client := range r.clients {
		client.close()
		delete(r.clients, name)
	}
}

func startMCPRuntime(connections []MCPConnection) (*mcpToolRuntime, error) {
	runtime := &mcpToolRuntime{
		clients: map[string]*mcpClient{},
		tools:   map[string]mcpToolSpec{},
	}
	for _, conn := range connections {
		client, err := startMCPClient(context.Background(), conn)
		if err != nil {
			runtime.Close()
			return nil, err
		}
		runtime.clients[conn.Name] = client
		tools, err := client.listTools()
		if err != nil {
			runtime.Close()
			return nil, fmt.Errorf("MCP server %s failed to list tools: %w", conn.Name, err)
		}
		for _, tool := range tools {
			if !conn.permits(tool.Name) {
				continue
			}
			callName := sanitizeMCPName(conn.Name) + "__" + sanitizeMCPName(tool.Name)
			if _, exists := runtime.tools[callName]; exists {
				for i := 2; ; i++ {
					candidate := fmt.Sprintf("%s_%d", callName, i)
					if _, used := runtime.tools[candidate]; !used {
						callName = candidate
						break
					}
				}
			}
			spec := mcpToolSpec{
				CallName:    callName,
				Server:      conn.Name,
				Tool:        tool.Name,
				Description: tool.Description,
				Schema:      tool.InputSchema,
			}
			runtime.tools[callName] = spec
			runtime.specs = append(runtime.specs, spec)
		}
	}
	if len(runtime.specs) == 0 {
		runtime.Close()
		return nil, fmt.Errorf("No enabled tools for the selected MCP servers.")
	}
	sort.Slice(runtime.specs, func(i, j int) bool { return runtime.specs[i].CallName < runtime.specs[j].CallName })
	return runtime, nil
}

func (r *mcpToolRuntime) call(name, rawArgs string) string {
	spec, ok := r.tools[name]
	if !ok {
		return fmt.Sprintf("Unknown tool: %s", name)
	}
	args := map[string]any{}
	if strings.TrimSpace(rawArgs) != "" {
		if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
			return fmt.Sprintf("Invalid tool arguments: %s", err)
		}
	}
	client := r.clients[spec.Server]
	if client == nil {
		return fmt.Sprintf("MCP server %s is not connected", spec.Server)
	}
	text, err := client.callTool(spec.Tool, args)
	if err != nil {
		return "Error: " + err.Error()
	}
	if len([]rune(text)) > mcpMaxToolResult {
		text = takeRunes(text, mcpMaxToolResult) + "\n…[truncated]"
	}
	if text == "" {
		text = "(empty result)"
	}
	return text
}

func toolParameters(schema string) json.RawMessage {
	trimmed := strings.TrimSpace(schema)
	if !json.Valid([]byte(trimmed)) {
		return json.RawMessage(`{"type":"object","properties":{}}`)
	}
	return json.RawMessage(trimmed)
}

func openaiToolDefs(specs []mcpToolSpec) []map[string]any {
	out := make([]map[string]any, 0, len(specs))
	for _, spec := range specs {
		out = append(out, map[string]any{
			"type": "function",
			"function": map[string]any{
				"name":        spec.CallName,
				"description": spec.Description,
				"parameters":  toolParameters(spec.Schema),
			},
		})
	}
	return out
}

func anthropicToolDefs(specs []mcpToolSpec) []map[string]any {
	out := make([]map[string]any, 0, len(specs))
	for _, spec := range specs {
		out = append(out, map[string]any{
			"name":         spec.CallName,
			"description":  spec.Description,
			"input_schema": toolParameters(spec.Schema),
		})
	}
	return out
}

func responsesToolDefs(specs []mcpToolSpec) []map[string]any {
	out := make([]map[string]any, 0, len(specs))
	for _, spec := range specs {
		out = append(out, map[string]any{
			"type":        "function",
			"name":        spec.CallName,
			"description": spec.Description,
			"parameters":  toolParameters(spec.Schema),
		})
	}
	return out
}

func geminiToolDefs(specs []mcpToolSpec) []map[string]any {
	decls := make([]map[string]any, 0, len(specs))
	for _, spec := range specs {
		decls = append(decls, map[string]any{
			"name":        spec.CallName,
			"description": spec.Description,
			"parameters":  toolParameters(spec.Schema),
		})
	}
	return []map[string]any{{"functionDeclarations": decls}}
}

// AskWithMCP answers a chat question with selected MCP servers.
func AskWithMCP(s Settings, system string, history []ChatTurn, question string, connections []MCPConnection, onDelta DeltaSink) (string, error) {
	if strings.TrimSpace(question) == "" {
		return "", fmt.Errorf("Ask a question first")
	}
	route := s.aiRoute()
	if route.shape == "acp" {
		if route.agentCommand == "" {
			return "", fmt.Errorf("Configure an ACP agent in Settings.")
		}
		messages, err := askMessages(system+mcpToolPromptNote(connections), history, question)
		if err != nil {
			return "", err
		}
		systemText, body := SystemAndBody(messages)
		return AcpPromptWithMCP(
			route.agentCommand,
			AcpWorkdir(),
			systemText,
			body,
			optionalField(s.AIModel),
			optionalField(s.ThinkingEffort),
			acpMCPPayload(connections),
			onDelta,
			nil,
			route.agentEnv...,
		)
	}
	runtime, err := startMCPRuntime(connections)
	if err != nil {
		return "", err
	}
	defer runtime.Close()
	messages, err := askMessages(system, history, question)
	if err != nil {
		return "", err
	}
	answer, err := completeWithMCP(s, messages, runtime)
	if err != nil {
		return "", err
	}
	answer = strings.TrimSpace(answer)
	if answer == "" {
		return "", fmt.Errorf("The model returned an empty answer")
	}
	if onDelta != nil {
		paintOnce(s, answer, onDelta, 0)
	}
	return answer, nil
}

func completeWithMCP(s Settings, messages []chatMessage, runtime *mcpToolRuntime) (string, error) {
	route := s.aiRoute()
	switch route.shape {
	case "ollama":
		return ollamaChatWithTools(s, messages, runtime)
	case "openai":
		return openAIChatWithTools(s, messages, runtime)
	case "openaiResponses":
		return responsesWithTools(s, messages, runtime)
	case "anthropic":
		return anthropicWithTools(s, messages, runtime)
	case "gemini":
		return geminiWithTools(s, messages, runtime)
	case "chatgpt":
		return chatGPTWithTools(s, messages, runtime)
	default:
		return "", fmt.Errorf("MCP tools are not supported with this provider yet.")
	}
}

func ollamaChatWithTools(s Settings, messages []chatMessage, runtime *mcpToolRuntime) (string, error) {
	route := s.aiRoute()
	url := strings.TrimSuffix(route.baseURL, "/") + "/api/chat"
	turns := []map[string]any{}
	for _, m := range messages {
		turns = append(turns, map[string]any{"role": m.role, "content": m.text})
	}
	tools := openaiToolDefs(runtime.specs)
	last := ""
	for round := 0; round <= mcpMaxToolRounds; round++ {
		body := map[string]any{
			"model":    s.AIModel,
			"stream":   false,
			"options":  map[string]any{"temperature": 0.2},
			"messages": turns,
		}
		if round < mcpMaxToolRounds {
			body["tools"] = tools
		}
		resp, err := postJSON(httpClient(300*time.Second), url, body, nil)
		if err != nil {
			return "", err
		}
		if resp.StatusCode/100 != 2 {
			detail := readErrBody(resp)
			resp.Body.Close()
			return "", fmt.Errorf("Ollama answered HTTP %s: %s", resp.Status, detail)
		}
		var parsed struct {
			Message struct {
				Role      string `json:"role"`
				Content   string `json:"content"`
				ToolCalls []struct {
					Function struct {
						Name      string          `json:"name"`
						Arguments json.RawMessage `json:"arguments"`
					} `json:"function"`
				} `json:"tool_calls"`
			} `json:"message"`
		}
		decodeErr := json.NewDecoder(resp.Body).Decode(&parsed)
		resp.Body.Close()
		if decodeErr != nil {
			return "", decodeErr
		}
		last = parsed.Message.Content
		if len(parsed.Message.ToolCalls) == 0 || round >= mcpMaxToolRounds {
			return last, nil
		}
		turns = append(turns, map[string]any{
			"role":       "assistant",
			"content":    parsed.Message.Content,
			"tool_calls": parsed.Message.ToolCalls,
		})
		for _, call := range parsed.Message.ToolCalls {
			args := strings.TrimSpace(string(call.Function.Arguments))
			if args == "" {
				args = "{}"
			}
			result := runtime.call(call.Function.Name, args)
			turns = append(turns, map[string]any{
				"role":      "tool",
				"tool_name": call.Function.Name,
				"content":   result,
			})
		}
	}
	return last, nil
}

func openAIChatWithTools(s Settings, messages []chatMessage, runtime *mcpToolRuntime) (string, error) {
	route := s.aiRoute()
	base := strings.Trim(strings.TrimSpace(route.baseURL), "/")
	if base == "" {
		return "", fmt.Errorf("Set an API base URL first")
	}
	url := base
	if !strings.HasSuffix(base, "/chat/completions") {
		url = base + "/chat/completions"
	}
	headers := map[string]string{}
	if strings.TrimSpace(route.apiKey) != "" {
		headers["Authorization"] = "Bearer " + strings.TrimSpace(route.apiKey)
	}
	turns := []map[string]any{}
	for _, m := range messages {
		turns = append(turns, map[string]any{"role": m.role, "content": m.text})
	}
	tools := openaiToolDefs(runtime.specs)
	last := ""
	for round := 0; round <= mcpMaxToolRounds; round++ {
		body := map[string]any{
			"model":       strings.TrimSpace(s.AIModel),
			"stream":      false,
			"temperature": 0.2,
			"messages":    turns,
		}
		if round < mcpMaxToolRounds {
			body["tools"] = tools
		}
		resp, err := postJSON(httpClient(300*time.Second), url, body, headers)
		if err != nil {
			return "", err
		}
		if resp.StatusCode/100 != 2 {
			detail := readErrBody(resp)
			resp.Body.Close()
			return "", fmt.Errorf("AI endpoint answered HTTP %s: %s", resp.Status, detail)
		}
		var parsed struct {
			Choices []struct {
				Message struct {
					Role      string `json:"role"`
					Content   string `json:"content"`
					ToolCalls []struct {
						ID       string `json:"id"`
						Type     string `json:"type"`
						Function struct {
							Name      string `json:"name"`
							Arguments string `json:"arguments"`
						} `json:"function"`
					} `json:"tool_calls"`
				} `json:"message"`
			} `json:"choices"`
		}
		decodeErr := json.NewDecoder(resp.Body).Decode(&parsed)
		resp.Body.Close()
		if decodeErr != nil {
			return "", decodeErr
		}
		if len(parsed.Choices) == 0 {
			return "", fmt.Errorf("The model returned an empty answer")
		}
		msg := parsed.Choices[0].Message
		last = msg.Content
		if len(msg.ToolCalls) == 0 || round >= mcpMaxToolRounds {
			return last, nil
		}
		rawCalls := make([]map[string]any, 0, len(msg.ToolCalls))
		for _, call := range msg.ToolCalls {
			kind := call.Type
			if kind == "" {
				kind = "function"
			}
			rawCalls = append(rawCalls, map[string]any{
				"id":   call.ID,
				"type": kind,
				"function": map[string]any{
					"name":      call.Function.Name,
					"arguments": call.Function.Arguments,
				},
			})
		}
		turns = append(turns, map[string]any{
			"role":       "assistant",
			"content":    msg.Content,
			"tool_calls": rawCalls,
		})
		for _, call := range msg.ToolCalls {
			result := runtime.call(call.Function.Name, call.Function.Arguments)
			turns = append(turns, map[string]any{
				"role":         "tool",
				"tool_call_id": call.ID,
				"content":      result,
			})
		}
	}
	return last, nil
}

func responsesWithTools(s Settings, messages []chatMessage, runtime *mcpToolRuntime) (string, error) {
	route := s.aiRoute()
	url, err := responsesURL(route.baseURL)
	if err != nil {
		return "", err
	}
	input := []map[string]any{}
	for _, m := range messages {
		role := m.role
		if role == "" {
			role = "user"
		}
		input = append(input, map[string]any{
			"role":    role,
			"content": []map[string]any{{"type": "input_text", "text": m.text}},
		})
	}
	tools := responsesToolDefs(runtime.specs)
	last := ""
	for round := 0; round <= mcpMaxToolRounds; round++ {
		body := map[string]any{"model": strings.TrimSpace(s.AIModel), "input": input}
		if round < mcpMaxToolRounds {
			body["tools"] = tools
		}
		resp, err := postJSON(httpClient(300*time.Second), url, body, responsesHeaders(route.apiKey))
		if err != nil {
			return "", err
		}
		if resp.StatusCode/100 != 2 {
			detail := readErrBody(resp)
			resp.Body.Close()
			return "", fmt.Errorf("Responses API returned %s: %s", resp.Status, detail)
		}
		var value map[string]any
		decodeErr := json.NewDecoder(resp.Body).Decode(&value)
		resp.Body.Close()
		if decodeErr != nil {
			return "", decodeErr
		}
		var text strings.Builder
		calls := []map[string]any{}
		for _, item := range jsonArr(value["output"]) {
			obj, _ := item.(map[string]any)
			if obj == nil {
				continue
			}
			switch jsonStr(obj["type"]) {
			case "function_call":
				calls = append(calls, obj)
			default:
				for _, part := range jsonArr(obj["content"]) {
					text.WriteString(jsonStr(jsonNav(part, "text")))
				}
			}
		}
		last = text.String()
		if len(calls) == 0 || round >= mcpMaxToolRounds {
			if strings.TrimSpace(last) == "" && len(calls) > 0 {
				return "", fmt.Errorf("The model requested too many tool calls")
			}
			return last, nil
		}
		for _, call := range calls {
			name := jsonStr(call["name"])
			callID := jsonStr(call["call_id"])
			args := jsonStr(call["arguments"])
			item := map[string]any{
				"type":      "function_call",
				"call_id":   callID,
				"name":      name,
				"arguments": args,
			}
			if id := jsonStr(call["id"]); id != "" {
				item["id"] = id
			}
			input = append(input, item)
			result := runtime.call(name, args)
			input = append(input, map[string]any{
				"type":    "function_call_output",
				"call_id": callID,
				"output":  result,
			})
		}
	}
	return last, nil
}

func anthropicWithTools(s Settings, messages []chatMessage, runtime *mcpToolRuntime) (string, error) {
	route := s.aiRoute()
	turns := []map[string]any{}
	for _, m := range messages {
		if m.role == "system" {
			continue
		}
		role := "user"
		if m.role == "assistant" {
			role = "assistant"
		}
		turns = append(turns, map[string]any{"role": role, "content": m.text})
	}
	headers := map[string]string{
		"x-api-key":         strings.TrimSpace(route.apiKey),
		"anthropic-version": "2023-06-01",
	}
	tools := anthropicToolDefs(runtime.specs)
	last := ""
	for round := 0; round <= mcpMaxToolRounds; round++ {
		body := map[string]any{
			"model":      strings.TrimSpace(s.AIModel),
			"max_tokens": 4096,
			"system":     systemJoin(messages),
			"messages":   turns,
		}
		if round < mcpMaxToolRounds {
			body["tools"] = tools
		}
		resp, err := postJSON(httpClient(300*time.Second), anthropicURL(route.baseURL), body, headers)
		if err != nil {
			return "", err
		}
		if resp.StatusCode/100 != 2 {
			detail := readErrBody(resp)
			resp.Body.Close()
			return "", fmt.Errorf("Anthropic returned %s: %s", resp.Status, detail)
		}
		var value map[string]any
		decodeErr := json.NewDecoder(resp.Body).Decode(&value)
		resp.Body.Close()
		if decodeErr != nil {
			return "", decodeErr
		}
		content := jsonArr(value["content"])
		textParts := []string{}
		results := []map[string]any{}
		for _, item := range content {
			obj, _ := item.(map[string]any)
			if obj == nil {
				continue
			}
			switch jsonStr(obj["type"]) {
			case "text":
				text := jsonStr(obj["text"])
				textParts = append(textParts, text)
			case "tool_use":
				id := jsonStr(obj["id"])
				name := jsonStr(obj["name"])
				input := obj["input"]
				raw, _ := json.Marshal(input)
				result := runtime.call(name, string(raw))
				results = append(results, map[string]any{
					"type":        "tool_result",
					"tool_use_id": id,
					"content":     result,
				})
			}
		}
		last = strings.Join(textParts, "")
		if len(results) == 0 || round >= mcpMaxToolRounds {
			if strings.TrimSpace(last) == "" && len(results) > 0 {
				return "", fmt.Errorf("The model requested too many tool calls")
			}
			return last, nil
		}
		turns = append(turns, map[string]any{"role": "assistant", "content": content})
		turns = append(turns, map[string]any{"role": "user", "content": results})
	}
	return last, nil
}

func geminiWithTools(s Settings, messages []chatMessage, runtime *mcpToolRuntime) (string, error) {
	route := s.aiRoute()
	model := strings.TrimSpace(s.AIModel)
	url := fmt.Sprintf("%s/models/%s:generateContent?key=%s", geminiRoot(route.baseURL), model, strings.TrimSpace(route.apiKey))
	contents := geminiContents(messages)
	tools := geminiToolDefs(runtime.specs)
	last := ""
	for round := 0; round <= mcpMaxToolRounds; round++ {
		body := map[string]any{"contents": contents}
		if system := systemJoin(messages); strings.TrimSpace(system) != "" {
			body["systemInstruction"] = map[string]any{"parts": []map[string]any{{"text": system}}}
		}
		if round < mcpMaxToolRounds {
			body["tools"] = tools
		}
		resp, err := postJSON(httpClient(300*time.Second), url, body, nil)
		if err != nil {
			return "", err
		}
		if resp.StatusCode/100 != 2 {
			detail := readErrBody(resp)
			resp.Body.Close()
			return "", fmt.Errorf("Gemini returned %s: %s", resp.Status, detail)
		}
		var value map[string]any
		decodeErr := json.NewDecoder(resp.Body).Decode(&value)
		resp.Body.Close()
		if decodeErr != nil {
			return "", decodeErr
		}
		candidates := jsonArr(value["candidates"])
		if len(candidates) == 0 {
			return "", fmt.Errorf("The model returned an empty answer")
		}
		content, _ := candidates[0].(map[string]any)
		parts := jsonArr(jsonNav(content, "content", "parts"))
		modelParts := []map[string]any{}
		responseParts := []map[string]any{}
		textParts := []string{}
		for _, rawPart := range parts {
			part, _ := rawPart.(map[string]any)
			if part == nil {
				continue
			}
			if call, ok := part["functionCall"].(map[string]any); ok {
				name := jsonStr(call["name"])
				args := map[string]any{}
				if rawArgs, ok := call["args"].(map[string]any); ok {
					args = rawArgs
				}
				encoded, _ := json.Marshal(args)
				result := runtime.call(name, string(encoded))
				modelParts = append(modelParts, map[string]any{"functionCall": call})
				responseParts = append(responseParts, map[string]any{
					"functionResponse": map[string]any{
						"name":     name,
						"response": map[string]any{"result": result},
					},
				})
				continue
			}
			if text := jsonStr(part["text"]); text != "" {
				textParts = append(textParts, text)
			}
		}
		last = strings.Join(textParts, "")
		if len(responseParts) == 0 || round >= mcpMaxToolRounds {
			if strings.TrimSpace(last) == "" && len(responseParts) > 0 {
				return "", fmt.Errorf("The model requested too many tool calls")
			}
			return last, nil
		}
		contents = append(contents, map[string]any{"role": "model", "parts": modelParts})
		contents = append(contents, map[string]any{"role": "user", "parts": responseParts})
	}
	return last, nil
}

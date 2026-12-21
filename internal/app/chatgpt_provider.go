package app

// ChatGPT provider through the Codex Responses endpoint.

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const chatGPTDefaultModel = "gpt-6.2-sol"

func chatGPTModels() []AiModel {
	return []AiModel{
		{ID: "gpt-6.2-sol", Name: "GPT-6.2 Sol"},
		{ID: "gpt-6.2-astra", Name: "GPT-6.2 Astra"},
		{ID: "gpt-6.1-terra", Name: "GPT-6.1 Terra"},
		{ID: "gpt-6.1-sol", Name: "GPT-6.1 Sol"},
		{ID: "gpt-6-astra", Name: "GPT-6 Astra"},
		{ID: "gpt-6-sol", Name: "GPT-6 Sol"},
		{ID: "gpt-6-luna", Name: "GPT-6 Luna"},
	}
}

func chatGPTEndpoint(base string) string {
	base = strings.TrimSpace(base)
	if base == "" || strings.Contains(base, "api.openai.com") {
		return "https://chatgpt.com/backend-api/codex/responses"
	}
	return base
}

func chatGPTModel(model string) string {
	model = strings.TrimSpace(model)
	if model == "" {
		return chatGPTDefaultModel
	}
	return model
}

// chatGPTInput splits system instructions from Responses input turns.
func chatGPTInput(messages []chatMessage) (string, []map[string]any) {
	instructions := []string{}
	input := []map[string]any{}
	for _, m := range messages {
		if m.role == "system" {
			instructions = append(instructions, m.text)
			continue
		}
		role := "user"
		contentType := "input_text"
		if m.role == "assistant" {
			role = "assistant"
			contentType = "output_text"
		}
		input = append(input, map[string]any{
			"role":    role,
			"content": []map[string]any{{"type": contentType, "text": m.text}},
		})
	}
	if len(input) == 0 {
		input = append(input, map[string]any{
			"role":    "user",
			"content": []map[string]any{{"type": "input_text", "text": "Continue."}},
		})
	}
	return strings.Join(instructions, "\n\n"), input
}

func chatGPTHeaders(tokens chatGPTTokens) map[string]string {
	headers := map[string]string{
		"Authorization":   "Bearer " + tokens.AccessToken,
		"Accept":          "text/event-stream",
		"originator":      "oatara",
		"User-Agent":      "Oatara/" + appVersion,
		"session_id":      newUUIDv4(),
		"Accept-Language": "en-US,en;q=0.9",
	}
	if tokens.AccountID != "" {
		headers["ChatGPT-Account-Id"] = tokens.AccountID
	}
	return headers
}

func chatGPTReasoning(s Settings) map[string]any {
	effort := strings.TrimSpace(s.ThinkingEffort)
	switch effort {
	case "low", "medium", "high":
		return map[string]any{"effort": effort}
	default:
		return nil
	}
}

func chatGPTPost(s Settings, tokens chatGPTTokens, body map[string]any) (*http.Response, error) {
	route := s.aiRoute()
	body["store"] = false
	body["stream"] = true
	resp, err := postJSON(httpClient(180*time.Second), chatGPTEndpoint(route.baseURL), body, chatGPTHeaders(tokens))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode/100 != 2 {
		detail := readErrBody(resp)
		resp.Body.Close()
		return nil, fmt.Errorf("ChatGPT answered HTTP %s: %s", resp.Status, detail)
	}
	return resp, nil
}

func chatGPTMessageText(content any) string {
	var text strings.Builder
	for _, part := range jsonArr(content) {
		obj, _ := part.(map[string]any)
		if obj == nil {
			continue
		}
		text.WriteString(jsonStr(obj["text"]))
	}
	return text.String()
}

// readChatGPTResponse reads SSE deltas plus final text or function calls.
func readChatGPTResponse(body io.Reader, onDelta DeltaSink) (string, []map[string]any, error) {
	scanner := bufio.NewScanner(body)
	scanner.Buffer(make([]byte, 0, 64*1024), 8*1024*1024)
	var deltas strings.Builder
	finalText := ""
	calls := []map[string]any{}
	seenCalls := map[string]bool{}
	addCall := func(item map[string]any) {
		name := jsonStr(item["name"])
		callID := jsonStr(item["call_id"])
		args := jsonStr(item["arguments"])
		if name == "" {
			return
		}
		key := callID + "|" + name + "|" + args
		if seenCalls[key] {
			return
		}
		seenCalls[key] = true
		calls = append(calls, map[string]any{
			"call_id":   callID,
			"name":      name,
			"arguments": args,
		})
	}
	handlePayload := func(payload map[string]any) error {
		switch jsonStr(payload["type"]) {
		case "response.output_text.delta":
			delta := jsonStr(payload["delta"])
			if delta != "" {
				deltas.WriteString(delta)
				if onDelta != nil {
					onDelta(delta)
				}
			}
		case "response.output_item.done":
			item, _ := payload["item"].(map[string]any)
			if item == nil {
				return nil
			}
			switch jsonStr(item["type"]) {
			case "function_call":
				addCall(item)
			case "message":
				if text := chatGPTMessageText(item["content"]); text != "" {
					finalText = text
				}
			}
		case "response.completed", "response.done":
			response, _ := payload["response"].(map[string]any)
			if response != nil {
				if outputText := jsonStr(response["output_text"]); outputText != "" {
					finalText = outputText
				}
				for _, entry := range jsonArr(response["output"]) {
					item, _ := entry.(map[string]any)
					if item == nil {
						continue
					}
					if jsonStr(item["type"]) == "function_call" {
						addCall(item)
						continue
					}
					if text := chatGPTMessageText(item["content"]); text != "" {
						finalText = text
					}
				}
			}
		}
		return nil
	}
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" || payload == "[DONE]" {
			continue
		}
		if payload == "ping" || payload == "heartbeat" || payload == "keep-alive" {
			continue
		}
		var value map[string]any
		if err := json.Unmarshal([]byte(payload), &value); err != nil {
			continue
		}
		if err := handlePayload(value); err != nil {
			return "", nil, err
		}
	}
	if err := scanner.Err(); err != nil {
		return "", nil, err
	}
	text := deltas.String()
	if text == "" {
		text = finalText
	}
	return text, calls, nil
}

// ChatGPTResponsesChat sends one prompt through ChatGPT sign-in.
func ChatGPTResponsesChat(s Settings, messages []chatMessage, onDelta DeltaSink) (string, error) {
	tokens, err := chatGPTTokensForCall()
	if err != nil {
		return "", err
	}
	instructions, input := chatGPTInput(messages)
	body := map[string]any{
		"model":        chatGPTModel(s.AIModel),
		"instructions": instructions,
		"input":        input,
	}
	if reasoning := chatGPTReasoning(s); reasoning != nil {
		body["reasoning"] = reasoning
	}
	resp, err := chatGPTPost(s, tokens, body)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	answer, _, err := readChatGPTResponse(resp.Body, onDelta)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(answer) == "" {
		return "", fmt.Errorf("The model returned an empty answer")
	}
	return answer, nil
}

func chatGPTWithTools(s Settings, messages []chatMessage, runtime *mcpToolRuntime) (string, error) {
	tokens, err := chatGPTTokensForCall()
	if err != nil {
		return "", err
	}
	instructions, input := chatGPTInput(messages)
	tools := responsesToolDefs(runtime.specs)
	last := ""
	for round := 0; round <= mcpMaxToolRounds; round++ {
		body := map[string]any{
			"model":        chatGPTModel(s.AIModel),
			"instructions": instructions,
			"input":        input,
		}
		if reasoning := chatGPTReasoning(s); reasoning != nil {
			body["reasoning"] = reasoning
		}
		if round < mcpMaxToolRounds {
			body["tools"] = tools
		}
		resp, err := chatGPTPost(s, tokens, body)
		if err != nil {
			return "", err
		}
		text, calls, readErr := readChatGPTResponse(resp.Body, nil)
		resp.Body.Close()
		if readErr != nil {
			return "", readErr
		}
		last = text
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
			input = append(input, map[string]any{
				"type":      "function_call",
				"call_id":   callID,
				"name":      name,
				"arguments": args,
			})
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

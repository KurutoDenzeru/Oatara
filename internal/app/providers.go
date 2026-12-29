package app

// AI provider HTTP clients: Ollama, OpenAI-compatible, Responses, Anthropic,
// Gemini, plus SSE streaming. ACP agents run through acp.go.

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type chatMessage struct {
	role string
	text string
}

func messageValues(messages []chatMessage) []map[string]any {
	out := make([]map[string]any, 0, len(messages))
	for _, m := range messages {
		out = append(out, map[string]any{"role": m.role, "content": m.text})
	}
	return out
}

func httpClient(timeout time.Duration) *http.Client {
	return &http.Client{Timeout: timeout}
}

func postJSON(client *http.Client, url string, body any, headers map[string]string) (*http.Response, error) {
	data, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	return client.Do(req)
}

// CheckOllama probes an Ollama server for reachability and model names.
func CheckOllama(baseURL string) OllamaStatus {
	url := strings.TrimSuffix(baseURL, "/") + "/api/tags"
	client := httpClient(4 * time.Second)
	resp, err := client.Get(url)
	if err != nil {
		return OllamaStatus{Reachable: false, Models: []string{}, Detail: fmt.Sprintf("Cannot reach Ollama: %s", err)}
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return OllamaStatus{Reachable: false, Models: []string{}, Detail: fmt.Sprintf("Ollama answered HTTP %s", resp.Status)}
	}
	var tags struct {
		Models []struct {
			Name string `json:"name"`
		} `json:"models"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&tags); err != nil {
		return OllamaStatus{Reachable: false, Models: []string{}, Detail: fmt.Sprintf("Cannot read Ollama reply: %s", err)}
	}
	names := []string{}
	for _, m := range tags.Models {
		names = append(names, m.Name)
	}
	return OllamaStatus{Reachable: true, Models: names, Detail: ""}
}

func detail300(body string) string {
	return takeRunes(body, 300)
}

func readErrBody(resp *http.Response) string {
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	return detail300(string(data))
}

func ensureSuccess(resp *http.Response, who string) error {
	if resp.StatusCode/100 == 2 {
		return nil
	}
	detail := readErrBody(resp)
	resp.Body.Close()
	return fmt.Errorf("%s answered HTTP %s: %s", who, resp.Status, detail)
}

// OllamaChat sends one prompt to a local Ollama server.
func OllamaChat(baseURL, model string, messages []chatMessage, jsonMode bool) (string, error) {
	body := map[string]any{
		"model":    model,
		"stream":   false,
		"options":  map[string]any{"temperature": 0.2},
		"messages": messageValues(messages),
	}
	if jsonMode {
		body["format"] = "json"
	}
	url := strings.TrimSuffix(baseURL, "/") + "/api/chat"
	resp, err := postJSON(httpClient(600*time.Second), url, body, nil)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return "", fmt.Errorf("Ollama answered HTTP %s: %s", resp.Status, readErrBody(resp))
	}
	var chat struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&chat); err != nil {
		return "", err
	}
	return chat.Message.Content, nil
}

// OpenAICompatible calls any OpenAI-compatible chat completions endpoint.
func OpenAICompatible(base, key, model string, messages []chatMessage) (string, error) {
	base = strings.Trim(strings.TrimSpace(base), "/")
	if base == "" {
		return "", fmt.Errorf("Set an API base URL first")
	}
	url := base
	if !strings.HasSuffix(base, "/chat/completions") {
		url = base + "/chat/completions"
	}
	body := map[string]any{
		"model":       strings.TrimSpace(model),
		"stream":      false,
		"temperature": 0.2,
		"messages":    messageValues(messages),
	}
	headers := map[string]string{}
	if strings.TrimSpace(key) != "" {
		headers["Authorization"] = "Bearer " + strings.TrimSpace(key)
	}
	resp, err := postJSON(httpClient(300*time.Second), url, body, headers)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return "", fmt.Errorf("AI endpoint answered HTTP %s: %s", resp.Status, readErrBody(resp))
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return "", err
	}
	content := ""
	if len(parsed.Choices) > 0 {
		content = parsed.Choices[0].Message.Content
	}
	if strings.TrimSpace(content) == "" {
		return "", fmt.Errorf("The model returned an empty answer")
	}
	return content, nil
}

func jsonNav(value any, path ...string) any {
	current := value
	for _, key := range path {
		obj, ok := current.(map[string]any)
		if !ok {
			return nil
		}
		current = obj[key]
	}
	return current
}

func jsonStr(value any) string {
	if s, ok := value.(string); ok {
		return s
	}
	return ""
}

func jsonArr(value any) []any {
	if arr, ok := value.([]any); ok {
		return arr
	}
	return nil
}

func responsesInput(messages []chatMessage) []map[string]any {
	out := make([]map[string]any, 0, len(messages))
	for _, m := range messages {
		role := "user"
		if m.role == "system" {
			role = "system"
		}
		out = append(out, map[string]any{
			"role":    role,
			"content": []map[string]any{{"type": "input_text", "text": m.text}},
		})
	}
	return out
}

func responsesURL(base string) (string, error) {
	base = strings.TrimSuffix(strings.TrimSpace(base), "/")
	if base == "" {
		return "", fmt.Errorf("Set an API base URL first")
	}
	if strings.HasSuffix(base, "/responses") {
		return base, nil
	}
	if strings.HasSuffix(base, "/v1") {
		return base + "/responses", nil
	}
	return base + "/v1/responses", nil
}

func responsesHeaders(key string) map[string]string {
	headers := map[string]string{}
	if strings.TrimSpace(key) != "" {
		headers["Authorization"] = "Bearer " + strings.TrimSpace(key)
	}
	return headers
}

// ResponsesChat calls the OpenAI Responses API.
func ResponsesChat(s Settings, messages []chatMessage) (string, error) {
	route := s.aiRoute()
	url, err := responsesURL(route.baseURL)
	if err != nil {
		return "", err
	}
	body := map[string]any{"model": strings.TrimSpace(s.AIModel), "input": responsesInput(messages)}
	resp, err := postJSON(httpClient(300*time.Second), url, body, responsesHeaders(route.apiKey))
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return "", fmt.Errorf("Responses API returned %s: %s", resp.Status, readErrBody(resp))
	}
	var value map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&value); err != nil {
		return "", err
	}
	var text strings.Builder
	for _, item := range jsonArr(jsonNav(value, "output")) {
		for _, part := range jsonArr(jsonNav(item, "content")) {
			text.WriteString(jsonStr(jsonNav(part, "text")))
		}
	}
	if strings.TrimSpace(text.String()) == "" {
		return "", fmt.Errorf("The model returned an empty answer")
	}
	return text.String(), nil
}

func responsesDelta(value any) *string {
	obj, ok := value.(map[string]any)
	if !ok {
		return nil
	}
	if obj["type"] != "response.output_text.delta" {
		return nil
	}
	delta, ok := obj["delta"].(string)
	if !ok {
		return nil
	}
	return &delta
}

func responsesChatStream(s Settings, messages []chatMessage, onDelta DeltaSink) (string, error) {
	route := s.aiRoute()
	url, err := responsesURL(route.baseURL)
	if err != nil {
		return "", err
	}
	body := map[string]any{"model": strings.TrimSpace(s.AIModel), "input": responsesInput(messages), "stream": true}
	resp, err := postJSON(httpClient(300*time.Second), url, body, responsesHeaders(route.apiKey))
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if err := ensureSuccess(resp, "Responses API"); err != nil {
		return "", err
	}
	answer, err := readSSE(resp.Body, responsesDelta, onDelta)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(answer) == "" {
		return "", fmt.Errorf("The model returned an empty answer")
	}
	return answer, nil
}

func anthropicURL(base string) string {
	base = strings.TrimSuffix(strings.TrimSpace(base), "/")
	if base == "" || strings.Contains(base, "openai.com") {
		return "https://api.anthropic.com/v1/messages"
	}
	if strings.HasSuffix(base, "/messages") {
		return base
	}
	return base + "/v1/messages"
}

func systemJoin(messages []chatMessage) string {
	parts := []string{}
	for _, m := range messages {
		if m.role == "system" {
			parts = append(parts, m.text)
		}
	}
	return strings.Join(parts, "\n\n")
}

// AnthropicChat calls the Anthropic Messages API.
func AnthropicChat(s Settings, messages []chatMessage) (string, error) {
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
	body := map[string]any{
		"model":      strings.TrimSpace(s.AIModel),
		"max_tokens": 4096,
		"system":     systemJoin(messages),
		"messages":   turns,
	}
	headers := map[string]string{
		"x-api-key":         strings.TrimSpace(route.apiKey),
		"anthropic-version": "2023-06-01",
	}
	resp, err := postJSON(httpClient(300*time.Second), anthropicURL(route.baseURL), body, headers)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return "", fmt.Errorf("Anthropic returned %s: %s", resp.Status, readErrBody(resp))
	}
	var value map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&value); err != nil {
		return "", err
	}
	var text strings.Builder
	for _, part := range jsonArr(value["content"]) {
		text.WriteString(jsonStr(jsonNav(part, "text")))
	}
	if strings.TrimSpace(text.String()) == "" {
		return "", fmt.Errorf("The model returned an empty answer")
	}
	return text.String(), nil
}

func geminiRoot(base string) string {
	base = strings.TrimSuffix(strings.TrimSpace(base), "/")
	if base == "" || strings.Contains(base, "openai.com") {
		return "https://generativelanguage.googleapis.com/v1beta"
	}
	return base
}

func geminiContents(messages []chatMessage) []map[string]any {
	out := []map[string]any{}
	for _, m := range messages {
		if m.role == "system" {
			continue
		}
		role := "user"
		if m.role == "assistant" {
			role = "model"
		}
		out = append(out, map[string]any{
			"role":  role,
			"parts": []map[string]any{{"text": m.text}},
		})
	}
	return out
}

// GeminiChat calls the Google Gemini generateContent API.
func GeminiChat(s Settings, messages []chatMessage) (string, error) {
	route := s.aiRoute()
	model := strings.TrimSpace(s.AIModel)
	url := fmt.Sprintf("%s/models/%s:generateContent?key=%s", geminiRoot(route.baseURL), model, strings.TrimSpace(route.apiKey))
	body := map[string]any{"contents": geminiContents(messages)}
	if system := systemJoin(messages); strings.TrimSpace(system) != "" {
		body["systemInstruction"] = map[string]any{"parts": []map[string]any{{"text": system}}}
	}
	resp, err := postJSON(httpClient(300*time.Second), url, body, nil)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return "", fmt.Errorf("Gemini returned %s: %s", resp.Status, readErrBody(resp))
	}
	var value map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&value); err != nil {
		return "", err
	}
	var text strings.Builder
	if candidates := jsonArr(value["candidates"]); len(candidates) > 0 {
		for _, part := range jsonArr(jsonNav(candidates[0], "content", "parts")) {
			text.WriteString(jsonStr(jsonNav(part, "text")))
		}
	}
	if strings.TrimSpace(text.String()) == "" {
		return "", fmt.Errorf("The model returned an empty answer")
	}
	return text.String(), nil
}

// complete sends one prompt to the configured backend.
func complete(s Settings, messages []chatMessage) (string, error) {
	route := s.aiRoute()
	switch route.shape {
	case "ollama":
		return OllamaChat(route.baseURL, s.AIModel, messages, false)
	case "openai":
		return OpenAICompatible(route.baseURL, route.apiKey, s.AIModel, messages)
	case "openaiResponses":
		return ResponsesChat(s, messages)
	case "anthropic":
		return AnthropicChat(s, messages)
	case "chatgpt":
		return ChatGPTResponsesChat(s, messages, nil)
	case "gemini":
		return GeminiChat(s, messages)
	case "acp":
		if route.agentCommand == "" {
			return "", fmt.Errorf("Configure an ACP agent in Settings.")
		}
		system, body := SystemAndBody(messages)
		return AcpPrompt(route.agentCommand, AcpWorkdir(), system, body, optionalField(s.AIModel), optionalField(s.ThinkingEffort), route.agentEnv...)
	default:
		return OpenAICompatible(route.baseURL, route.apiKey, s.AIModel, messages)
	}
}

func optionalField(value string) *string {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	return &value
}

func notesCompletion(s Settings, messages []chatMessage, jsonMode bool) (string, error) {
	route := s.aiRoute()
	if route.shape == "ollama" {
		return OllamaChat(route.baseURL, s.AIModel, messages, jsonMode)
	}
	return complete(s, messages)
}

func notesCompletionStream(s Settings, messages []chatMessage, onDelta DeltaSink) (string, error) {
	if len(messages) == 2 && messages[0].role == "system" && messages[1].role == "user" {
		return AskStream(s, messages[0].text, nil, messages[1].text, onDelta, nil)
	}
	return notesCompletion(s, messages, false)
}

// readSSE walks a server-sent event body, calling pick for each JSON payload.
func readSSE(body io.Reader, pick func(any) *string, onDelta DeltaSink) (string, error) {
	var answer strings.Builder
	reader := bufio.NewReader(body)
	for {
		line, err := reader.ReadString('\n')
		line = strings.TrimSuffix(line, "\n")
		line = strings.TrimSuffix(line, "\r")
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "data:") {
			payload := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
			payload = strings.TrimSpace(payload)
			if payload != "" && payload != "[DONE]" {
				var value any
				if jsonErr := json.Unmarshal([]byte(payload), &value); jsonErr == nil {
					if text := pick(value); text != nil {
						answer.WriteString(*text)
						if onDelta != nil {
							onDelta(*text)
						}
					}
				}
			}
		}
		if err != nil {
			if err == io.EOF {
				break
			}
			return answer.String(), err
		}
	}
	return answer.String(), nil
}

func pickOllama(value any) *string {
	text := jsonStr(jsonNav(value, "message", "content"))
	if text == "" {
		return nil
	}
	return &text
}

func pickOpenAI(value any) *string {
	choices := jsonArr(jsonNav(value, "choices"))
	if len(choices) == 0 {
		return nil
	}
	textPtr := jsonNav(choices[0], "delta", "content")
	if text, ok := textPtr.(string); ok {
		return &text
	}
	return nil
}

func pickAnthropic(value any) *string {
	obj, ok := value.(map[string]any)
	if !ok || obj["type"] != "content_block_delta" {
		return nil
	}
	text := jsonStr(jsonNav(value, "delta", "text"))
	if text == "" {
		return nil
	}
	return &text
}

func pickGemini(value any) *string {
	candidates := jsonArr(jsonNav(value, "candidates"))
	if len(candidates) == 0 {
		return nil
	}
	parts := jsonArr(jsonNav(candidates[0], "content", "parts"))
	if len(parts) == 0 {
		return nil
	}
	text := jsonStr(jsonNav(parts[0], "text"))
	if text == "" {
		return nil
	}
	return &text
}

func streamAnswer(s Settings, messages []chatMessage, onDelta DeltaSink, onTrace *TraceSink) (string, error) {
	route := s.aiRoute()
	switch route.shape {
	case "ollama":
		body := map[string]any{
			"model":    s.AIModel,
			"stream":   true,
			"options":  map[string]any{"temperature": 0.2},
			"messages": messageValues(messages),
		}
		url := strings.TrimSuffix(route.baseURL, "/") + "/api/chat"
		resp, err := postJSON(httpClient(600*time.Second), url, body, nil)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		if err := ensureSuccess(resp, "Ollama"); err != nil {
			return "", err
		}
		return readSSE(resp.Body, pickOllama, onDelta)
	case "openai":
		base, key, model := route.baseURL, route.apiKey, s.AIModel
		base = strings.TrimSuffix(strings.TrimSpace(base), "/")
		if base == "" {
			return "", fmt.Errorf("Set an API base URL first")
		}
		url := base
		if !strings.HasSuffix(base, "/chat/completions") {
			url = base + "/chat/completions"
		}
		body := map[string]any{
			"model":       strings.TrimSpace(model),
			"stream":      true,
			"temperature": 0.2,
			"messages":    messageValues(messages),
		}
		headers := map[string]string{}
		if strings.TrimSpace(key) != "" {
			headers["Authorization"] = "Bearer " + strings.TrimSpace(key)
		}
		resp, err := postJSON(httpClient(300*time.Second), url, body, headers)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		if err := ensureSuccess(resp, "AI endpoint"); err != nil {
			return "", err
		}
		return readSSE(resp.Body, pickOpenAI, onDelta)
	case "anthropic":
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
		body := map[string]any{
			"model":      strings.TrimSpace(s.AIModel),
			"max_tokens": 4096,
			"stream":     true,
			"system":     systemJoin(messages),
			"messages":   turns,
		}
		headers := map[string]string{
			"x-api-key":         strings.TrimSpace(route.apiKey),
			"anthropic-version": "2023-06-01",
		}
		resp, err := postJSON(httpClient(300*time.Second), anthropicURL(route.baseURL), body, headers)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		if err := ensureSuccess(resp, "Anthropic"); err != nil {
			return "", err
		}
		return readSSE(resp.Body, pickAnthropic, onDelta)
	case "chatgpt":
		return ChatGPTResponsesChat(s, messages, onDelta)
	case "gemini":
		model := strings.TrimSpace(s.AIModel)
		url := fmt.Sprintf("%s/models/%s:streamGenerateContent?alt=sse&key=%s", geminiRoot(route.baseURL), model, strings.TrimSpace(route.apiKey))
		body := map[string]any{"contents": geminiContents(messages)}
		if system := systemJoin(messages); strings.TrimSpace(system) != "" {
			body["systemInstruction"] = map[string]any{"parts": []map[string]any{{"text": system}}}
		}
		resp, err := postJSON(httpClient(300*time.Second), url, body, nil)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		if err := ensureSuccess(resp, "Gemini"); err != nil {
			return "", err
		}
		return readSSE(resp.Body, pickGemini, onDelta)
	case "openaiResponses":
		return responsesChatStream(s, messages, onDelta)
	case "acp":
		if route.agentCommand == "" {
			return "", fmt.Errorf("Configure an ACP agent in Settings.")
		}
		system, body := SystemAndBody(messages)
		var trace TraceSink
		if onTrace != nil {
			trace = *onTrace
		}
		return AcpPromptStream(route.agentCommand, AcpWorkdir(), system, body, optionalField(s.AIModel), optionalField(s.ThinkingEffort), onDelta, trace, route.agentEnv...)
	default:
		return "", fmt.Errorf("Unknown AI provider: %s", route.shape)
	}
}

// AiModel is one model the configured provider offers.
type AiModel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// AiCatalog holds models and reasoning levels for the picker.
type AiCatalog struct {
	Models        []AcpModel `json:"models"`
	Efforts       []string   `json:"efforts"`
	CurrentEffort string     `json:"currentEffort"`
}

// Catalog returns models and reasoning levels for the picker. The ACP
// branch reads one agent session and falls back to an empty catalog.
func Catalog(s Settings) AiCatalog {
	route := s.aiRoute()
	if route.shape == "acp" {
		if route.agentCommand == "" {
			return AiCatalog{Models: []AcpModel{}, Efforts: []string{}, CurrentEffort: ""}
		}
		catalog, err := AcpCatalogFull(route.agentCommand, AcpWorkdir(), route.agentEnv...)
		if err != nil {
			return AiCatalog{Models: []AcpModel{}, Efforts: []string{}, CurrentEffort: ""}
		}
		return catalog
	}
	models := []AcpModel{}
	for _, model := range Models(s) {
		models = append(models, AcpModel{ID: model.ID, Name: model.Name})
	}
	return AiCatalog{
		Models:        models,
		Efforts:       []string{"low", "medium", "high"},
		CurrentEffort: s.ThinkingEffort,
	}
}

// Models lists model names the configured provider offers. Every failure
// returns an empty list. An empty list means keep the current model.
func Models(s Settings) []AiModel {
	route := s.aiRoute()
	client := httpClient(4 * time.Second)
	base := strings.TrimSuffix(strings.TrimSpace(route.baseURL), "/")
	key := strings.TrimSpace(route.apiKey)

	var url string
	headers := map[string]string{}
	switch route.shape {
	case "ollama":
		status := CheckOllama(route.baseURL)
		out := []AiModel{}
		for _, name := range status.Models {
			out = append(out, AiModel{ID: name, Name: name})
		}
		return out
	case "acp":
		if route.agentCommand == "" {
			return []AiModel{}
		}
		models, err := AcpModels(route.agentCommand, AcpWorkdir(), route.agentEnv...)
		if err != nil {
			return []AiModel{}
		}
		out := []AiModel{}
		for _, model := range models {
			out = append(out, AiModel{ID: model.ID, Name: model.Name})
		}
		return out
	case "chatgpt":
		return chatGPTModels()
	case "openai", "openaiResponses":
		root := strings.TrimSuffix(base, "/chat/completions")
		root = strings.TrimSuffix(root, "/responses")
		if root == "" {
			root = "https://api.openai.com/v1"
		}
		url = root + "/models"
		if key != "" {
			headers["Authorization"] = "Bearer " + key
		}
	case "anthropic":
		root := base
		if root == "" || strings.Contains(root, "openai.com") {
			root = "https://api.anthropic.com"
		} else {
			root = strings.TrimSuffix(root, "/v1/messages")
		}
		url = root + "/v1/models"
		headers["anthropic-version"] = "2023-06-01"
		headers["x-api-key"] = key
	case "gemini":
		root := base
		if root == "" || strings.Contains(root, "openai.com") {
			root = "https://generativelanguage.googleapis.com/v1beta"
		}
		url = fmt.Sprintf("%s/models?key=%s", root, key)
	default:
		return []AiModel{}
	}

	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return []AiModel{}
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := client.Do(req)
	if err != nil {
		return []AiModel{}
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return []AiModel{}
	}
	var value any
	if err := json.NewDecoder(resp.Body).Decode(&value); err != nil {
		return []AiModel{}
	}
	out := []AiModel{}
	for _, name := range parseModelNames(value) {
		out = append(out, AiModel{ID: name, Name: name})
	}
	return out
}

// parseModelNames reads model names from either response shape.
func parseModelNames(value any) []string {
	entries := jsonArr(jsonNav(value, "data"))
	if entries == nil {
		entries = jsonArr(jsonNav(value, "models"))
	}
	names := []string{}
	for _, entry := range entries {
		name := jsonStr(jsonNav(entry, "id"))
		if name == "" {
			name = jsonStr(jsonNav(entry, "name"))
		}
		if name != "" {
			names = append(names, strings.TrimPrefix(name, "models/"))
		}
	}
	sort.Strings(names)
	deduped := names[:0]
	for i, name := range names {
		if i == 0 || name != names[i-1] {
			deduped = append(deduped, name)
		}
	}
	return deduped
}

// ProviderTest is a one-prompt connectivity check for the AI settings.
func ProviderTest(s Settings) (string, error) {
	messages := []chatMessage{
		{"system", "You are a connectivity test. Reply with exactly: OK"},
		{"user", "Reply with exactly: OK"},
	}
	answer, err := complete(s, messages)
	if err != nil {
		return "", err
	}
	answer = strings.TrimSpace(answer)
	if answer == "" {
		return "", fmt.Errorf("The model returned an empty answer")
	}
	return takeRunes(answer, 200), nil
}

// SystemAndBody flattens messages for ACP, which has no system channel.
func SystemAndBody(messages []chatMessage) (string, string) {
	systemParts := []string{}
	var body strings.Builder
	for _, m := range messages {
		switch m.role {
		case "system":
			systemParts = append(systemParts, m.text)
		case "assistant":
			body.WriteString("\nAssistant: " + m.text)
		default:
			body.WriteString("\nUser: " + m.text)
		}
	}
	return strings.Join(systemParts, "\n"), body.String()
}

// AcpWorkdir returns an Oatara-owned directory for ACP sessions. It never
// uses the repository or the user's current working directory.
func AcpWorkdir() string {
	dir := filepath.Join(DataDir(), "agent", "workdir")
	if err := os.MkdirAll(dir, 0o700); err == nil {
		return dir
	}
	dir = filepath.Join(os.TempDir(), "oatara-agent-workdir")
	_ = os.MkdirAll(dir, 0o700)
	return dir
}

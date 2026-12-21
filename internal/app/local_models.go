package app

// Local generation models through the local Ollama runtime.

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// OllamaPullCmd downloads one local model through the running Ollama server
// and returns the refreshed model list.
func (s *AppState) OllamaPullCmd(model string) (OllamaStatus, error) {
	model = strings.TrimSpace(model)
	if model == "" {
		return OllamaStatus{}, fmt.Errorf("Choose a local model first.")
	}
	settings := s.currentSettings()
	route := settings.aiRoute()
	target := defaultProviderBaseURL("ollama")
	if route.shape == "ollama" && strings.TrimSpace(route.baseURL) != "" {
		target = route.baseURL
	}
	target = strings.TrimSuffix(strings.TrimSpace(target), "/")
	body := map[string]any{"model": model, "name": model, "stream": false}
	resp, err := postJSON(httpClient(30*time.Minute), target+"/api/pull", body, nil)
	if err != nil {
		return OllamaStatus{}, fmt.Errorf("Cannot reach Ollama: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return OllamaStatus{}, fmt.Errorf("Ollama answered HTTP %s: %s", resp.Status, readErrBody(resp))
	}
	var reply struct {
		Status string `json:"status"`
		Error  string `json:"error"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&reply); err != nil {
		return OllamaStatus{}, fmt.Errorf("Could not read the Ollama reply: %w", err)
	}
	if reply.Error != "" {
		return OllamaStatus{}, fmt.Errorf("%s", reply.Error)
	}
	return CheckOllama(target), nil
}

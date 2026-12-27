package app

// Active provider routing. ACP mode uses ActiveAgentID; API mode uses the
// selected CustomProvider entry.

type aiRoute struct {
	shape        string
	baseURL      string
	apiKey       string
	agentCommand string
	agentEnv     []string
}

func (s Settings) activeCustomProvider() *CustomProvider {
	if s.ActiveCustomProviderID == nil {
		return nil
	}
	for i := range s.CustomProviders {
		if s.CustomProviders[i].ID == *s.ActiveCustomProviderID {
			return &s.CustomProviders[i]
		}
	}
	return nil
}

func (s Settings) aiRoute() aiRoute {
	if id := s.ActiveAgentID; id != "" {
		return aiRoute{
			shape:        "acp",
			agentCommand: s.acpAgentCommandLine(id),
			agentEnv:     s.acpAgentEnv(id),
		}
	}
	if entry := s.activeCustomProvider(); entry != nil {
		shape := entry.Shape
		if shape == "" || shape == "lmStudio" {
			shape = "openai"
		}
		return aiRoute{shape: shape, baseURL: entry.BaseURL, apiKey: entry.APIKey}
	}
	return aiRoute{shape: "openai", baseURL: "https://api.openai.com/v1"}
}

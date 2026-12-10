package main

// Legacy fields synced from the active custom provider, for routing.
// Port of Settings::effective_settings in src-tauri/src/settings.rs.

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

// Effective returns the settings copy with legacy AI fields synced from the
// active custom provider. ACP routing never rewrites to an HTTP shape.
func (s Settings) Effective() Settings {
	effective := s
	if s.AIProvider == "acp" {
		return effective
	}
	if entry := s.activeCustomProvider(); entry != nil {
		effective.AIProvider = entry.Shape
		effective.AIBaseURL = entry.BaseURL
		effective.AIAPIKey = entry.APIKey
	} else if s.AIProvider == "lmStudio" {
		effective.AIProvider = "openai"
		effective.AIBaseURL = s.LMStudioURL
		effective.AIAPIKey = ""
	}
	return effective
}

package app

// Chat settings control: deterministic typed commands that change app
// settings with verification. The model never writes settings directly.

import (
	"fmt"
	"strings"
)

// ChatSettingApply applies one "key=value" chat command to a small safe
// subset of settings. Unknown keys and invalid values fail with a message.
func (s *AppState) ChatSettingApply(command string) (string, error) {
	text := strings.TrimSpace(command)
	text = strings.TrimPrefix(text, "/settings")
	text = strings.TrimPrefix(text, "settings")
	text = strings.TrimSpace(text)
	key, value, ok := strings.Cut(text, "=")
	if !ok {
		return "", fmt.Errorf("Use the form key=value, for example chatWidth=wide.")
	}
	key = strings.ToLower(strings.TrimSpace(key))
	value = strings.TrimSpace(value)
	switch key {
	case "chatwidth":
		switch value {
		case "narrow", "wide":
		default:
			return "", fmt.Errorf("chatWidth accepts narrow or wide.")
		}
		s.mutSettings(func(s *Settings) { s.ChatWidth = value })
	case "chatprivatemode":
		switch strings.ToLower(value) {
		case "on", "true", "yes":
			s.mutSettings(func(s *Settings) { s.ChatPrivateMode = true })
		case "off", "false", "no":
			s.mutSettings(func(s *Settings) { s.ChatPrivateMode = false })
		default:
			return "", fmt.Errorf("chatPrivateMode accepts on or off.")
		}
	case "summarylanguage":
		switch value {
		case "auto", "en", "es", "pt", "fr", "de", "it", "ja", "ko", "zh", "hi", "ru", "uk", "tr", "ar", "pl", "nl", "vi", "id", "tl", "bn", "fa", "he", "ur":
		default:
			return "", fmt.Errorf("summaryLanguage does not accept %q.", value)
		}
		s.mutSettings(func(s *Settings) { s.SummaryLanguage = value })
	case "thinkingeffort":
		switch value {
		case "low", "medium", "high", "max":
		default:
			return "", fmt.Errorf("thinkingEffort accepts low, medium, high, or max.")
		}
		s.mutSettings(func(s *Settings) { s.ThinkingEffort = value })
	default:
		return "", fmt.Errorf("Unknown setting %q. Try chatWidth, chatPrivateMode, summaryLanguage, or thinkingEffort.", key)
	}
	current := s.currentSettings()
	s.emit("settings:changed", masked(current))
	return fmt.Sprintf("%s is now %s.", key, describeSetting(key, current)), nil
}

func describeSetting(key string, s Settings) string {
	switch strings.ToLower(key) {
	case "chatwidth":
		return s.ChatWidth
	case "chatprivatemode":
		if s.ChatPrivateMode {
			return "on"
		}
		return "off"
	case "summarylanguage":
		return s.SummaryLanguage
	case "thinkingeffort":
		return s.ThinkingEffort
	default:
		return ""
	}
}

// ChatSettingCmd is the webview-facing form.
func (s *AppState) ChatSettingCmd(command string) (string, error) {
	return s.ChatSettingApply(command)
}

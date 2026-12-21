package app

// Per-app dictation formatting and dictionary correction hints.

import (
	"fmt"
	"strings"
	"unicode"

	"com.oatara.app/internal/osintegrate"
)

// ApplyAppFormatting applies the first matching app rule to a transcript.
func ApplyAppFormatting(text string, focus osintegrate.FocusContext, rules []DictationAppFormat) string {
	if strings.TrimSpace(text) == "" || focus.Empty() {
		return text
	}
	style := ""
	for _, rule := range rules {
		app := strings.TrimSpace(rule.App)
		if app == "" {
			continue
		}
		if strings.EqualFold(app, focus.App) || (focus.BundleID != "" && strings.EqualFold(app, focus.BundleID)) {
			style = strings.ToLower(strings.TrimSpace(rule.Style))
			break
		}
	}
	switch style {
	case "lower":
		return strings.ToLower(text)
	case "upper":
		return strings.ToUpper(text)
	case "sentence":
		text = capitalizeSentence(text)
		if !strings.ContainsAny(text, ".?!") {
			text += "."
		}
		return text
	default:
		return text
	}
}

func capitalizeSentence(text string) string {
	runes := []rune(text)
	for i, r := range runes {
		if unicode.IsLetter(r) {
			runes[i] = unicode.ToUpper(r)
			break
		}
	}
	return string(runes)
}

// DictationCorrectionHints returns short descriptions of applied dictionary
// and snippet replacements from the raw transcript.
func DictationCorrectionHints(raw string, settings Settings) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	hints := make([]string, 0, 3)
	for _, term := range settings.Jargon {
		wrong, right := splitJargonTerm(term)
		if wrong == "" || right == "" || strings.EqualFold(wrong, right) {
			continue
		}
		if replaceFold(raw, wrong, right) != raw {
			hints = append(hints, fmt.Sprintf("%s → %s", wrong, right))
			if len(hints) == 3 {
				return hints
			}
		}
	}
	for _, snippet := range settings.DictationSnippets {
		trigger := strings.TrimSpace(snippet.Trigger)
		if trigger == "" || snippet.Expansion == "" {
			continue
		}
		if !strings.EqualFold(trigger, snippet.Expansion) && replaceFold(raw, trigger, snippet.Expansion) != raw {
			hints = append(hints, fmt.Sprintf("%s → %s", trigger, snippet.Expansion))
			if len(hints) == 3 {
				return hints
			}
		}
	}
	return hints
}

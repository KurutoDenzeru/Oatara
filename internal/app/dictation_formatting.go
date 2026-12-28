package app

// Ordered dictation output steps and script trust.

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"
	"unicode"

	"com.oatara.app/internal/osintegrate"
)

// ApplyAppFormatting applies matching casing rules in order. Scripts are
// skipped because no trust map is supplied.
func ApplyAppFormatting(text string, focus osintegrate.FocusContext, rules []DictationAppFormat) string {
	return applyAppFormatting(text, focus, rules, nil)
}

// ApplyDictationOutput runs matching output steps in order, including
// scripts whose content hash is approved.
func ApplyDictationOutput(text string, focus osintegrate.FocusContext, settings Settings) string {
	return applyAppFormatting(text, focus, settings.DictationAppFormats, settings.DictationScriptTrust)
}

func applyAppFormatting(text string, focus osintegrate.FocusContext, rules []DictationAppFormat, trust map[string]string) string {
	if strings.TrimSpace(text) == "" || focus.Empty() {
		return text
	}
	for _, rule := range rules {
		app := strings.TrimSpace(rule.App)
		if app == "" {
			continue
		}
		if !strings.EqualFold(app, focus.App) && (focus.BundleID == "" || !strings.EqualFold(app, focus.BundleID)) {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(rule.Style)) {
		case "lower":
			text = strings.ToLower(text)
		case "upper":
			text = strings.ToUpper(text)
		case "sentence":
			text = capitalizeSentence(text)
			if !strings.ContainsAny(text, ".?!") {
				text += "."
			}
		case "script":
			text = runTrustedDictationScript(rule.Script, text, trust)
		}
	}
	return text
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

// HashDictationScript returns the SHA-256 of a script file used as the trust
// value. Any edit to the file invalidates the approval.
func HashDictationScript(path string) (string, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return "", fmt.Errorf("script path is empty")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:]), nil
}

// HashDictationScriptCmd hashes one user script for the settings UI.
func (s *AppState) HashDictationScriptCmd(path string) (string, error) {
	return HashDictationScript(path)
}

func runTrustedDictationScript(path, text string, trust map[string]string) string {
	path = strings.TrimSpace(path)
	if path == "" || len(trust) == 0 {
		return text
	}
	hash, err := HashDictationScript(path)
	if err != nil || trust[path] != hash {
		return text
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path)
	cmd.Stdin = strings.NewReader(text)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return text
	}
	result := strings.TrimSpace(stdout.String())
	if result == "" {
		return text
	}
	return result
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

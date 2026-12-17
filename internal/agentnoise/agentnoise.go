// Package agentnoise strips CLI, plugin, MCP, and proxy status text that ACP
// agents can prepend to their answers. Matching stays narrow: known machine
// phrases only, so meeting content is left intact.
package agentnoise

import (
	"regexp"
	"strings"
)

var markers = []string{
	"ponytail loaded",
	"plugin loaded",
	"plugin error",
	"plugin failed",
	"loaded plugin",
	"litemcp servers need attention",
	"mcp servers need attention",
	"mcp server needs attention",
	"mcp servers need sign-in",
	"mcp server needs sign-in",
	"mcp error:",
	"mcp server error:",
	"mcp failed:",
	"run /mcp to fix",
	"run /mcp",
	"needs sign-in",
	"needs login",
	"headroom is on",
	"headroom:",
	"omp still has headroom",
	"headroom proxy routes",
	"restore those routes",
	"proxy not started",
	"does not route through",
	"route unknown",
	"settings name no default provider",
	"tersio install",
	"--headroom-default",
	"acp agent failed",
	"agent client protocol",
	"route it with:",
}

var loadedPrefix = regexp.MustCompile(`(?im)^\s*[a-z0-9_.-]+\s+loaded:\s*`)

// Strip removes known machine status text from one block, keeping other text.
func Strip(text string) string {
	if text == "" {
		return text
	}
	clean := loadedPrefix.ReplaceAllString(text, "")
	for {
		lower := strings.ToLower(clean)
		idx := -1
		for _, marker := range markers {
			if at := strings.Index(lower, marker); at >= 0 && (idx < 0 || at < idx) {
				idx = at
			}
		}
		if idx < 0 {
			break
		}
		lineStart := strings.LastIndex(clean[:idx], "\n") + 1
		if statusPrefix(clean[lineStart:idx]) {
			idx = lineStart
		}
		end := noiseEnd(clean, idx)
		if end <= idx {
			end = idx + 1
		}
		clean = clean[:idx] + clean[end:]
	}
	return clean
}

// statusPrefix reports whether text before a noise marker is just a short
// status label such as "radius:" that belongs to the same noise line.
func statusPrefix(text string) bool {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return true
	}
	if len(trimmed) > 32 || strings.ContainsAny(trimmed, " \t") {
		return false
	}
	return strings.HasSuffix(trimmed, ":")
}

// Summary cleans one summary field and collapses whitespace.
func Summary(text string) string {
	return strings.Join(strings.Fields(Strip(strings.TrimSpace(text))), " ")
}

// Enhanced cleans Markdown lines from an enhanced note, dropping lines that
// held only machine status text.
func Enhanced(text string) string {
	lines := strings.Split(text, "\n")
	kept := lines[:0]
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "#") {
			kept = append(kept, trimmed)
			continue
		}
		cleaned := strings.TrimSpace(Strip(line))
		if cleaned != "" {
			kept = append(kept, cleaned)
		}
	}
	return strings.TrimSpace(strings.Join(kept, "\n"))
}

// noiseEnd finds where a noise span stops. It keeps going through concatenated
// noise sentences, including ones with no space after the period, and stops at
// a newline, Markdown heading, or real sentence.
func noiseEnd(text string, start int) int {
	for i := start; i < len(text); i++ {
		switch text[i] {
		case '\n':
			return i
		case '#':
			if isHeadingAt(text, i) {
				return i
			}
		case '.', '!', '?':
			j := i + 1
			spaced := false
			for j < len(text) && (text[j] == ' ' || text[j] == '\t' || text[j] == '\r') {
				spaced = true
				j++
			}
			if j >= len(text) {
				return j
			}
			if text[j] == '\n' || isHeadingAt(text, j) {
				return j
			}
			if nextSentenceHasNoise(text[j:]) {
				i = j - 1
				continue
			}
			if spaced || isUpperOrDigit(text[j]) {
				return j
			}
		}
	}
	return len(text)
}

func nextSentenceHasNoise(text string) bool {
	end := len(text)
	for i := 0; i < len(text); i++ {
		if text[i] == '\n' || text[i] == '#' && isHeadingAt(text, i) {
			end = i
			break
		}
		if text[i] == '.' || text[i] == '!' || text[i] == '?' {
			end = i
			break
		}
	}
	lower := strings.ToLower(text[:end])
	for _, marker := range markers {
		if strings.Contains(lower, marker) {
			return true
		}
	}
	return false
}

func isHeadingAt(text string, index int) bool {
	if index < 0 || index >= len(text) || text[index] != '#' {
		return false
	}
	if index > 0 {
		switch text[index-1] {
		case '\n', '#', '.', '!', '?', ' ', '\t':
		default:
			return false
		}
	}
	if index+1 < len(text) && (text[index+1] == '#' || text[index+1] == ' ') {
		return true
	}
	return false
}

func isUpperOrDigit(b byte) bool {
	return b >= 'A' && b <= 'Z' || b >= '0' && b <= '9'
}

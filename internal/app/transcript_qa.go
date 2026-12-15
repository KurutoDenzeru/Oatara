package app

// Post-transcription QA. Deterministic cleanup always runs. The model
// pass touches only garble-flagged segments and fails open to the raw
// transcript on any error.

import (
	"encoding/json"
	"fmt"
	"strings"
	"unicode"
)

// qaCleanupSegments collapses consecutive duplicate lines from one
// speaker and reindexes. ASR stutter repeats are the common case.
func qaCleanupSegments(segments []TranscriptSegment) []TranscriptSegment {
	out := segments[:0]
	for _, segment := range segments {
		if len(out) > 0 {
			prev := out[len(out)-1]
			if prev.Speaker == segment.Speaker &&
				strings.EqualFold(strings.TrimSpace(prev.Text), strings.TrimSpace(segment.Text)) {
				continue
			}
		}
		segment.Index = int64(len(out))
		out = append(out, segment)
	}
	return out
}

// flagGarbledSegment reports text shapes ASR garble produces: replacement
// characters, long letter runs, and overlong tokens. Conservative by
// design; false negatives cost nothing, false positives cost a model call.
func flagGarbledSegment(text string) bool {
	if strings.ContainsRune(text, '�') {
		return true
	}
	run := 0
	var last rune
	for _, r := range text {
		if r == errorRune {
			return true
		}
		if unicode.IsLetter(r) && r == last {
			run++
			if run >= 4 {
				return true
			}
			continue
		}
		last = r
		run = 1
	}
	for _, word := range strings.FieldsFunc(text, func(r rune) bool {
		return !unicode.IsLetter(r)
	}) {
		if len([]rune(word)) > 18 {
			return true
		}
	}
	return false
}

const errorRune = '�'

func flaggedQASegments(segments []TranscriptSegment) []int {
	out := []int{}
	for i, segment := range segments {
		if flagGarbledSegment(segment.Text) {
			out = append(out, i)
		}
		if len(out) >= 40 {
			break
		}
	}
	return out
}

type qaFix struct {
	Index int    `json:"index"`
	Text  string `json:"text"`
}

// parseQAFixes extracts fix objects from a model reply and validates
// them against the flagged set and original lengths.
func parseQAFixes(reply string, segments []TranscriptSegment, flagged []int) ([]qaFix, error) {
	start := strings.Index(reply, "[")
	end := strings.LastIndex(reply, "]")
	if start < 0 || end <= start {
		return nil, fmt.Errorf("no fix list in reply")
	}
	var fixes []qaFix
	if err := json.Unmarshal([]byte(reply[start:end+1]), &fixes); err != nil {
		return nil, err
	}
	allowed := map[int]bool{}
	for _, pos := range flagged {
		allowed[pos] = true
	}
	out := []qaFix{}
	seen := map[int]bool{}
	for _, fix := range fixes {
		if !allowed[fix.Index] || seen[fix.Index] {
			continue
		}
		text := strings.TrimSpace(fix.Text)
		original := len(segments[fix.Index].Text)
		if text == "" || len(text) > 3*original+200 {
			continue
		}
		seen[fix.Index] = true
		fix.Text = text
		out = append(out, fix)
	}
	return out, nil
}

func applyQAFixes(segments []TranscriptSegment, fixes []qaFix) []TranscriptSegment {
	out := make([]TranscriptSegment, len(segments))
	copy(out, segments)
	for _, fix := range fixes {
		if fix.Index >= 0 && fix.Index < len(out) {
			out[fix.Index].Text = fix.Text
		}
	}
	return out
}

// qaFixSegments asks the configured model to repair garbled spans only.
// Any failure returns the input unchanged.
func (s *AppState) qaFixSegments(settings Settings, segments []TranscriptSegment) []TranscriptSegment {
	flagged := flaggedQASegments(segments)
	if len(flagged) == 0 {
		return segments
	}
	var prompt strings.Builder
	prompt.WriteString("These transcript segments look garbled. Fix ASR errors only: misheard words, wrong names, broken words. Keep wording, speaker, and meaning otherwise. Use the jargon list for name spelling.\n")
	if len(settings.Jargon) > 0 {
		rights := make([]string, 0, len(settings.Jargon))
		for _, term := range settings.Jargon {
			if right := JargonRight(term); right != "" {
				rights = append(rights, right)
			}
		}
		if len(rights) > 0 {
			prompt.WriteString("Jargon: " + strings.Join(rights, ", ") + "\n")
		}
	}
	prompt.WriteString("\nSegments (index | before | garbled | after):\n")
	for _, pos := range flagged {
		before, after := "", ""
		if pos > 0 {
			before = segments[pos-1].Text
		}
		if pos+1 < len(segments) {
			after = segments[pos+1].Text
		}
		prompt.WriteString(fmt.Sprintf("%d | %s | %s | %s\n", pos, before, segments[pos].Text, after))
	}
	prompt.WriteString(`\nReply with a JSON array only: [{"index": 3, "text": "fixed segment"}]. Include every index you can fix. Omit indexes you cannot.`)
	reply, err := Ask(settings,
		"You repair speech-to-text transcripts. Output only the requested JSON array.",
		nil, prompt.String())
	if err != nil {
		return segments
	}
	fixes, err := parseQAFixes(reply, segments, flagged)
	if err != nil || len(fixes) == 0 {
		return segments
	}
	return applyQAFixes(segments, fixes)
}

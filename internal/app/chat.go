package app

// Context for questions about meetings.

import (
	"fmt"
	"sort"
	"strings"
)

const maxContextChars = 28000
const maxSummaryChars = 1200
const maxMatchChars = 700

const chatSystemPrompt = "You answer questions about the user's own meeting notes. " +
	"Use only the context below. Quote timestamps when you use a transcript line. " +
	"If the answer is not in the notes, say that plainly. Do not invent names, dates, or facts. " +
	"Answer in the language of the question."

// ChatSource is one cited meeting line.
type ChatSource struct {
	MeetingID string `json:"meetingId"`
	Title     string `json:"title"`
	StartMs   *int64 `json:"startMs"`
}

// ChatContext carries the system prompt body and its sources.
type ChatContext struct {
	System  string
	Sources []ChatSource
}

func chatSpeaker(speakers map[string]string, label string) string {
	if name, ok := speakers[label]; ok && strings.TrimSpace(name) != "" {
		return strings.TrimSpace(name)
	}
	return label
}

func capContext(text string) string {
	if runeCount(text) <= maxContextChars {
		return text
	}
	runes := []rune(text)
	head := string(runes[:maxContextChars/2])
	tail := string(runes[len(runes)-maxContextChars/2:])
	return fmt.Sprintf("%s\n…\n%s", head, tail)
}

func truncateRunes(text string, max int) string {
	runes := []rune(text)
	if len(runes) <= max {
		return text
	}
	return string(runes[:max]) + "…"
}

// MeetingChatContext builds everything the model needs for one meeting.
// Optional snapshot text adds screen OCR context when available.
func MeetingChatContext(detail MeetingDetail, snapshotText ...string) ChatContext {
	var body strings.Builder
	body.WriteString(fmt.Sprintf("# %s\nDate: %s\n\n", detail.Title, detail.StartedAt))
	if len(snapshotText) > 0 && strings.TrimSpace(snapshotText[0]) != "" {
		body.WriteString(strings.TrimSpace(snapshotText[0]) + "\n\n")
	}
	if detail.Summary != nil && strings.TrimSpace(*detail.Summary) != "" {
		body.WriteString("Summary:\n" + strings.TrimSpace(*detail.Summary) + "\n\n")
	}
	if len(detail.Items) > 0 {
		body.WriteString("Items:\n")
		for _, item := range detail.Items {
			owner := ""
			if item.Owner != nil {
				owner = fmt.Sprintf(" (%s)", chatSpeaker(detail.Speakers, *item.Owner))
			}
			body.WriteString(fmt.Sprintf("- %s%s\n", strings.TrimSpace(item.Text), owner))
		}
		body.WriteString("\n")
	}
	if len(detail.Segments) > 0 {
		body.WriteString("Transcript:\n")
		for _, segment := range detail.Segments {
			startMs := segment.StartMs
			if startMs < 0 {
				startMs = 0
			}
			body.WriteString(fmt.Sprintf("[%s] %s: %s\n",
				TimestampMs(uint64(startMs)), chatSpeaker(detail.Speakers, segment.Speaker), strings.TrimSpace(segment.Text)))
		}
	}
	return ChatContext{
		System: fmt.Sprintf("%s\n\nContext:\n%s", chatSystemPrompt, capContext(body.String())),
		Sources: []ChatSource{{
			MeetingID: detail.ID,
			Title:     detail.Title,
			StartMs:   nil,
		}},
	}
}

func pushChatSource(sources []ChatSource, source ChatSource) []ChatSource {
	for _, existing := range sources {
		if existing.MeetingID == source.MeetingID && int64PtrEqual(existing.StartMs, source.StartMs) {
			return sources
		}
	}
	if len(sources) < 12 {
		sources = append(sources, source)
	}
	return sources
}

func int64PtrEqual(a, b *int64) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// LibraryChatContext builds context from recent summaries plus hits.
func LibraryChatContext(summaries []SummaryRow, hits []SegmentHit) ChatContext {
	var body strings.Builder
	if len(summaries) > 0 {
		body.WriteString("Recent meeting notes:\n")
		for _, row := range summaries {
			body.WriteString(fmt.Sprintf("\n## %s\n%s\n", row.Title, truncateRunes(strings.TrimSpace(row.Summary), maxSummaryChars)))
		}
		body.WriteString("\n")
	}
	if len(hits) > 0 {
		body.WriteString("Transcript matches:\n")
		for _, hit := range hits {
			startMs := hit.StartMs
			if startMs < 0 {
				startMs = 0
			}
			body.WriteString(fmt.Sprintf("\n## %s [%s]\n%s\n",
				hit.Title, TimestampMs(uint64(startMs)), truncateRunes(strings.TrimSpace(hit.Text), maxMatchChars)))
		}
	}
	sources := []ChatSource{}
	for _, hit := range hits {
		if hit.MeetingID == "" {
			continue
		}
		start := hit.StartMs
		sources = pushChatSource(sources, ChatSource{MeetingID: hit.MeetingID, Title: hit.Title, StartMs: &start})
	}
	return ChatContext{
		System:  fmt.Sprintf("%s\n\nContext:\n%s", chatSystemPrompt, capContext(body.String())),
		Sources: sources,
	}
}

var chatStopWords = map[string]bool{
	"what": true, "when": true, "where": true, "which": true, "who": true, "whom": true,
	"why": true, "how": true, "did": true, "does": true, "was": true, "were": true,
	"the": true, "and": true, "for": true, "from": true, "with": true, "about": true,
	"this": true, "that": true, "these": true, "those": true, "have": true, "has": true,
	"had": true, "you": true, "your": true, "our": true, "their": true, "they": true,
	"them": true, "can": true, "could": true, "would": true, "should": true, "there": true,
	"here": true, "into": true, "over": true, "under": true, "week": true, "meeting": true,
	"meetings": true, "note": true, "notes": true, "say": true, "said": true, "tell": true,
	"asked": true,
}

// ChatKeywords returns question words worth searching in the transcript.
func ChatKeywords(question string) []string {
	words := []string{}
	seen := map[string]bool{}
	for _, raw := range strings.FieldsFunc(question, func(r rune) bool {
		return !isAlphaNum(r)
	}) {
		word := strings.ToLower(raw)
		if runeCount(word) < 3 || chatStopWords[word] || seen[word] {
			continue
		}
		seen[word] = true
		words = append(words, word)
		if len(words) == 4 {
			break
		}
	}
	return words
}

// MergeChatHits fuses keyword and semantic hits with reciprocal rank fusion.
func MergeChatHits(lexical, semantic []SegmentHit, limit int) []SegmentHit {
	const k = 60.0
	scored := map[string]float64{}
	byKey := map[string]SegmentHit{}
	fuse := func(hits []SegmentHit) {
		for rank, hit := range hits {
			key := fmt.Sprintf("%s:%d:%s", hit.MeetingID, hit.StartMs, takeRunes(hit.Text, 48))
			scored[key] += 1.0 / (k + float64(rank) + 1.0)
			if _, ok := byKey[key]; !ok {
				byKey[key] = hit
			}
		}
	}
	fuse(lexical)
	fuse(semantic)
	type entry struct {
		score float64
		hit   SegmentHit
	}
	merged := []entry{}
	for key, score := range scored {
		merged = append(merged, entry{score: score, hit: byKey[key]})
	}
	sort.Slice(merged, func(i, j int) bool { return merged[i].score > merged[j].score })
	out := []SegmentHit{}
	for _, e := range merged {
		if len(out) >= limit {
			break
		}
		out = append(out, e.hit)
	}
	return out
}

// ChatTitle builds a short stable title from the first question.
func ChatTitle(question string) string {
	filler := map[string]bool{"show": true, "some": true, "please": true, "give": true, "tell": true}
	words := ChatKeywords(question)
	kept := []string{}
	for _, word := range words {
		if !filler[word] {
			kept = append(kept, word)
		}
	}
	var text string
	if len(kept) >= 2 {
		text = strings.Join(kept, " ")
	} else {
		fields := strings.Fields(question)
		if len(fields) > 6 {
			fields = fields[:6]
		}
		text = strings.Join(fields, " ")
	}
	text = strings.Trim(text, ".,?!;:")
	// Trim ASCII punctuation from both ends like Rust trim_matches.
	text = strings.TrimFunc(text, func(r rune) bool {
		return strings.ContainsRune("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~", r)
	})
	if runeCount(text) > 48 {
		text = takeRunes(text, 48)
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return "New chat"
	}
	runes := []rune(text)
	runes[0] = upperRune(runes[0])
	return string(runes)
}

func upperRune(r rune) rune {
	if r >= 'a' && r <= 'z' {
		return r - 32
	}
	return r
}

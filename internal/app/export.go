package app

// Markdown and HTML export of meetings and notes.

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

func humanDuration(ms uint64) string {
	minutes := ms / 60000
	if minutes < 60 {
		return fmt.Sprintf("%d min", minutes)
	}
	return fmt.Sprintf("%d h %d min", minutes/60, minutes%60)
}

func displaySpeakerName(detail MeetingDetail, label string) string {
	if name, ok := detail.Speakers[label]; ok && strings.TrimSpace(name) != "" {
		return strings.TrimSpace(name)
	}
	return label
}

// MeetingMarkdown renders one meeting as Markdown.
func MeetingMarkdown(detail MeetingDetail) string {
	var out strings.Builder
	out.WriteString(fmt.Sprintf("# %s\n\n", detail.Title))
	out.WriteString(fmt.Sprintf("**Date:** %s\n\n", detail.StartedAt))
	duration := detail.DurationMs
	if duration < 0 {
		duration = 0
	}
	out.WriteString(fmt.Sprintf("**Duration:** %s\n\n", humanDuration(uint64(duration))))
	language := detail.Language
	if lang, ok := LanguageFor(detail.Language); ok {
		language = lang.Label
	} else if detail.Language == AutoLanguage {
		language = "Auto-detect"
	}
	out.WriteString(fmt.Sprintf("**Language:** %s\n\n", language))

	if len(detail.Segments) > 0 {
		speakerSet := map[string]bool{}
		speakers := []string{}
		for _, segment := range detail.Segments {
			name := displaySpeakerName(detail, segment.Speaker)
			if !speakerSet[name] {
				speakerSet[name] = true
				speakers = append(speakers, name)
			}
		}
		sort.Strings(speakers)
		out.WriteString(fmt.Sprintf("**Speakers:** %s\n\n", strings.Join(speakers, ", ")))
	}

	out.WriteString("## Summary\n\n")
	if detail.Summary != nil && strings.TrimSpace(*detail.Summary) != "" {
		out.WriteString(strings.TrimSpace(*detail.Summary) + "\n\n")
	} else {
		out.WriteString("_Not generated yet._\n\n")
	}

	if strings.TrimSpace(detail.UserNotes) != "" {
		out.WriteString("## Your notes\n\n")
		out.WriteString(strings.TrimSpace(detail.UserNotes) + "\n\n")
	}

	actions := []MeetingItem{}
	decisions := []MeetingItem{}
	for _, item := range detail.Items {
		if item.Kind == "action" {
			actions = append(actions, item)
		}
		if item.Kind == "decision" {
			decisions = append(decisions, item)
		}
	}
	out.WriteString("## Action items\n\n")
	if len(actions) == 0 {
		out.WriteString("_None._\n\n")
	} else {
		for _, item := range actions {
			owner := ""
			if item.Owner != nil && strings.TrimSpace(*item.Owner) != "" {
				owner = " - " + *item.Owner
			}
			out.WriteString(fmt.Sprintf("- [ ] %s%s\n", strings.TrimSpace(item.Text), owner))
		}
		out.WriteString("\n")
	}

	out.WriteString("## Decisions\n\n")
	if len(decisions) == 0 {
		out.WriteString("_None._\n\n")
	} else {
		for _, item := range decisions {
			out.WriteString(fmt.Sprintf("- %s\n", strings.TrimSpace(item.Text)))
		}
		out.WriteString("\n")
	}

	if len(detail.Segments) > 0 {
		out.WriteString("## Transcript\n\n")
		for _, segment := range detail.Segments {
			startMs := segment.StartMs
			if startMs < 0 {
				startMs = 0
			}
			out.WriteString(fmt.Sprintf("**[%s] %s:** %s\n\n",
				TimestampMs(uint64(startMs)), displaySpeakerName(detail, segment.Speaker), strings.TrimSpace(segment.Text)))
		}
	}

	if detail.Status == statusFailed && detail.Error != nil {
		out.WriteString(fmt.Sprintf("---\n\n_Last error: %s_\n", *detail.Error))
	}
	return out.String()
}

// MeetingEnhancedNotes renders only the AI summary plus user notes.
// It mirrors Granola copy enhanced notes: no transcript, no actions.
func MeetingEnhancedNotes(detail MeetingDetail) string {
	var out strings.Builder
	out.WriteString(fmt.Sprintf("# %s\n\n", detail.Title))
	if detail.Summary != nil && strings.TrimSpace(*detail.Summary) != "" {
		out.WriteString(strings.TrimSpace(*detail.Summary) + "\n")
	}
	if strings.TrimSpace(detail.UserNotes) != "" {
		if out.Len() > 0 {
			out.WriteString("\n")
		}
		out.WriteString(strings.TrimSpace(detail.UserNotes) + "\n")
	}
	return out.String()
}

// MeetingTranscript renders only timestamped speaker lines.
func MeetingTranscript(detail MeetingDetail) string {
	var out strings.Builder
	for _, segment := range detail.Segments {
		startMs := segment.StartMs
		if startMs < 0 {
			startMs = 0
		}
		out.WriteString(fmt.Sprintf("[%s] %s: %s\n",
			TimestampMs(uint64(startMs)), displaySpeakerName(detail, segment.Speaker), strings.TrimSpace(segment.Text)))
	}
	return out.String()
}

// NoteMarkdown renders one standalone note as Markdown.
func NoteMarkdown(note Note) string {
	title := strings.TrimSpace(note.Title)
	if title == "" {
		title = "Quick note"
	}
	var out strings.Builder
	out.WriteString(fmt.Sprintf("# %s\n\n", title))
	out.WriteString(fmt.Sprintf("**Created:** %s\n\n", note.CreatedAt))
	if strings.TrimSpace(note.Body) != "" {
		out.WriteString(strings.TrimSpace(note.Body) + "\n")
	}
	return out.String()
}

// csvField quotes a field when it holds a comma, quote, or newline.
func csvField(value string) string {
	if strings.ContainsAny(value, ",\"\n\r") {
		return "\"" + strings.ReplaceAll(value, "\"", "\"\"") + "\""
	}
	return value
}

// MeetingsCSV renders every meeting as one CSV row.
func MeetingsCSV(details []MeetingDetail) string {
	var out strings.Builder
	out.WriteString("id,title,started_at,duration_ms,language,status,summary,user_notes,transcript\n")
	for _, detail := range details {
		summary := ""
		if detail.Summary != nil {
			summary = *detail.Summary
		}
		fields := []string{
			detail.ID,
			detail.Title,
			detail.StartedAt,
			fmt.Sprintf("%d", detail.DurationMs),
			detail.Language,
			detail.Status,
			summary,
			detail.UserNotes,
			MeetingTranscript(detail),
		}
		for i, field := range fields {
			if i > 0 {
				out.WriteString(",")
			}
			out.WriteString(csvField(field))
		}
		out.WriteString("\n")
	}
	return out.String()
}

// NotesCSV renders every note as one CSV row.
func NotesCSV(notes []Note) string {
	var out strings.Builder
	out.WriteString("id,title,created_at,body\n")
	for _, note := range notes {
		fields := []string{note.ID, note.Title, note.CreatedAt, note.Body}
		for i, field := range fields {
			if i > 0 {
				out.WriteString(",")
			}
			out.WriteString(csvField(field))
		}
		out.WriteString("\n")
	}
	return out.String()
}

func (s *AppState) autoExportMeetingMarkdown(detail MeetingDetail) {
	dir := strings.TrimSpace(s.currentSettings().AutoExportMarkdownDir)
	if dir == "" {
		return
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return
	}
	name := slugify(detail.Title, "meeting") + ".md"
	_ = os.WriteFile(filepath.Join(dir, name), []byte(MeetingMarkdown(detail)), 0o644)
}

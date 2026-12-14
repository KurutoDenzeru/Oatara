package app

import (
	"strings"
	"testing"
)

func TestMeetingEnhancedAndTranscript(t *testing.T) {
	summary := "Key points here."
	detail := MeetingDetail{
		Title:     "Sprint planning",
		Summary:   &summary,
		UserNotes: "Bring metrics.",
		Segments: []TranscriptSegment{
			{StartMs: 0, Speaker: "Speaker 1", Text: "Hello team."},
			{StartMs: 5200, Speaker: "Speaker 2", Text: "Ship Friday."},
		},
	}
	enhanced := MeetingEnhancedNotes(detail)
	if !strings.Contains(enhanced, "Key points here.") {
		t.Fatalf("enhanced missing summary: %q", enhanced)
	}
	if !strings.Contains(enhanced, "Bring metrics.") {
		t.Fatalf("enhanced missing user notes: %q", enhanced)
	}
	if strings.Contains(enhanced, "Hello team.") {
		t.Fatalf("enhanced leaked transcript: %q", enhanced)
	}
	transcript := MeetingTranscript(detail)
	if !strings.Contains(transcript, "[0:00]") || !strings.Contains(transcript, "Hello team.") {
		t.Fatalf("transcript missing lines: %q", transcript)
	}
	if !strings.Contains(transcript, "[0:05]") {
		t.Fatalf("transcript missing second stamp: %q", transcript)
	}
}

func TestMeetingsAndNotesCSV(t *testing.T) {
	summary := "Summary, with comma."
	detail := MeetingDetail{
		ID:         "m1",
		Title:      "Weekly sync",
		StartedAt:  "2026-12-13T09:00:00Z",
		DurationMs: 60000,
		Language:   "en",
		Status:     "transcribed",
		Summary:    &summary,
		Segments:   []TranscriptSegment{{StartMs: 0, Speaker: "Speaker 1", Text: "Hi."}},
	}
	csvText := MeetingsCSV([]MeetingDetail{detail})
	lines := strings.Split(csvText, "\n")
	if len(lines) < 2 || !strings.HasPrefix(lines[0], "id,title,") {
		t.Fatalf("bad header: %q", csvText)
	}
	if !strings.Contains(lines[1], "\"Summary, with comma.\"") {
		t.Fatalf("summary not quoted: %q", lines[1])
	}
	notesCSV := NotesCSV([]Note{{ID: "n1", Title: `Say "hi"`, CreatedAt: "2026-12-13", Body: "Body text"}})
	if !strings.Contains(notesCSV, "\"Say \"\"hi\"\"\"") {
		t.Fatalf("title quote not escaped: %q", notesCSV)
	}
}

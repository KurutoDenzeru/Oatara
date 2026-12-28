package store

import "testing"

func TestBuildChaptersSplitsOnPauseAndLimit(t *testing.T) {
	segments := []TranscriptSegment{
		{Index: 0, StartMs: 0, EndMs: 1000, Text: "First topic starts here."},
		{Index: 1, StartMs: 30_000, EndMs: 31_000, Text: "Second topic after a pause."},
		{Index: 2, StartMs: 6 * 60_000, EndMs: 6*60_000 + 1000, Text: "Third topic after five minutes."},
	}
	chapters := buildChapters(segments)
	if len(chapters) != 3 {
		t.Fatalf("chapters = %+v, want 3", chapters)
	}
	if chapters[0].Title != "First topic starts here" || chapters[1].Title != "Second topic after a pause" || chapters[2].Title != "Third topic after five minutes" {
		t.Fatalf("titles = %+v", chapters)
	}
	if chapters[1].StartMs != 30_000 || chapters[2].StartMs != 6*60_000 {
		t.Fatalf("starts = %+v", chapters)
	}
}

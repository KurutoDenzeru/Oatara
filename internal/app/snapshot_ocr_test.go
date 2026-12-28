package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWithSnapshotText(t *testing.T) {
	if got := withSnapshotText("Transcript", "  "); got != "Transcript" {
		t.Fatalf("blank snapshot changed transcript: %q", got)
	}
	got := withSnapshotText("Transcript", "Screen snapshots:\nhello")
	if !strings.Contains(got, "Transcript") || !strings.Contains(got, "Screen snapshots:") {
		t.Fatalf("withSnapshotText = %q", got)
	}
}

func TestSampleMeetingImagesEvenly(t *testing.T) {
	images := make([]MeetingImage, 20)
	for i := range images {
		images[i].ID = string(rune('a' + i))
	}
	got := sampleMeetingImages(images, 6)
	if len(got) != 6 {
		t.Fatalf("sampled %d, want 6", len(got))
	}
	if got[0].ID != "a" || got[5].ID != "q" {
		t.Fatalf("sampled = %+v", got)
	}
}

func TestMeetingSnapshotOCRReadsCacheAndFeedsContext(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	dir := t.TempDir()
	state := NewAppState(st, defaultSettings(), filepath.Join(dir, "settings.json"),
		filepath.Join(dir, "models"), filepath.Join(dir, "meetings"), dir)
	meeting := NewMeeting{ID: "m1", Title: "Sync", StartedAt: "2026-12-10T10:00:00Z", Language: "en", Dir: filepath.Join(dir, "m1")}
	if err := st.InsertMeeting(meeting); err != nil {
		t.Fatal(err)
	}
	image, err := st.AddMeetingImage("m1", "snap-1.webp", "2026-12-10T10:05:00Z")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "note-assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(state.snapshotOcrCachePath(image.File), []byte("Zoom participants: Alice, Bob"), 0o600); err != nil {
		t.Fatal(err)
	}

	snapshot := state.meetingSnapshotOCR("m1")
	if !strings.Contains(snapshot, "Screen snapshots:") || !strings.Contains(snapshot, "Zoom participants: Alice, Bob") {
		t.Fatalf("snapshot OCR = %q", snapshot)
	}
	if !strings.Contains(snapshot, "[10:05]") {
		t.Fatalf("snapshot time missing: %q", snapshot)
	}

	detail, err := st.Detail("m1")
	if err != nil {
		t.Fatal(err)
	}
	ctx := MeetingChatContext(detail, snapshot)
	if !strings.Contains(ctx.System, "Zoom participants: Alice, Bob") {
		t.Fatalf("chat context missing snapshot text: %s", ctx.System)
	}
}

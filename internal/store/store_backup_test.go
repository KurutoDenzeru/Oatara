package store

import (
	"path/filepath"
	"testing"
)

func TestBackupChunksRoundTrip(t *testing.T) {
	src := openSearchStore(t)
	id := newUUIDv4()
	if err := src.InsertMeeting(NewMeeting{
		ID:        id,
		Title:     "Sync test",
		StartedAt: "2026-12-13T09:00:00Z",
		Language:  "en",
		Dir:       "/tmp/sync-test",
	}); err != nil {
		t.Fatal(err)
	}
	start := int64(1000)
	end := int64(2000)
	if _, err := src.ReplaceChunks(id, []SemanticChunk{
		{StartMs: &start, EndMs: &end, Text: "first chunk"},
		{StartMs: &end, EndMs: &end, Text: "second chunk"},
	}); err != nil {
		t.Fatal(err)
	}

	data, err := src.ExportBackup()
	if err != nil {
		t.Fatal(err)
	}
	if len(data.Chunks) != 2 {
		t.Fatalf("exported chunks = %d, want 2", len(data.Chunks))
	}
	if data.Chunks[0].Text != "first chunk" || data.Chunks[0].MeetingID != id {
		t.Fatalf("exported chunk = %+v", data.Chunks[0])
	}

	dst, err := Open(filepath.Join(t.TempDir(), "dest.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer dst.CloseDB()
	outcome, err := dst.ImportBackup(data, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if outcome.Imported != 1 {
		t.Fatalf("imported = %d, want 1", outcome.Imported)
	}
	var count int
	if err := dst.db.QueryRow("SELECT COUNT(*) FROM chunks").Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("restored chunks = %d, want 2", count)
	}
}

package store

import "testing"

func TestTrashedMeetingIsExcludedFromSearchAndIndexing(t *testing.T) {
	st := openStoreMemory(t)
	id := "m-trash-filter"
	if err := st.InsertMeeting(NewMeeting{
		ID:        id,
		Title:     "Quarterly budget",
		StartedAt: "2026-12-13T09:00:00Z",
		Language:  "en",
		Dir:       "/tmp/" + id,
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSummary(id, "The budget was approved."); err != nil {
		t.Fatal(err)
	}
	if err := st.SetUserNotes(id, "budget follow-up"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(
		"INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text) VALUES (?, 0, 0, 1000, 'Speaker 1', ?)",
		id, "We approved the budget.",
	); err != nil {
		t.Fatal(err)
	}
	folder, err := st.CreateFolder("Finance", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetFolder(id, &folder.ID); err != nil {
		t.Fatal(err)
	}
	ids, err := st.ReplaceChunks(id, []SemanticChunk{{Text: "budget chunk"}})
	if err != nil {
		t.Fatal(err)
	}

	if err := st.TrashMeeting(id); err != nil {
		t.Fatal(err)
	}
	if rows, err := st.RecentSummaries(10, nil); err != nil || len(rows) != 0 {
		t.Fatalf("recent summaries after trash = %+v, %v", rows, err)
	}
	if hits, err := st.SegmentMatches([]string{"budget"}, 10, nil); err != nil || len(hits) != 0 {
		t.Fatalf("segment matches after trash = %+v, %v", hits, err)
	}
	if needing, err := st.MeetingsNeedingChunks(); err != nil || len(needing) != 0 {
		t.Fatalf("meetings needing chunks after trash = %+v, %v", needing, err)
	}
	if chunks, err := st.ChunkRows(ids, nil); err != nil || len(chunks) != 0 {
		t.Fatalf("chunk rows after trash = %+v, %v", chunks, err)
	}
	folders, err := st.ListFolders()
	if err != nil {
		t.Fatal(err)
	}
	for _, got := range folders {
		if got.ID == folder.ID && got.Count != 0 {
			t.Fatalf("folder count after trash = %d, want 0", got.Count)
		}
	}
}

func openStoreMemory(t *testing.T) *Store {
	t.Helper()
	st, err := OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.CloseDB() })
	return st
}

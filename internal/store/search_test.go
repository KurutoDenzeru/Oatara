package store

import (
	"path/filepath"
	"strings"
	"testing"
)

func openSearchStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.CloseDB() })
	return st
}

func TestListMeetingsSearchesNotesFields(t *testing.T) {
	st := openSearchStore(t)
	id := "m-search-1"
	if err := st.InsertMeeting(NewMeeting{
		ID:        id,
		Title:     "Weekly",
		StartedAt: "2026-12-13T09:00:00Z",
		Language:  "en",
		Dir:       "/tmp/m-search-1",
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetUserNotes(id, "budget approval pending"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetEnhancedSummary(id, "enhanced roadmap text"); err != nil {
		t.Fatal(err)
	}
	for _, needle := range []string{"budget", "roadmap"} {
		rows, err := st.ListMeetings(needle, nil)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 || rows[0].ID != id {
			t.Fatalf("query %q rows = %+v", needle, rows)
		}
	}
}

func TestSearchNotesMatchesTitleAndBody(t *testing.T) {
	st := openSearchStore(t)
	if _, err := st.UpsertNote(Note{ID: "n1", Title: "Launch checklist", Body: "Ship on Friday"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpsertNote(Note{ID: "n2", Title: "Personal", Body: "Call the accountant"}); err != nil {
		t.Fatal(err)
	}
	for _, needle := range []string{"checklist", "accountant"} {
		rows, err := st.SearchNotes(needle)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 {
			t.Fatalf("query %q rows = %+v", needle, rows)
		}
	}
}

func TestListMeetingsTermsAndSnippet(t *testing.T) {
	st := openSearchStore(t)
	id := "m-deep-1"
	if err := st.InsertMeeting(NewMeeting{
		ID:        id,
		Title:     "Weekly sync",
		StartedAt: "2026-12-13T09:00:00Z",
		Language:  "en",
		Dir:       "/tmp/m-deep-1",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(
		"INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text) VALUES (?, 0, 0, 1000, 'Speaker 1', ?)",
		id, "We discussed the QUARTERLY rollout plan with the team.",
	); err != nil {
		t.Fatal(err)
	}
	// Terms spread across title and segment text still match.
	rows, err := st.ListMeetings("weekly quarterly", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 {
		t.Fatalf("rows = %+v", rows)
	}
	if rows[0].Snippet == "" || !strings.Contains(strings.ToLower(rows[0].Snippet), "quarterly") {
		t.Fatalf("snippet = %q", rows[0].Snippet)
	}
	// A missing term excludes the meeting.
	rows, err = st.ListMeetings("weekly absentterm", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 0 {
		t.Fatalf("rows = %+v", rows)
	}
}

func TestListTrashSearchesContent(t *testing.T) {
	st := openSearchStore(t)
	id := "m-trash-1"
	if err := st.InsertMeeting(NewMeeting{
		ID:        id,
		Title:     "Planning",
		StartedAt: "2026-12-13T09:00:00Z",
		Language:  "en",
		Dir:       "/tmp/m-trash-1",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(
		"INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text) VALUES (?, 0, 0, 1000, 'Speaker 1', ?)",
		id, "The launch budget needs approval.",
	); err != nil {
		t.Fatal(err)
	}
	if err := st.TrashMeeting(id); err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpsertNote(Note{ID: "n-trash", Title: "Old note", Body: "Call the accountant tomorrow"}); err != nil {
		t.Fatal(err)
	}
	if err := st.TrashNote("n-trash"); err != nil {
		t.Fatal(err)
	}
	items, err := st.ListTrash("budget")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].ID != id || !strings.Contains(strings.ToLower(items[0].Snippet), "budget") {
		t.Fatalf("items = %+v", items)
	}
	items, err = st.ListTrash("accountant")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Kind != "note" {
		t.Fatalf("items = %+v", items)
	}
	items, err = st.ListTrash("")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 2 {
		t.Fatalf("items = %+v", items)
	}
}

package store

import (
	"path/filepath"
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

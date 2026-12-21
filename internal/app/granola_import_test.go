package app

import (
	"os"
	"path/filepath"
	"testing"

	storepkg "com.oatara.app/internal/store"
)

func newGranolaTestState(t *testing.T) *AppState {
	t.Helper()
	dir := t.TempDir()
	st, err := storepkg.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	return NewAppState(st, defaultSettings(), dir+"/settings.json", dir+"/models", dir+"/meetings", dir)
}

func writeGranolaCSV(t *testing.T, dir string, body string) string {
	t.Helper()
	path := filepath.Join(dir, "granola.csv")
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestReadGranolaFilesCSV(t *testing.T) {
	dir := t.TempDir()
	body := "document_id,user_email,document_title,workspace_name,document_created,summary,notes,transcript\n" +
		"d1,a@b.c,Standup,Work,2026-01-01T10:00:00Z,summary one,note one,transcript one\n"
	path := writeGranolaCSV(t, dir, body)
	records, err := readGranolaFiles([]string{path})
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 {
		t.Fatalf("records = %d, want 1", len(records))
	}
	if records[0].ID != "d1" || records[0].Title != "Standup" {
		t.Fatalf("record = %+v", records[0])
	}
}

func TestReadGranolaFilesEmptyAndBad(t *testing.T) {
	dir := t.TempDir()
	if _, err := readGranolaFiles(nil); err == nil {
		t.Fatal("no paths accepted")
	}
	path := filepath.Join(dir, "notes.txt")
	if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := readGranolaFiles([]string{path}); err == nil {
		t.Fatal("txt accepted")
	}
	body := "document_id,user_email,document_title,workspace_name,document_created,summary,notes,transcript\n"
	if _, err := readGranolaFiles([]string{writeGranolaCSV(t, dir, body)}); err == nil {
		t.Fatal("empty CSV accepted")
	}
}

func TestImportGranolaCmdSkipsDuplicates(t *testing.T) {
	state := newGranolaTestState(t)
	dir := t.TempDir()
	body := "document_id,user_email,document_title,workspace_name,document_created,summary,notes,transcript\n" +
		"d1,a@b.c,Standup,Work,2026-01-01T10:00:00Z,summary one,note one,transcript one\n" +
		"d2,a@b.c,Retro,Work,2026-01-02T10:00:00Z,summary two,note two,transcript two\n"
	path := writeGranolaCSV(t, dir, body)
	result, err := state.ImportGranolaCmd([]string{path})
	if err != nil {
		t.Fatal(err)
	}
	if result.Imported != 2 || result.Skipped != 0 {
		t.Fatalf("first run = %+v, want 2 imported", result)
	}
	// A second run must skip the same documents.
	result, err = state.ImportGranolaCmd([]string{path})
	if err != nil {
		t.Fatal(err)
	}
	if result.Imported != 0 || result.Skipped != 2 {
		t.Fatalf("second run = %+v, want 2 skipped", result)
	}
}
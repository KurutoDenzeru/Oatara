package app

import (
	"com.oatara.app/internal/backup"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const backupTestID = "6f6a0b1e-7b2c-4d3e-8f90-1a2b3c4d5e6f"

func seedBackupStore(t *testing.T, meetingsRoot string) *Store {
	t.Helper()
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.CloseDB() })
	app := "Zoom"
	meeting := NewMeeting{
		ID: backupTestID, Title: "Design review", StartedAt: "2026-01-10T10:00:00Z",
		Language: "en", Dir: filepath.Join(meetingsRoot, backupTestID), App: &app,
	}
	if err := st.InsertMeeting(meeting); err != nil {
		t.Fatal(err)
	}
	segments := []TranscriptSegment{
		{Index: 0, StartMs: 0, EndMs: 1000, Speaker: "Speaker 1", Text: "Hello"},
	}
	if err := st.ReplaceSegments(backupTestID, segments); err != nil {
		t.Fatal(err)
	}
	owner := "Ana"
	items := []NewItem{{Kind: "action", Text: "Write docs", Owner: &owner}}
	if err := st.ReplaceItems(backupTestID, items); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSummary(backupTestID, "We shipped."); err != nil {
		t.Fatal(err)
	}
	folder, err := st.CreateFolder("Customers", "emoji:💼", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetFolder(backupTestID, &folder.ID); err != nil {
		t.Fatal(err)
	}
	_ = st.DeleteFolder("00000000-0000-4000-8000-000000000001")
	return st
}

func TestArchiveRestoresLibrary(t *testing.T) {
	dir := t.TempDir()
	meetingsRoot := filepath.Join(dir, "meetings")
	store := seedBackupStore(t, meetingsRoot)
	data, err := store.ExportBackup()
	if err != nil {
		t.Fatal(err)
	}
	if len(data.Folders) != 1 || len(data.Meetings) != 1 {
		t.Fatalf("export = %+v", data)
	}
	archivePath, _, err := createArchive(data, false, meetingsRoot, dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	restored, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer restored.CloseDB()
	outcome, err := restoreArchive(restored, meetingsRoot, dir, archivePath, nil)
	if err != nil {
		t.Fatal(err)
	}
	if outcome.Imported != 1 || outcome.Skipped != 0 {
		t.Fatalf("outcome = %+v", outcome)
	}
	detail, err := restored.Detail(backupTestID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Summary == nil || *detail.Summary != "We shipped." {
		t.Fatalf("summary = %v", detail.Summary)
	}
	if len(detail.Segments) != 1 || len(detail.Items) != 1 {
		t.Fatalf("detail segments/items = %d/%d", len(detail.Segments), len(detail.Items))
	}
	if detail.FolderID == nil || *detail.FolderID != data.Folders[0].ID {
		t.Fatalf("folder = %v", detail.FolderID)
	}
	folders, err := restored.ListFolders()
	if err != nil {
		t.Fatal(err)
	}
	foundCustomers := false
	for _, folder := range folders {
		if folder.Name == "Customers" {
			foundCustomers = true
		}
	}
	if !foundCustomers {
		t.Fatalf("folders = %+v", folders)
	}

	again, err := restoreArchive(restored, meetingsRoot, dir, archivePath, nil)
	if err != nil {
		t.Fatal(err)
	}
	if again.Imported != 0 || again.Skipped != 1 {
		t.Fatalf("second outcome = %+v", again)
	}
}

func TestEncryptedArchiveRoundTripWithAudio(t *testing.T) {
	dir := t.TempDir()
	meetingsRoot := filepath.Join(dir, "meetings")
	store := seedBackupStore(t, meetingsRoot)
	audioDir := filepath.Join(meetingsRoot, backupTestID)
	if err := os.MkdirAll(audioDir, 0o755); err != nil {
		t.Fatal(err)
	}
	audioBytes := []byte("RIFF fake wav bytes 1234")
	if err := os.WriteFile(filepath.Join(audioDir, "mixed.wav"), audioBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	data, err := store.ExportBackup()
	if err != nil {
		t.Fatal(err)
	}
	passphrase := "correct horse battery staple"
	archivePath, _, err := createArchive(data, true, meetingsRoot, dir, &passphrase)
	if err != nil {
		t.Fatal(err)
	}

	restored, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer restored.CloseDB()
	wrong := "wrong passphrase"
	if _, err := restoreArchive(restored, meetingsRoot, dir, archivePath, &wrong); err == nil {
		t.Fatal("wrong passphrase accepted")
	} else if !strings.Contains(err.Error(), "Wrong backup passphrase") {
		t.Fatalf("wrong-pass err = %v", err)
	}
	outcome, err := restoreArchive(restored, meetingsRoot, dir, archivePath, &passphrase)
	if err != nil {
		t.Fatal(err)
	}
	if outcome.Imported != 1 {
		t.Fatalf("outcome = %+v", outcome)
	}
	restoredAudio, err := os.ReadFile(filepath.Join(meetingsRoot, backupTestID, "mixed.wav"))
	if err != nil {
		t.Fatal(err)
	}
	if string(restoredAudio) != string(audioBytes) {
		t.Fatalf("audio = %q", restoredAudio)
	}
}

func sampleBackupData() BackupData {
	folderID := "6f6a0b1e-0000-4000-8000-000000000001"
	owner := "Ana"
	summary := "We shipped."
	model := "parakeet"
	app := "Zoom"
	ended := "2026-01-10T10:30:00Z"
	done := true
	return BackupData{
		Folders: []BackupFolder{{
			ID: folderID, Name: "Customers", SortOrder: 0,
		}},
		Meetings: []BackupMeeting{{
			ID: "6f6a0b1e-0000-4000-8000-000000000002", FolderID: &folderID,
			Title: "Design review", StartedAt: "2026-01-10T10:00:00Z", EndedAt: &ended,
			DurationMs: 1800000, Language: "en", Model: &model, Status: "ready",
			Summary: &summary, App: &app, UserNotes: "Ask legal.",
			Speakers: map[string]string{"Speaker 1": "Ana"},
			Segments: []TranscriptSegment{{Index: 0, StartMs: 0, EndMs: 1000, Speaker: "Speaker 1", Text: "Hello"}},
			Items:    []BackupItem{{Kind: "action", Text: "Write docs", Owner: &owner, Done: done}},
		}},
	}
}

func TestRestoreRejectsUnsafeMeetingID(t *testing.T) {
	dir := t.TempDir()
	data := sampleBackupData()
	data.Meetings[0].ID = "../../escape"
	archivePath, _, err := createArchive(data, false, filepath.Join(dir, "meetings"), dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	_, err = restoreArchive(st, filepath.Join(dir, "meetings"), dir, archivePath, nil)
	if err == nil || !strings.Contains(err.Error(), "invalid meeting id") {
		t.Fatalf("err = %v", err)
	}
	meetings, _ := st.ListMeetings("", nil)
	if len(meetings) != 0 {
		t.Fatalf("meetings imported from hostile archive: %+v", meetings)
	}
	if fileExists(filepath.Join(dir, "escape")) {
		t.Fatal("escape folder created")
	}
}

func TestRestoreRejectsUnsafeFolderID(t *testing.T) {
	dir := t.TempDir()
	data := sampleBackupData()
	data.Folders[0].ID = "../../escape"
	archivePath, _, err := createArchive(data, false, filepath.Join(dir, "meetings"), dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	_ = st.DeleteFolder("00000000-0000-4000-8000-000000000001")
	_, err = restoreArchive(st, filepath.Join(dir, "meetings"), dir, archivePath, nil)
	if err == nil || !strings.Contains(err.Error(), "invalid folder id") {
		t.Fatalf("err = %v", err)
	}
	folders, _ := st.ListFolders()
	meetings, _ := st.ListMeetings("", nil)
	if len(folders) != 0 || len(meetings) != 0 {
		t.Fatalf("imported folders=%v meetings=%v", folders, meetings)
	}
}

func TestS3URLPathStyleForLocalEndpoint(t *testing.T) {
	settings := defaultBackup()
	settings.S3Endpoint = "http://127.0.0.1:9000"
	settings.S3Bucket = "meets"
	settings.S3Prefix = "backups"
	urlString, _, err := backup.S3URLString(backup.BackupSettings(settings), "a.zip")
	if err != nil {
		t.Fatal(err)
	}
	if urlString != "http://127.0.0.1:9000/meets/backups/a.zip" {
		t.Fatalf("url = %s", urlString)
	}

	settings.S3Endpoint = "https://s3.amazonaws.com"
	settings.S3Region = "eu-west-1"
	urlString, _, err = backup.S3URLString(backup.BackupSettings(settings), "a.zip")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(urlString, "https://meets.s3.") || !strings.HasSuffix(urlString, "/backups/a.zip") {
		t.Fatalf("virtual-host url = %s", urlString)
	}
}

func TestFolderUploadCopiesArchive(t *testing.T) {
	dir := t.TempDir()
	archivePath := filepath.Join(dir, "src.zip")
	if err := os.WriteFile(archivePath, []byte("zip-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	settings := defaultBackup()
	settings.Destination = "folder"
	settings.Folder = filepath.Join(dir, "dest")
	result, err := uploadBackup(settings, archivePath, "oatara-backup-x.zip", "2026-12-10T00:00:00Z")
	if err != nil {
		t.Fatal(err)
	}
	if result.Destination != "folder" || result.Bytes != 9 {
		t.Fatalf("result = %+v", result)
	}
	data, err := os.ReadFile(filepath.Join(dir, "dest", "oatara-backup-x.zip"))
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != "zip-bytes" {
		t.Fatalf("copied = %q", data)
	}
}

func TestWebDAVUploadCreatesFoldersAndPuts(t *testing.T) {
	var puts int
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "MKCOL":
			w.WriteHeader(http.StatusMethodNotAllowed)
		case "HEAD":
			w.Header().Set("Content-Length", "9")
			w.WriteHeader(http.StatusOK)
		case "PUT":
			puts++
			gotAuth = r.Header.Get("Authorization")
			body, _ := io.ReadAll(r.Body)
			if string(body) != "zip-bytes" {
				t.Errorf("body = %q", body)
			}
			w.WriteHeader(http.StatusCreated)
		default:
			t.Errorf("method = %s", r.Method)
		}
	}))
	defer srv.Close()

	dir := t.TempDir()
	archivePath := filepath.Join(dir, "src.zip")
	if err := os.WriteFile(archivePath, []byte("zip-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	settings := defaultBackup()
	settings.Destination = "webdav"
	settings.WebDAVURL = srv.URL
	settings.WebDAVPath = "oatara/backups"
	settings.WebDAVUsername = "ana"
	settings.WebDAVPassword = "secret"
	location, err := backup.PutWebDAV(backup.BackupSettings(settings), archivePath, "a.zip")
	if err != nil {
		t.Fatal(err)
	}
	if puts != 1 {
		t.Fatalf("puts = %d", puts)
	}
	if !strings.HasPrefix(gotAuth, "Basic ") {
		t.Fatalf("auth = %q", gotAuth)
	}
	if !strings.Contains(location, "/oatara/backups/a.zip") {
		t.Fatalf("location = %s", location)
	}
}

func TestRemoveMeetingDirGuards(t *testing.T) {
	root := t.TempDir()
	inside := filepath.Join(root, "m1")
	if err := os.MkdirAll(inside, 0o755); err != nil {
		t.Fatal(err)
	}
	removed, err := removeMeetingDir(root, inside)
	if err != nil || !removed {
		t.Fatalf("removed=%v err=%v", removed, err)
	}
	if fileExists(inside) {
		t.Fatal("inside dir still exists")
	}
	removed, err = removeMeetingDir(root, root)
	if err != nil || removed {
		t.Fatalf("root removed=%v err=%v", removed, err)
	}
	outside := t.TempDir()
	removed, err = removeMeetingDir(root, outside)
	if err != nil || removed {
		t.Fatalf("outside removed=%v err=%v", removed, err)
	}
	if !fileExists(outside) {
		t.Fatal("outside dir deleted")
	}
}

func TestStorageFoldersDetectsDropbox(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, "Dropbox"), 0o755); err != nil {
		t.Fatal(err)
	}
	folders := storageFolders(home)
	found := false
	for _, folder := range folders {
		if folder.ID == "dropbox" {
			found = folder.Available && strings.HasSuffix(folder.Path, filepath.Join("Dropbox", "Oatara"))
		}
	}
	if !found {
		t.Fatalf("folders = %+v", folders)
	}
}

func TestArchiveRoundTripChatsNotesAndStems(t *testing.T) {
	dir := t.TempDir()
	meetingsRoot := filepath.Join(dir, "meetings")
	store := seedBackupStore(t, meetingsRoot)
	if err := store.SetEnhancedSummary(backupTestID, "Enhanced text."); err != nil {
		t.Fatal(err)
	}
	audioDir := filepath.Join(meetingsRoot, backupTestID)
	if err := os.MkdirAll(audioDir, 0o755); err != nil {
		t.Fatal(err)
	}
	for stem, body := range map[string]string{"mic": "mic-bytes", "system": "sys-bytes"} {
		if err := os.WriteFile(filepath.Join(audioDir, stem+".wav"), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.ExecForTest(`INSERT INTO notes (id, title, body, created_at, updated_at, pinned, folder_id)
		VALUES ('note-1', 'Idea', 'Body text', '2026-01-10T11:00:00Z', '2026-01-10T11:05:00Z', 0, NULL)`); err != nil {
		t.Fatal(err)
	}
	conv, err := store.CreateConversation("library", "Budget chat")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.AppendChatTurn(conv.ID, "user", "What changed?", nil); err != nil {
		t.Fatal(err)
	}
	if _, err := store.AppendChatTurn(conv.ID, "assistant", "Scope changed.", nil); err != nil {
		t.Fatal(err)
	}

	data, err := store.ExportBackup()
	if err != nil {
		t.Fatal(err)
	}
	if len(data.Meetings) != 1 || data.Meetings[0].EnhancedSummary == nil || *data.Meetings[0].EnhancedSummary != "Enhanced text." {
		t.Fatalf("export enhanced summary = %+v", data.Meetings)
	}
	if len(data.Notes) != 1 || len(data.Conversations) != 1 || len(data.Conversations[0].Turns) != 2 {
		t.Fatalf("export notes/chats = %d notes, %+v conversations", len(data.Notes), data.Conversations)
	}
	archivePath, _, err := createArchive(data, true, meetingsRoot, dir, nil)
	if err != nil {
		t.Fatal(err)
	}

	restored, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer restored.CloseDB()
	outcome, err := restoreArchive(restored, meetingsRoot, dir, archivePath, nil)
	if err != nil {
		t.Fatal(err)
	}
	if outcome.Imported != 1 {
		t.Fatalf("outcome = %+v", outcome)
	}
	detail, err := restored.Detail(backupTestID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.EnhancedSummary == nil || *detail.EnhancedSummary != "Enhanced text." {
		t.Fatalf("restored enhanced summary = %v", detail.EnhancedSummary)
	}
	for stem, want := range map[string]string{"mic": "mic-bytes", "system": "sys-bytes"} {
		got, err := os.ReadFile(filepath.Join(audioDir, stem+".wav"))
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != want {
			t.Fatalf("%s stem = %q, want %q", stem, got, want)
		}
	}
	notes, err := restored.ListNotes()
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) != 1 || notes[0].Body != "Body text" {
		t.Fatalf("restored notes = %+v", notes)
	}
	turns, err := restored.ChatThread(conv.ID, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(turns) != 2 || turns[1].Content != "Scope changed." {
		t.Fatalf("restored turns = %+v", turns)
	}
}

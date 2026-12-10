package main

import (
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
	t.Cleanup(func() { st.db.Close() })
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
	folder, err := st.CreateFolder("Customers", "#8aa891", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetFolder(backupTestID, &folder.ID); err != nil {
		t.Fatal(err)
	}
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
	archivePath, _, err := CreateArchive(data, false, meetingsRoot, dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	restored, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer restored.db.Close()
	outcome, err := RestoreArchive(restored, meetingsRoot, archivePath, nil)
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
	if len(folders) != 1 || folders[0].Name != "Customers" {
		t.Fatalf("folders = %+v", folders)
	}

	again, err := RestoreArchive(restored, meetingsRoot, archivePath, nil)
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
	archivePath, _, err := CreateArchive(data, true, meetingsRoot, dir, &passphrase)
	if err != nil {
		t.Fatal(err)
	}

	restored, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer restored.db.Close()
	wrong := "wrong passphrase"
	if _, err := RestoreArchive(restored, meetingsRoot, archivePath, &wrong); err == nil {
		t.Fatal("wrong passphrase accepted")
	} else if !strings.Contains(err.Error(), "Wrong backup passphrase") {
		t.Fatalf("wrong-pass err = %v", err)
	}
	outcome, err := RestoreArchive(restored, meetingsRoot, archivePath, &passphrase)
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
			ID: folderID, Name: "Customers", Color: "#8aa891", SortOrder: 0,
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
	archivePath, _, err := CreateArchive(data, false, filepath.Join(dir, "meetings"), dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.db.Close()
	_, err = RestoreArchive(st, filepath.Join(dir, "meetings"), archivePath, nil)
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
	archivePath, _, err := CreateArchive(data, false, filepath.Join(dir, "meetings"), dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.db.Close()
	_, err = RestoreArchive(st, filepath.Join(dir, "meetings"), archivePath, nil)
	if err == nil || !strings.Contains(err.Error(), "invalid folder id") {
		t.Fatalf("err = %v", err)
	}
	folders, _ := st.ListFolders()
	meetings, _ := st.ListMeetings("", nil)
	if len(folders) != 0 || len(meetings) != 0 {
		t.Fatalf("imported folders=%v meetings=%v", folders, meetings)
	}
}

func TestSigV4MatchesAWSExample(t *testing.T) {
	bodyHash := "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072"
	signed := signV4("PUT", "examplebucket.s3.amazonaws.com", "/test%24file.text",
		[][2]string{
			{"date", "Fri, 24 May 2013 00:00:00 GMT"},
			{"x-amz-content-sha256", bodyHash},
			{"x-amz-date", "20130524T000000Z"},
			{"x-amz-storage-class", "REDUCED_REDUNDANCY"},
		},
		bodyHash, "us-east-1", "AKIAIOSFODNN7EXAMPLE",
		"wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "20130524T000000Z")
	if !strings.HasPrefix(signed.canonicalRequest, "PUT\n/test%24file.text\n\n") {
		t.Fatalf("canonical = %q", signed.canonicalRequest)
	}
	if !strings.Contains(signed.stringToSign, "9e0e90d9c76de8fa5b200d8c849cd5b8dc7a3be3951ddb7f6a76b4158342019d") {
		t.Fatalf("string to sign = %q", signed.stringToSign)
	}
	if !strings.HasSuffix(signed.authorization, "Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd") {
		t.Fatalf("authorization = %q", signed.authorization)
	}
}

func TestS3URLPathStyleForLocalEndpoint(t *testing.T) {
	settings := defaultBackup()
	settings.S3Endpoint = "http://127.0.0.1:9000"
	settings.S3Bucket = "meets"
	settings.S3Prefix = "backups"
	urlString, _, err := s3URLString(settings, "a.zip")
	if err != nil {
		t.Fatal(err)
	}
	if urlString != "http://127.0.0.1:9000/meets/backups/a.zip" {
		t.Fatalf("url = %s", urlString)
	}

	settings.S3Endpoint = "https://s3.amazonaws.com"
	settings.S3Region = "eu-west-1"
	urlString, _, err = s3URLString(settings, "a.zip")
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
	result, err := UploadBackup(settings, archivePath, "muesli-backup-x.zip", "2026-12-10T00:00:00Z")
	if err != nil {
		t.Fatal(err)
	}
	if result.Destination != "folder" || result.Bytes != 9 {
		t.Fatalf("result = %+v", result)
	}
	data, err := os.ReadFile(filepath.Join(dir, "dest", "muesli-backup-x.zip"))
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
	settings.WebDAVPath = "muesli/backups"
	settings.WebDAVUsername = "ana"
	settings.WebDAVPassword = "secret"
	location, err := putWebDAV(settings, archivePath, "a.zip")
	if err != nil {
		t.Fatal(err)
	}
	if puts != 1 {
		t.Fatalf("puts = %d", puts)
	}
	if !strings.HasPrefix(gotAuth, "Basic ") {
		t.Fatalf("auth = %q", gotAuth)
	}
	if !strings.Contains(location, "/muesli/backups/a.zip") {
		t.Fatalf("location = %s", location)
	}
}

func TestRemoveMeetingDirGuards(t *testing.T) {
	root := t.TempDir()
	inside := filepath.Join(root, "m1")
	if err := os.MkdirAll(inside, 0o755); err != nil {
		t.Fatal(err)
	}
	removed, err := RemoveMeetingDir(root, inside)
	if err != nil || !removed {
		t.Fatalf("removed=%v err=%v", removed, err)
	}
	if fileExists(inside) {
		t.Fatal("inside dir still exists")
	}
	removed, err = RemoveMeetingDir(root, root)
	if err != nil || removed {
		t.Fatalf("root removed=%v err=%v", removed, err)
	}
	outside := t.TempDir()
	removed, err = RemoveMeetingDir(root, outside)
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
	folders := StorageFolders(home)
	found := false
	for _, folder := range folders {
		if folder.ID == "dropbox" {
			found = folder.Available && strings.HasSuffix(folder.Path, filepath.Join("Dropbox", "Muesli"))
		}
	}
	if !found {
		t.Fatalf("folders = %+v", folders)
	}
}

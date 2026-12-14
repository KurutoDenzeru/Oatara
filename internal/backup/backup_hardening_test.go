package backup

import (
	"archive/zip"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"com.oatara.app/internal/store"
)

func stubPause(t *testing.T) {
	t.Helper()
	original := uploadPause
	uploadPause = func(int) {}
	t.Cleanup(func() { uploadPause = original })
}

func writeZipFile(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "src.zip")
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestWebDAVRetryThenVerify(t *testing.T) {
	stubPause(t)
	puts := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "MKCOL":
			w.WriteHeader(http.StatusMethodNotAllowed)
		case "PUT":
			puts++
			_, _ = io.Copy(io.Discard, r.Body)
			if puts < 3 {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			w.WriteHeader(http.StatusCreated)
		case "HEAD":
			w.Header().Set("Content-Length", "9")
			w.WriteHeader(http.StatusOK)
		default:
			t.Errorf("method = %s", r.Method)
		}
	}))
	defer srv.Close()

	settings := BackupSettings{WebDAVURL: srv.URL, WebDAVPath: "oatara", WebDAVUsername: "ana", WebDAVPassword: "secret"}
	location, err := PutWebDAV(settings, writeZipFile(t, "zip-bytes"), "a.zip")
	if err != nil {
		t.Fatal(err)
	}
	if puts != 3 {
		t.Fatalf("puts = %d, want 3 attempts", puts)
	}
	if !strings.Contains(location, "/oatara/a.zip") {
		t.Fatalf("location = %s", location)
	}
}

func TestS3StreamingPutAndVerify(t *testing.T) {
	var gotBody string
	var gotLength int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "PUT":
			gotLength = r.ContentLength
			body, _ := io.ReadAll(r.Body)
			gotBody = string(body)
			w.WriteHeader(http.StatusOK)
		case "HEAD":
			w.Header().Set("Content-Length", "9")
			w.WriteHeader(http.StatusOK)
		default:
			t.Errorf("method = %s", r.Method)
		}
	}))
	defer srv.Close()

	settings := BackupSettings{
		S3Endpoint: srv.URL, S3Region: "us-east-1", S3Bucket: "meets",
		S3AccessKey: "ak", S3Secret: "sk",
	}
	location, err := putS3(settings, writeZipFile(t, "zip-bytes"), "a.zip")
	if err != nil {
		t.Fatal(err)
	}
	if gotBody != "zip-bytes" {
		t.Fatalf("body = %q", gotBody)
	}
	if gotLength != 9 {
		t.Fatalf("content length = %d, want 9 streamed bytes", gotLength)
	}
	if !strings.Contains(location, "/meets/a.zip") {
		t.Fatalf("location = %s", location)
	}
}

func TestGitHubStreamingPutAndVerify(t *testing.T) {
	payload := "zip-bytes"
	gets := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "GET":
			gets++
			if gets == 1 {
				w.WriteHeader(http.StatusNotFound)
				_, _ = w.Write([]byte(`{"message":"Not Found"}`))
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"size": len(payload)})
		case "PUT":
			var body map[string]any
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Errorf("decode put body: %v", err)
			}
			decoded, err := base64.StdEncoding.DecodeString(body["content"].(string))
			if err != nil {
				t.Errorf("decode content: %v", err)
			}
			if string(decoded) != payload {
				t.Errorf("content = %q, want %q", decoded, payload)
			}
			if body["branch"] != "main" {
				t.Errorf("branch = %v, want main", body["branch"])
			}
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"content": map[string]any{"html_url": "https://example.com/a.zip"},
			})
		default:
			t.Errorf("method = %s", r.Method)
		}
	}))
	defer srv.Close()

	original := githubAPIBaseURL
	githubAPIBaseURL = srv.URL
	t.Cleanup(func() { githubAPIBaseURL = original })

	settings := BackupSettings{
		GithubOwner: "ana", GithubRepo: "backups", GithubBranch: "main", GithubToken: "tok",
	}
	location, err := putGitHub(settings, writeZipFile(t, payload), "a.zip")
	if err != nil {
		t.Fatal(err)
	}
	if location != "https://example.com/a.zip" {
		t.Fatalf("location = %s", location)
	}
	if gets != 2 {
		t.Fatalf("gets = %d, want sha check plus verification", gets)
	}
}

func TestPruneLocalBackupsKeepsNewest(t *testing.T) {
	dataDir := t.TempDir()
	dir := filepath.Join(dataDir, "backups")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for i := range 7 {
		name := filepath.Join(dir, "oatara-backup-2026010"+string(rune('1'+i))+"-000000.zip")
		if err := os.WriteFile(name, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "keep.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := PruneLocalBackups(dataDir, 5); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 6 {
		t.Fatalf("entries = %d, want 5 zips plus keep.txt", len(entries))
	}
	if _, err := os.Stat(filepath.Join(dir, "oatara-backup-20260101-000000.zip")); !os.IsNotExist(err) {
		t.Fatalf("oldest zip still present, stat err = %v", err)
	}
}

func TestArchiveSaltIsRandomPerArchive(t *testing.T) {
	saltOf := func() string {
		t.Helper()
		dir := t.TempDir()
		passphrase := "correct horse battery staple"
		archivePath, _, err := CreateArchive(store.BackupData{}, false, dir, dir, &passphrase)
		if err != nil {
			t.Fatal(err)
		}
		zr, err := zip.OpenReader(archivePath)
		if err != nil {
			t.Fatal(err)
		}
		defer zr.Close()
		for _, file := range zr.File {
			if file.Name != backupSaltName {
				continue
			}
			rc, err := file.Open()
			if err != nil {
				t.Fatal(err)
			}
			defer rc.Close()
			data, err := io.ReadAll(rc)
			if err != nil {
				t.Fatal(err)
			}
			return string(data)
		}
		t.Fatal("salt member missing")
		return ""
	}
	first, second := saltOf(), saltOf()
	if first == "" || first == second {
		t.Fatalf("salts = %q and %q, want two different random salts", first, second)
	}
}

func TestVerifyRemoteSizeMismatch(t *testing.T) {
	resp := &http.Response{StatusCode: http.StatusOK, ContentLength: 5}
	if err := verifyRemoteSize(resp, 9, "WebDAV"); err == nil {
		t.Fatal("mismatched size accepted")
	}
	resp.ContentLength = 9
	if err := verifyRemoteSize(resp, 9, "WebDAV"); err != nil {
		t.Fatalf("matching size rejected: %v", err)
	}
}

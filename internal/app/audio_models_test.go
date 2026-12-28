package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestParseLanguageID(t *testing.T) {
	code, err := parseLanguageID("run: ok\nlanguage: de index=1 p=0.99\n  name: German\n")
	if err != nil || code != "de" {
		t.Fatalf("code = %q, err = %v", code, err)
	}
	if _, err := parseLanguageID("run: ok\n"); err == nil {
		t.Fatal("missing language accepted")
	}
}

func TestParseVadSegments(t *testing.T) {
	segments, err := parseVadSegments("segment: 0 start=1600 end=3200 t0=0.100 t1=0.200\nsegment: 1 start=4800 end=6400 t0=0.300 t1=0.400\n")
	if err != nil {
		t.Fatal(err)
	}
	if len(segments) != 2 || segments[0][0] != 0.1 || segments[1][1] != 0.4 {
		t.Fatalf("segments = %+v", segments)
	}
}

func resetAudioCatalogForTest(t *testing.T, specs []audioModelSpec) {
	t.Helper()
	audioCatalogState.Lock()
	oldSpecs := audioCatalogState.specs
	oldNext := audioCatalogState.next
	audioCatalogState.specs = append([]audioModelSpec(nil), specs...)
	audioCatalogState.next = time.Now().Add(time.Hour)
	audioCatalogState.Unlock()
	t.Cleanup(func() {
		audioCatalogState.Lock()
		audioCatalogState.specs = oldSpecs
		audioCatalogState.next = oldNext
		audioCatalogState.Unlock()
	})
}

func TestAudioModelsStatus(t *testing.T) {
	resetAudioCatalogForTest(t, audioModelSpecs)
	root := t.TempDir()
	status := AudioModelsStatus(root)
	if len(status) != 2 || status[0].Role != "vad" || status[1].Role != "langid" {
		t.Fatalf("status = %+v", status)
	}
	if status[0].Installed || status[1].Installed {
		t.Fatalf("empty root reports installed: %+v", status)
	}
}

func TestAudioModelCatalogUsesNewestFilesAndOrder(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"models": []map[string]any{
				{
					"role": "langid", "name": "Lang", "repository": "org/lang", "quant": "F16",
					"files": map[string]any{"F16": map[string]any{"filename": "lang-F16.gguf", "size": 42}},
				},
				{
					"role": "vad", "name": "Vad", "repository": "org/vad", "quant": "F32",
					"files": map[string]any{"F32": map[string]any{"filename": "vad-F32.gguf", "size": 21}},
				},
			},
		})
	}))
	defer server.Close()
	oldURL := audioCatalogURL
	audioCatalogURL = server.URL
	t.Cleanup(func() { audioCatalogURL = oldURL })
	audioCatalogState.Lock()
	audioCatalogState.specs = nil
	audioCatalogState.next = time.Time{}
	audioCatalogState.Unlock()

	specs := audioModelSpecsFor(true)
	if len(specs) != 2 || specs[0].Role != "vad" || specs[0].File != "vad-F32.gguf" || specs[1].File != "lang-F16.gguf" {
		t.Fatalf("specs = %+v", specs)
	}
}

func TestAudioModelPathUsesRoleDirAndRemove(t *testing.T) {
	resetAudioCatalogForTest(t, audioModelSpecs)
	root := t.TempDir()
	spec := audioModelSpecs[0]
	dir := audioModelDir(root, spec.Role)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, spec.File), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	status := AudioModelsStatus(root)
	if !status[0].Installed {
		t.Fatalf("status = %+v", status)
	}
	if err := RemoveAudioModel(root, spec.Role); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("role dir still exists: %v", err)
	}
}

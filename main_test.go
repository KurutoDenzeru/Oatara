package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"com.oatara.app/internal/audio"
)

func TestConfigureLinuxDisplaySelectsWayland(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("Linux display selection")
	}
	t.Setenv("WAYLAND_DISPLAY", "wayland-0")
	t.Setenv("GDK_BACKEND", "")
	configureLinuxDisplay()
	if got := os.Getenv("GDK_BACKEND"); got != "wayland" {
		t.Fatalf("GDK_BACKEND = %q, want wayland", got)
	}
	t.Setenv("GDK_BACKEND", "x11")
	configureLinuxDisplay()
	if got := os.Getenv("GDK_BACKEND"); got != "x11" {
		t.Fatalf("GDK_BACKEND override = %q, want x11", got)
	}
}

func TestValidNoteAssetName(t *testing.T) {
	valid := []string{
		"df603f2d-4958-49ae-852c-bb39668a7e55.png",
		"snap-55e5d3a3-84f8-4506-9175-0f68994c27a4.webp",
		"snap-d330201a-7b01-4954-9e27-2d9a1f2022ce.jpg",
	}
	for _, name := range valid {
		if !validNoteAssetName(name) {
			t.Errorf("validNoteAssetName(%q) = false, want true", name)
		}
	}
	invalid := []string{
		"../snap-55e5d3a3-84f8-4506-9175-0f68994c27a4.webp",
		"snap-not-a-uuid.webp",
		"55e5d3a3-84f8-4506-9175-0f68994c27a4.exe",
		"notes.txt",
		"snap-55e5d3a3-84f8-4506-9175-0f68994c27a4",
	}
	for _, name := range invalid {
		if validNoteAssetName(name) {
			t.Errorf("validNoteAssetName(%q) = true, want false", name)
		}
	}
}

func TestValidNoteAssetPath(t *testing.T) {
	valid := []string{
		"snapshots/55e5d3a3-84f8-4506-9175-0f68994c27a4/snap-55e5d3a3-84f8-4506-9175-0f68994c27a4.webp",
		"df603f2d-4958-49ae-852c-bb39668a7e55.png",
	}
	for _, name := range valid {
		if !validNoteAssetPath(name) {
			t.Errorf("validNoteAssetPath(%q) = false, want true", name)
		}
	}
	invalid := []string{
		"snapshots/../snap-55e5d3a3-84f8-4506-9175-0f68994c27a4.webp",
		"snapshots/m1/snap-not-a-uuid.webp",
		"snapshots/m1/55e5d3a3-84f8-4506-9175-0f68994c27a4.webp",
		"notes/snap-55e5d3a3-84f8-4506-9175-0f68994c27a4.webp",
	}
	for _, name := range invalid {
		if validNoteAssetPath(name) {
			t.Errorf("validNoteAssetPath(%q) = true, want false", name)
		}
	}
}

func TestValidDictationFileID(t *testing.T) {
	valid := []string{
		"00000000-0000-4000-8000-000000000001",
		"df603f2d-4958-49ae-852c-bb39668a7e55",
	}
	for _, id := range valid {
		if !validDictationFileID(id) {
			t.Errorf("validDictationFileID(%q) = false, want true", id)
		}
	}
	invalid := []string{
		"../df603f2d-4958-49ae-852c-bb39668a7e55",
		"df603f2d-4958-49ae-852c-bb39668a7e55/extra",
		"df603f2d-4958-49ae-852c-bb39668a7e55.wav",
		"not-a-uuid",
		"",
	}
	for _, id := range invalid {
		if validDictationFileID(id) {
			t.Errorf("validDictationFileID(%q) = true, want false", id)
		}
	}
}

func TestMeetingAudioMiddlewareTranscodesFlac(t *testing.T) {
	root := t.TempDir()
	id := "00000000-0000-4000-8000-000000000021"
	dir := filepath.Join(root, id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	wav := filepath.Join(dir, "mixed.wav")
	samples := make([]float32, 1600)
	for i := range samples {
		samples[i] = 0.25
	}
	if err := audio.WriteMono(wav, 16000, samples); err != nil {
		t.Fatal(err)
	}
	if converted, err := audio.ConvertWavToFlac(wav); err != nil || !converted {
		t.Fatalf("convert = %v, %v", converted, err)
	}
	handler := meetingAudioMiddleware(root)(http.NotFoundHandler())
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/meeting-audio/"+id, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Content-Type"); got != "audio/wav" {
		t.Fatalf("content type = %q, want audio/wav", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "mixed.playback.wav")); err != nil {
		t.Fatalf("playback cache missing: %v", err)
	}
}

func TestDictationAudioMiddleware(t *testing.T) {
	root := t.TempDir()
	keptID := "00000000-0000-4000-8000-000000000011"
	recoveryID := "00000000-0000-4000-8000-000000000012"
	for _, dir := range []string{"kept", "recovery"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "kept", keptID+".wav"), []byte("RIFF"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "recovery", recoveryID+".wav"), []byte("RIFF"), 0o600); err != nil {
		t.Fatal(err)
	}
	handler := dictationAudioMiddleware(root)(http.NotFoundHandler())
	for _, id := range []string{keptID, recoveryID} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/dictation-audio/"+id, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("%s status = %d, want 200", id, rec.Code)
		}
		if got := rec.Header().Get("Content-Type"); got != "audio/wav" {
			t.Fatalf("%s content type = %q", id, got)
		}
	}
	for _, path := range []string{
		"/dictation-audio/00000000-0000-4000-8000-000000000013",
		"/dictation-audio/../" + keptID,
		"/dictation-audio/not-a-uuid",
	} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, want 404", path, rec.Code)
		}
	}
}

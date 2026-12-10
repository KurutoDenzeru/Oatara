package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestPipelineRecordStopE2E records real mic audio for a few seconds,
// stops, and waits for the auto-finish pipeline (transcribe, then notes).
// Gated: needs a microphone and a models root with an installed family.
//
// Run locally with:
//
//	source apps/Muesli/build-whisper.sh
//	MUESLI_TEST_PIPELINE=1 MUESLI_TEST_MODELS_ROOT=/path/to/models go test -run TestPipelineRecordStopE2E -v .
func TestPipelineRecordStopE2E(t *testing.T) {
	if os.Getenv("MUESLI_TEST_PIPELINE") == "" {
		t.Skip("set MUESLI_TEST_PIPELINE=1 to run the real pipeline test")
	}
	modelsRoot := os.Getenv("MUESLI_TEST_MODELS_ROOT")
	if modelsRoot == "" {
		t.Skip("set MUESLI_TEST_MODELS_ROOT to a models root")
	}
	dir := t.TempDir()
	store, err := openStore(filepath.Join(dir, "muesli.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.db.Close()

	settings := defaultSettings()
	parakeet := string(FamilyParakeet)
	settings.ForceFamily = &parakeet
	settings.LiveTranscript = true
	settings.RecordSystem = true
	settings.Onboarded = true
	settingsPath := filepath.Join(dir, "settings.json")
	state := NewAppState(store, settings, settingsPath, modelsRoot, filepath.Join(dir, "meetings"), dir)
	state.Dialog = nil

	status, err := state.StartRecordingCmd(StartOptions{})
	if err != nil {
		t.Fatalf("start: %v", err)
	}
	if status.MeetingID == nil {
		t.Fatal("no meeting id")
	}
	id := *status.MeetingID
	t.Logf("recording %s", id)

	// Past one 8s live window so the live recognizer opens and decodes.
	time.Sleep(11 * time.Second)

	if _, err := state.StopRecordingCmd(); err != nil {
		t.Fatalf("stop: %v", err)
	}

	deadline := time.Now().Add(120 * time.Second)
	for time.Now().Before(deadline) {
		detail, err := store.Detail(id)
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("status=%q segments=%d", detail.Status, len(detail.Segments))
		switch detail.Status {
		case "done", "summarized", "ready", "error", "failed":
			mixed := filepath.Join(dir, "meetings", id, "mixed.wav")
			if _, err := os.Stat(mixed); err != nil {
				t.Fatalf("mixed.wav missing: %v", err)
			}
			return
		}
		time.Sleep(2 * time.Second)
	}
	t.Fatal("pipeline did not reach a terminal status in 120s")
}

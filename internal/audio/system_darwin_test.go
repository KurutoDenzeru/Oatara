//go:build darwin

package audio

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestSystemCaptureReceivesAudio starts a real SCStream capture and checks
// that audio buffers arrive. Gated because it needs Screen Recording
// permission and a running audio session on the host.
//
// Run locally with: OATARA_TEST_SYSAUDIO=1 go test -run TestSystemCaptureReceivesAudio ./...
func TestSystemCaptureReceivesAudio(t *testing.T) {
	if os.Getenv("OATARA_TEST_SYSAUDIO") == "" {
		t.Skip("set OATARA_TEST_SYSAUDIO=1 to run the real capture test")
	}
	tx := make(chan Chunk, 64)
	levels := &Levels{}
	stop, err := startSystemCapture(tx, levels, nil)
	if err != nil {
		t.Skipf("system capture unavailable on this host: %v", err)
	}
	defer stop()

	deadline := time.Now().Add(4 * time.Second)
	var chunks int
	var totalSamples int
	for time.Now().Before(deadline) {
		select {
		case chunk := <-tx:
			if chunk.Source != systemSource {
				t.Fatalf("chunk source = %v, want system", chunk.Source)
			}
			if chunk.SampleRate != systemCaptureSampleRate {
				t.Fatalf("chunk rate = %d, want %d", chunk.SampleRate, systemCaptureSampleRate)
			}
			chunks++
			totalSamples += len(chunk.Samples)
		case <-time.After(250 * time.Millisecond):
		}
	}
	if chunks == 0 {
		t.Fatal("no system audio chunks received in 4s")
	}
	t.Logf("received %d chunks, %d samples at %d Hz", chunks, totalSamples, systemCaptureSampleRate)
}

// TestRecorderSystemOnlyE2E records system audio alone through the sink
// and mix, then checks system.flac and mixed.flac land on disk with samples.
func TestRecorderSystemOnlyE2E(t *testing.T) {
	if os.Getenv("OATARA_TEST_SYSAUDIO") == "" {
		t.Skip("set OATARA_TEST_SYSAUDIO=1 to run the real capture test")
	}
	dir := t.TempDir()
	recorder := &Recorder{levels: &Levels{}}
	recorder.systemOn.Store(true)
	go func() {
		time.Sleep(3 * time.Second)
		recorder.stopFlag.Store(true)
	}()
	rec, err := runRecorder(RecordingOptions{Dir: dir, System: true}, recorder)
	if err != nil {
		t.Fatalf("runRecorder: %v (warnings: %v)", err, rec.Warnings)
	}
	for _, name := range []string{"system.flac", "mixed.flac"} {
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil {
			t.Fatalf("%s missing: %v (warnings: %v)", name, err, rec.Warnings)
		}
		if info.Size() <= 44 {
			t.Fatalf("%s has no samples (size %d)", name, info.Size())
		}
	}
	if rec.DurationMs == 0 {
		t.Fatal("duration is 0")
	}
	t.Logf("duration %dms warnings %v", rec.DurationMs, rec.Warnings)
}

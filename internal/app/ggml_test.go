package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestTranscribeGgmlRealModel transcribes the bundled JFK sample with a
// real ggml model. Gated: needs the whisper.cpp libraries built
// (scripts/build-whisper.sh) and a model file on disk.
//
// Run locally with:
//
//	source scripts/build-whisper.sh
//	MUESLI_TEST_GGML_MODEL=/path/to/ggml-tiny.en.bin go test -run TestTranscribeGgmlRealModel .
func TestTranscribeGgmlRealModel(t *testing.T) {
	model := os.Getenv("MUESLI_TEST_GGML_MODEL")
	if model == "" {
		t.Skip("set MUESLI_TEST_GGML_MODEL to a ggml .bin file")
	}
	if _, err := os.Stat(model); err != nil {
		t.Skipf("model missing: %v", err)
	}
	wav := filepath.Join("third_party", "whisper.cpp", "samples", "jfk.wav")
	if _, err := os.Stat(wav); err != nil {
		t.Skipf("sample missing: %v", err)
	}
	var lastDone, lastTotal uint32
	segments, err := TranscribeGgml(wav, model, "en", func(done, total uint32) {
		lastDone, lastTotal = done, total
	})
	if err != nil {
		t.Fatalf("TranscribeGgml: %v", err)
	}
	if len(segments) == 0 {
		t.Fatal("no segments from the JFK sample")
	}
	joined := strings.Join(segmentTexts(segments), " ")
	if !strings.Contains(strings.ToLower(joined), "fellow") {
		t.Fatalf("unexpected transcript: %q", joined)
	}
	if lastDone != 100 || lastTotal != 100 {
		t.Fatalf("final progress = %d/%d, want 100/100", lastDone, lastTotal)
	}
	t.Logf("segments: %+v", segments)
}

func segmentTexts(segments []RawSegment) []string {
	out := make([]string, len(segments))
	for i, segment := range segments {
		out[i] = segment.Text
	}
	return out
}

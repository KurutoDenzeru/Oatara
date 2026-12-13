package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestRealSherpaTranscribe transcribes the bundled JFK sample with a real
// sherpa model directory. Gated on MUESLI_TEST_SHERPA_MODEL_DIR (a model
// root containing family folders, e.g. a data dir models folder) and
// MUESLI_TEST_SHERPA_FAMILY (family id, default parakeet).
func TestRealSherpaTranscribe(t *testing.T) {
	root := os.Getenv("MUESLI_TEST_SHERPA_MODEL_DIR")
	if root == "" {
		t.Skip("set MUESLI_TEST_SHERPA_MODEL_DIR to a models root")
	}
	familyID := os.Getenv("MUESLI_TEST_SHERPA_FAMILY")
	if familyID == "" {
		familyID = "nemo-parakeet-tdt-0.6b-v3-int8"
	}
	var family Family
	found := false
	for _, candidate := range AllFamilies() {
		if candidate.ID() == familyID {
			family = candidate
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("unknown family %q", familyID)
	}
	dir := filepath.Join(root, familyID)
	files, err := ResolveModelFiles(dir, family)
	if err != nil {
		// Market layout: <root>/market/<author>/<repo>.
		entries, readErr := filepath.Glob(filepath.Join(root, "market", "*", "*"))
		if readErr != nil || len(entries) == 0 {
			t.Fatalf("resolve %s: %v", dir, err)
		}
		files, err = ResolveModelFiles(entries[0], family)
		if err != nil {
			t.Fatalf("resolve market %s: %v", entries[0], err)
		}
	}
	wav := os.Getenv("MUESLI_TEST_WAV")
	if wav == "" {
		wav = filepath.Join("..", "..", "third_party", "whisper.cpp", "samples", "jfk.wav")
	}
	lang := os.Getenv("MUESLI_TEST_SHERPA_LANG")
	if lang == "" {
		lang = "en"
	}
	segments, err := Transcribe(wav, files, family, lang, nil)
	if err != nil {
		t.Fatalf("Transcribe: %v", err)
	}
	if len(segments) == 0 {
		t.Fatal("no segments")
	}
	joined := strings.Join(segmentTexts(segments), " ")
	t.Logf("transcript: %q", joined)
	expect := os.Getenv("MUESLI_TEST_EXPECT")
	if expect == "" {
		expect = "fellow"
	}
	if !strings.Contains(strings.ToLower(joined), strings.ToLower(expect)) {
		t.Fatalf("unexpected transcript: %q", joined)
	}
}

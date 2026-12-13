package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestNanoDecodeProbe(t *testing.T) {
	dir := os.Getenv("MUESLI_TEST_NANO_DIR")
	if dir == "" {
		t.Skip("set MUESLI_TEST_NANO_DIR")
	}
	files, err := ResolveModelFiles(dir, FamilyCohereNano)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	wav := filepath.Join(dir, "test_wavs", "ar_eg-1672__row_000408.wav")
	segs, err := Transcribe(wav, files, FamilyCohereNano, "ar", nil)
	if err != nil {
		t.Fatalf("transcribe: %v", err)
	}
	joined := ""
	for _, s := range segs {
		joined += s.Text + " "
	}
	t.Logf("segments=%d text=%q", len(segs), joined)
	if len(segs) == 0 {
		t.Fatal("no segments")
	}
}

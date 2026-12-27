package app

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestTranscribeGGUFBridge(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell stub test")
	}
	binDir := t.TempDir()
	script := `#!/bin/sh
if [ "$1" = "-c" ]; then
  exit 0
fi
cat >/dev/null
printf '{"segments":[{"startMs":0,"endMs":1000,"text":"gguf"}]}'
`
	if err := os.WriteFile(filepath.Join(binDir, "python3"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir)

	wav := filepath.Join(t.TempDir(), "sample.wav")
	if err := WriteMono(wav, TargetRate, []float32{0.1, -0.1}); err != nil {
		t.Fatal(err)
	}
	segments, err := TranscribeGGUF(wav, "/tmp/model", "en", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(segments) != 1 || segments[0].Text != "gguf" {
		t.Fatalf("segments = %+v", segments)
	}
}

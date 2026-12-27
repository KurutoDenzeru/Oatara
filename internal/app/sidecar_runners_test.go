package app

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
)

func TestSidecarRunnersPinCompatibleDependencies(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell stub test")
	}
	binDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(binDir, "python3"), []byte("#!/bin/sh\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(binDir, "uv"), []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir)

	nemoPath, nemoArgs, err := nemoRunner()
	if err != nil {
		t.Fatal(err)
	}
	if nemoPath != filepath.Join(binDir, "uv") || !slices.Contains(nemoArgs, "torch>=2.7,<2.16") {
		t.Fatalf("nemo runner = %s %v", nemoPath, nemoArgs)
	}

	ct2Path, ct2Args, err := ctranslate2Runner()
	if err != nil {
		t.Fatal(err)
	}
	if ct2Path != filepath.Join(binDir, "uv") || !slices.Contains(ct2Args, "av<19") {
		t.Fatalf("ctranslate2 runner = %s %v", ct2Path, ct2Args)
	}
}

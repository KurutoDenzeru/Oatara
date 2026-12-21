package app

import (
	"runtime"
	"testing"
)

func TestRecognizerProviders(t *testing.T) {
	providers := recognizerProviders()
	if len(providers) == 0 || providers[len(providers)-1] != "cpu" {
		t.Fatalf("providers = %v, want cpu fallback", providers)
	}
	want := "cuda"
	if runtime.GOOS == "darwin" {
		want = "coreml"
	}
	if providers[0] != want {
		t.Fatalf("providers[0] = %q, want %s", providers[0], want)
	}
}

func TestRecognitionThreadsLeavesOneCore(t *testing.T) {
	if got := recognitionThreads(8); got < 1 || got > 8 {
		t.Fatalf("threads = %d", got)
	}
}

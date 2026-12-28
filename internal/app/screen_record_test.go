package app

import (
	"reflect"
	"testing"
)

func TestScreenRecordingMuxArgs(t *testing.T) {
	args := screenRecordingMuxArgs("screen.mov", "mixed.flac", "out.mp4")
	want := []string{"-y", "-i", "screen.mov", "-i", "mixed.flac", "-c:v", "copy", "-c:a", "aac", "-shortest", "out.mp4"}
	if !reflect.DeepEqual(args, want) {
		t.Fatalf("args = %q", args)
	}
}

func TestScreenRecordingStatusInactive(t *testing.T) {
	state := &AppState{DataDir: t.TempDir()}
	if status := state.ScreenRecordingStatusCmd(); status.Active {
		t.Fatalf("status = %+v", status)
	}
	if _, err := state.StopScreenRecordingCmd(); err == nil {
		t.Fatal("stopping inactive screen recording succeeded")
	}
}

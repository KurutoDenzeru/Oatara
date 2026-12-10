//go:build darwin

package main

import "testing"

// The frontend compares platform names against the Tauri-era values
// (macos, windows, linux). A darwin answer silently disables system
// audio, glass materials, and the Screen Recording banner.
func TestPlatformNameDarwin(t *testing.T) {
	state := &AppState{}
	if got := state.Platform(); got != "macos" {
		t.Fatalf("Platform() = %q, want macos", got)
	}
}

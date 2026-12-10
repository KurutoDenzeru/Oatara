//go:build darwin

package main

// System audio capture on macOS needs ScreenCaptureKit. The Go backend for
// ScreenCaptureKit lands in a later slice. The recorder treats this error
// as a warning and carries the meeting on the microphone, same as the Rust
// fallback path.

import "fmt"

func startSystemCapture(tx chan<- Chunk, levels *Levels) (func(), error) {
	return nil, fmt.Errorf("Screen Recording permission is required for system audio (macOS system capture pending)")
}

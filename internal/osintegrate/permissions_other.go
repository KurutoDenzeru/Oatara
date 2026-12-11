//go:build !darwin

package osintegrate

// ScreenRecordingGranted is macOS-only. Other platforms record system audio
// through their own capture path and need no screen permission here.
func ScreenRecordingGranted() bool {
	return false
}

// RequestScreenRecording is macOS-only.
func RequestScreenRecording() bool {
	return false
}

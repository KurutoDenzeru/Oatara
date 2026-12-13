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

// MicrophoneGranted is always true off macOS: no equivalent TCC prompt exists.
func MicrophoneGranted() bool {
	return true
}

// RequestMicrophone is a no-op off macOS.
func RequestMicrophone() bool {
	return true
}

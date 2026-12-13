//go:build !darwin

package osintegrate

// ScreenRecordingGranted is always true off macOS: system audio uses each
// platform's own capture path (WASAPI loopback, PulseAudio monitor) and
// no screen permission gates it.
func ScreenRecordingGranted() bool {
	return true
}

// RequestScreenRecording is a no-op off macOS.
func RequestScreenRecording() bool {
	return true
}

// MicrophoneGranted is always true off macOS: no equivalent TCC prompt exists.
func MicrophoneGranted() bool {
	return true
}

// RequestMicrophone is a no-op off macOS.
func RequestMicrophone() bool {
	return true
}

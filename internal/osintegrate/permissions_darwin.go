//go:build darwin

package osintegrate

/*
#cgo LDFLAGS: -framework CoreGraphics
extern int CGPreflightScreenCaptureAccess(void);
extern int CGRequestScreenCaptureAccess(void);
*/
import "C"

// ScreenRecordingGranted reports the Screen Recording permission state.
func ScreenRecordingGranted() bool {
	return C.CGPreflightScreenCaptureAccess() != 0
}

// RequestScreenRecording asks for Screen Recording access. macOS shows the
// system alert once per app; later calls return the recorded decision.
func RequestScreenRecording() bool {
	return C.CGRequestScreenCaptureAccess() != 0
}

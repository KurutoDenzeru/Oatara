//go:build darwin

package osintegrate

/*
#cgo LDFLAGS: -framework CoreGraphics -framework AVFoundation
#import <AVFoundation/AVFoundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <dispatch/dispatch.h>

static int muesliScreenGranted(void) {
	return CGPreflightScreenCaptureAccess() ? 1 : 0;
}

static int muesliRequestScreen(void) {
	return CGRequestScreenCaptureAccess() ? 1 : 0;
}

static int muesliMicAuthorized(void) {
	return [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio] == AVAuthorizationStatusAuthorized;
}

static int muesliRequestMic(void) {
	dispatch_semaphore_t sem = dispatch_semaphore_create(0);
	__block int granted = 0;
	[AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio
		completionHandler:^(BOOL g) { granted = g ? 1 : 0; dispatch_semaphore_signal(sem); }];
	if (dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 30 * (long long)NSEC_PER_SEC)) != 0) {
		return 0;
	}
	return granted;
}
*/
import "C"

// ScreenRecordingGranted reports the Screen Recording permission state.
func ScreenRecordingGranted() bool {
	return C.muesliScreenGranted() != 0
}

// RequestScreenRecording asks for Screen Recording access. macOS shows the
// system alert once per app; later calls return the recorded decision.
func RequestScreenRecording() bool {
	return C.muesliRequestScreen() != 0
}

// MicrophoneGranted reports the TCC microphone decision for this app.
func MicrophoneGranted() bool {
	return C.muesliMicAuthorized() != 0
}

// RequestMicrophone asks for microphone access and reports the decision.
func RequestMicrophone() bool {
	return C.muesliRequestMic() != 0
}

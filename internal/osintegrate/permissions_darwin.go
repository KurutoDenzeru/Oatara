//go:build darwin

package osintegrate

/*
#cgo LDFLAGS: -framework CoreGraphics -framework AVFoundation
#import <AVFoundation/AVFoundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <dispatch/dispatch.h>

static int oataraScreenGranted(void) {
	return CGPreflightScreenCaptureAccess() ? 1 : 0;
}

static int oataraRequestScreen(void) {
	return CGRequestScreenCaptureAccess() ? 1 : 0;
}

static int oataraMicAuthorized(void) {
	return [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio] == AVAuthorizationStatusAuthorized;
}

static int oataraRequestMic(void) {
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
	return C.oataraScreenGranted() != 0
}

// RequestScreenRecording asks for Screen Recording access. macOS shows the
// system alert once per app; later calls return the recorded decision.
func RequestScreenRecording() bool {
	return C.oataraRequestScreen() != 0
}

// MicrophoneGranted reports the TCC microphone decision for this app.
func MicrophoneGranted() bool {
	return C.oataraMicAuthorized() != 0
}

// RequestMicrophone asks for microphone access and reports the decision.
func RequestMicrophone() bool {
	return C.oataraRequestMic() != 0
}

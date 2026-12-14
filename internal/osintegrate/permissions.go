package osintegrate

// macOS permission checks for audio capture.

import (
	"com.oatara.app/internal/audio"
	"os/exec"
	"runtime"
)

// Permissions is the current OS permission snapshot for the UI.
type Permissions struct {
	ScreenRecording  bool `json:"screenRecording"`
	Microphone       bool `json:"microphone"`
	MicrophoneDevice bool `json:"microphoneDevice"`
}

// PermissionStatus reads screen recording access and input device presence.
func PermissionStatus() Permissions {
	return Permissions{
		ScreenRecording:  ScreenRecordingGranted(),
		Microphone:       MicrophoneGranted(),
		MicrophoneDevice: HasInputDevice(),
	}
}

// HasInputDevice reports whether a default input device exists.
func HasInputDevice() bool {
	return len(audio.InputDevices()) > 0
}

// OpenScreenRecordingSettings puts the app in the Screen Recording list and
// opens the matching pane when access is not already granted.
func OpenScreenRecordingSettings() Permissions {
	p := PermissionStatus()
	if runtime.GOOS == "darwin" && !p.ScreenRecording {
		// CGRequest re-queries TCC; CGPreflight can stay cached at its
		// first answer for the life of the process, so a user who just
		// toggled the switch would still read "not granted" here.
		if RequestScreenRecording() {
			p.ScreenRecording = true
			return p
		}
		_ = exec.Command("open", "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture").Start()
	}
	return p
}

// OpenCalendarSettings opens Privacy > Calendars.
func OpenCalendarSettings() {
	if runtime.GOOS == "darwin" {
		_ = exec.Command("open", "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars").Start()
	}
}

// OpenInternetAccounts opens System Settings > Internet Accounts, where
// Google, Microsoft, and iCloud calendars are added for every app.
func OpenInternetAccounts() {
	if runtime.GOOS == "darwin" {
		_ = exec.Command("open", "x-apple.systempreferences:com.apple.preferences.internetaccounts").Start()
	}
}

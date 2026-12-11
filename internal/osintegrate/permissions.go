package osintegrate

// macOS permission checks for audio capture. Port of
// src-tauri/src/permissions.rs.

import (
	"com.muesli.app/internal/audio"
	"os/exec"
	"runtime"
)

// Permissions is the current OS permission snapshot for the UI.
type Permissions struct {
	ScreenRecording  bool `json:"screenRecording"`
	MicrophoneDevice bool `json:"microphoneDevice"`
}

// PermissionStatus reads screen recording access and input device presence.
func PermissionStatus() Permissions {
	return Permissions{
		ScreenRecording:  ScreenRecordingGranted(),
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
	if runtime.GOOS == "darwin" {
		if !RequestScreenRecording() {
			_ = exec.Command("open", "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture").Start()
		}
	}
	return PermissionStatus()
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

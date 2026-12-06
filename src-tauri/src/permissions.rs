//! macOS permission checks for audio capture.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Permissions {
    /// Screen Recording, needed for system audio.
    pub screen_recording: bool,
    /// A default input device exists. macOS asks for microphone access on the
    /// first capture attempt, so this is the only state we can read up front.
    pub microphone_device: bool,
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

pub fn status() -> Permissions {
    Permissions {
        screen_recording: screen_recording_granted(),
        microphone_device: has_input_device(),
    }
}

#[cfg(target_os = "macos")]
pub fn screen_recording_granted() -> bool {
    // SAFETY: both functions are side-effect free apart from the request prompt.
    unsafe { CGPreflightScreenCaptureAccess() }
}

#[cfg(not(target_os = "macos"))]
pub fn screen_recording_granted() -> bool {
    false
}

/// Puts the app in the Screen Recording list and opens the matching pane.
///
/// `CGRequestScreenCaptureAccess` only shows the system alert once per app. When
/// macOS already recorded a decision it returns immediately, so opening System
/// Settings is the only way to let the user change it.
pub fn open_screen_recording_settings() -> Permissions {
    #[cfg(target_os = "macos")]
    {
        let granted = unsafe { CGRequestScreenCaptureAccess() };
        if !granted {
            let _ = std::process::Command::new("open")
                .arg(
                    "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
                )
                .status();
        }
    }
    status()
}

/// Opens Privacy > Calendars. macOS prompts once, so this is the way back
/// after a denial.
pub fn open_calendar_settings() {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars")
            .status();
    }
}

/// Opens System Settings > Internet Accounts, where Google, Microsoft, and
/// iCloud calendars are added for every app, including this one.
pub fn open_internet_accounts() {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preferences.internetaccounts")
            .status();
    }
}

pub fn has_input_device() -> bool {
    use cpal::traits::HostTrait;
    cpal::default_host().default_input_device().is_some()
}

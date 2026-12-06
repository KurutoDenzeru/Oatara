//! Meeting detection from the macOS window list.
//!
//! Owner names identify native apps; window titles identify browser tabs. Title
//! text requires Screen Recording permission, which the app requests anyway for
//! system audio, so detection degrades to app-only when the user declines.

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedMeeting {
    pub app: String,
    pub window: String,
}

const BROWSERS: &[&str] = &[
    "google chrome",
    "chrome",
    "safari",
    "microsoft edge",
    "brave browser",
    "arc",
    "firefox",
    "vivaldi",
    "opera",
];

/// Match a window against the meeting apps version 1 supports.
pub fn classify(owner: &str, title: &str) -> Option<&'static str> {
    let owner = owner.trim().to_lowercase();
    let title_lower = title.trim().to_lowercase();
    let title = title_lower.as_str();

    if owner.contains("zoom") {
        let looks_like_meeting = title.contains("zoom meeting")
            || title.contains("zoom webinar")
            || title.contains("meeting room")
            || title.contains("waiting room")
            || title.contains("screen sharing");
        if looks_like_meeting {
            return Some("Zoom");
        }
        return None;
    }

    if owner.contains("microsoft teams") || owner.contains("msteams") {
        // Teams titles look like "Design sync | Microsoft Teams" for a meeting
        // and "Chat | Microsoft Teams" for everything else.
        let section = title
            .split('|')
            .next()
            .unwrap_or_default()
            .trim()
            .to_lowercase();
        let chrome = [
            "",
            "chat",
            "calendar",
            "activity",
            "files",
            "teams",
            "calls",
            "settings",
            "search",
            "approvals",
            "microsoft teams",
        ];
        let looks_like_meeting = title.contains("meeting")
            || title.contains("call")
            || !chrome.contains(&section.as_str());
        if looks_like_meeting {
            return Some("Microsoft Teams");
        }
        return None;
    }

    if BROWSERS.iter().any(|browser| owner.contains(browser)) {
        let meet_tab = title.contains("meet.google.com")
            || title.starts_with("meet - ")
            || title.contains(" - meet")
            || title.contains("google meet");
        if meet_tab {
            return Some("Google Meet");
        }
    }

    None
}

/// Scan open windows and return the first meeting that looks live.
pub fn detect() -> Option<DetectedMeeting> {
    windows().into_iter().find_map(|(owner, title)| {
        classify(&owner, &title).map(|app| DetectedMeeting {
            app: app.to_string(),
            window: title,
        })
    })
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::{c_char, c_void, CStr};

    use core_foundation_sys::array::{CFArrayGetCount, CFArrayGetValueAtIndex, CFArrayRef};
    use core_foundation_sys::base::{CFGetTypeID, CFRelease, CFTypeRef};
    use core_foundation_sys::dictionary::{CFDictionaryGetValue, CFDictionaryRef};
    use core_foundation_sys::string::{
        CFStringGetCString, CFStringGetLength, CFStringGetMaximumSizeForEncoding,
        CFStringGetTypeID, CFStringRef,
    };

    // kCGWindowListOptionOnScreenOnly, kCGNullWindowID
    const ON_SCREEN_ONLY: u32 = 1;
    const NO_WINDOW: u32 = 0;
    // kCFStringEncodingUTF8
    const UTF8: u32 = 0x0800_0100;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> CFArrayRef;
        static kCGWindowOwnerName: CFStringRef;
        static kCGWindowName: CFStringRef;
    }

    pub fn windows() -> Vec<(String, String)> {
        let mut out = Vec::new();
        // SAFETY: the array and its dictionaries are owned by Core Graphics and
        // stay valid until CFRelease. Values are type-checked before casting.
        unsafe {
            let array = CGWindowListCopyWindowInfo(ON_SCREEN_ONLY, NO_WINDOW);
            if array.is_null() {
                return out;
            }
            let count = CFArrayGetCount(array);
            for index in 0..count {
                let entry = CFArrayGetValueAtIndex(array, index) as CFDictionaryRef;
                if entry.is_null() {
                    continue;
                }
                let owner = dictionary_string(entry, kCGWindowOwnerName);
                let title = dictionary_string(entry, kCGWindowName);
                if let (Some(owner), Some(title)) = (owner, title) {
                    if !owner.is_empty() && !title.is_empty() {
                        out.push((owner, title));
                    }
                }
            }
            CFRelease(array as CFTypeRef);
        }
        out
    }

    unsafe fn dictionary_string(dict: CFDictionaryRef, key: CFStringRef) -> Option<String> {
        let value = CFDictionaryGetValue(dict, key as *const c_void);
        if value.is_null() {
            return None;
        }
        if CFGetTypeID(value) != CFStringGetTypeID() {
            return None;
        }
        cf_string_to_rust(value as CFStringRef)
    }

    unsafe fn cf_string_to_rust(value: CFStringRef) -> Option<String> {
        let length = CFStringGetLength(value);
        let capacity = CFStringGetMaximumSizeForEncoding(length, UTF8) + 1;
        if capacity <= 0 {
            return None;
        }
        let mut buffer = vec![0u8; capacity as usize];
        let ok = CFStringGetCString(value, buffer.as_mut_ptr() as *mut c_char, capacity, UTF8);
        if ok == 0 {
            return None;
        }
        Some(
            CStr::from_ptr(buffer.as_ptr() as *const c_char)
                .to_string_lossy()
                .into_owned(),
        )
    }
}

#[cfg(target_os = "macos")]
pub use platform::windows;

#[cfg(not(target_os = "macos"))]
pub fn windows() -> Vec<(String, String)> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_zoom_meeting_windows() {
        assert_eq!(classify("zoom.us", "Zoom Meeting"), Some("Zoom"));
        assert_eq!(classify("zoom.us", "Zoom Meeting - Room 4"), Some("Zoom"));
        assert_eq!(classify("zoom.us", "Zoom Workplace"), None);
        assert_eq!(classify("zoom.us", "Settings"), None);
    }

    #[test]
    fn detects_google_meet_tabs() {
        assert_eq!(
            classify("Google Chrome", "Meet - Weekly sync - Google Chrome"),
            Some("Google Meet")
        );
        assert_eq!(
            classify("Safari", "meet.google.com/abc-defg-hij"),
            Some("Google Meet")
        );
        assert_eq!(classify("Google Chrome", "GitHub - Pull requests"), None);
    }

    #[test]
    fn detects_teams_meetings() {
        assert_eq!(
            classify("Microsoft Teams", "Design sync | Microsoft Teams"),
            Some("Microsoft Teams")
        );
        assert_eq!(classify("Microsoft Teams", "Chat | Microsoft Teams"), None);
    }

    #[test]
    fn ignores_unrelated_apps() {
        assert_eq!(classify("Notion", "Meeting notes"), None);
        assert_eq!(classify("Finder", "Zoom Meeting recording"), None);
        assert_eq!(classify("", ""), None);
    }

    #[test]
    fn detection_is_case_insensitive() {
        assert_eq!(classify("ZOOM.US", "ZOOM MEETING"), Some("Zoom"));
    }

    #[test]
    fn window_list_runs_on_this_machine() {
        // Reading the list must not need any permission; empty is fine here.
        let list = windows();
        assert!(list.len() < 10_000);
    }
}

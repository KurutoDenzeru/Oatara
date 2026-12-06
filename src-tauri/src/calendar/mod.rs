//! Calendar access for the upcoming-meeting list.
//!
//! The user connects the calendar from Settings. Nothing is read before the
//! system permission is granted, and the app never starts a recording on its
//! own because of a calendar event.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    pub starts_at_ms: i64,
    pub ends_at_ms: i64,
    pub all_day: bool,
    pub calendar: Option<String>,
    /// Display names of the invitees, in the order EventKit returns them.
    pub attendees: Vec<String>,
}

/// A new event, created from the upcoming list or the meeting page.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewEvent {
    pub title: String,
    pub starts_at_ms: i64,
    pub ends_at_ms: i64,
    /// Calendar id from `CalendarInfo`; `None` uses the default calendar.
    pub calendar_id: Option<String>,
    pub notes: Option<String>,
}

/// Fields an edit can replace on an event that already exists.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventEdit {
    pub title: String,
    pub starts_at_ms: i64,
    pub ends_at_ms: i64,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarInfo {
    pub id: String,
    pub title: String,
    pub source: String,
    /// `local`, `exchange`, `caldav`, `mobileme`, `subscribed`, `birthdays`.
    pub source_type: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarStatus {
    /// `notDetermined`, `granted`, `denied`, `restricted`, or `unsupported`.
    pub state: String,
}

#[cfg(target_os = "macos")]
mod mac;

#[cfg(target_os = "macos")]
use mac as imp;

#[cfg(not(target_os = "macos"))]
mod other {
    use super::*;

    pub fn status() -> CalendarStatus {
        CalendarStatus {
            state: "unsupported".to_string(),
        }
    }

    pub async fn request_access() -> CalendarStatus {
        status()
    }

    pub async fn upcoming(_limit: usize, _allowed: Option<Vec<String>>) -> Vec<CalendarEvent> {
        Vec::new()
    }

    pub async fn calendars() -> Vec<super::CalendarInfo> {
        Vec::new()
    }

    pub async fn create(_event: NewEvent) -> Result<CalendarEvent> {
        Err(crate::error::Error::Invalid(
            "Calendar events need macOS".into(),
        ))
    }

    pub async fn update(_id: &str, _edit: EventEdit) -> Result<CalendarEvent> {
        Err(crate::error::Error::Invalid(
            "Calendar events need macOS".into(),
        ))
    }

    pub async fn remove(_id: &str) -> Result<()> {
        Err(crate::error::Error::Invalid(
            "Calendar events need macOS".into(),
        ))
    }
}

#[cfg(not(target_os = "macos"))]
use other as imp;

pub fn status() -> CalendarStatus {
    imp::status()
}

pub async fn request_access() -> CalendarStatus {
    imp::request_access().await
}

/// The next events, soonest first. Empty without permission.
/// `allowed` is `None` for every calendar, or a list of calendar ids.
pub async fn upcoming(limit: usize, allowed: Option<Vec<String>>) -> Vec<CalendarEvent> {
    imp::upcoming(limit, allowed).await
}

/// Calendars the system exposes, including Google and Exchange accounts.
pub async fn calendars() -> Vec<CalendarInfo> {
    imp::calendars().await
}

/// Write one event to the system calendar.
pub async fn create(event: NewEvent) -> crate::error::Result<CalendarEvent> {
    imp::create(event).await
}

/// Replace the fields an edit can change on an existing event.
pub async fn update(id: &str, edit: EventEdit) -> crate::error::Result<CalendarEvent> {
    imp::update(id, edit).await
}

/// Delete an event through the system calendar.
pub async fn remove(id: &str) -> crate::error::Result<()> {
    imp::remove(id).await
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn reports_a_known_authorization_state() {
        let state = super::status().state;
        assert!(
            ["notDetermined", "granted", "denied", "restricted"].contains(&state.as_str()),
            "unexpected state {state}"
        );
    }
}

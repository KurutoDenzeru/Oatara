//! EventKit bindings. Everything non-Send stays inside a blocking closure.

use std::sync::mpsc;
use std::time::Duration;

use block2::{DynBlock, RcBlock};
use objc2::runtime::{Bool, NSObjectProtocol};
use objc2_event_kit::{
    EKAuthorizationStatus, EKEntityType, EKEventStore, EKEventStoreRequestAccessCompletionHandler,
    EKSourceType,
};
use objc2_foundation::NSDate;

use super::{CalendarEvent, CalendarInfo, CalendarStatus};

const PROMPT_TIMEOUT: Duration = Duration::from_secs(180);

fn state() -> &'static str {
    let status = unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) };
    if status.0 == EKAuthorizationStatus::FullAccess.0 {
        "granted"
    } else if status.0 == EKAuthorizationStatus::Denied.0
        || status.0 == EKAuthorizationStatus::WriteOnly.0
    {
        "denied"
    } else if status.0 == EKAuthorizationStatus::Restricted.0 {
        "restricted"
    } else {
        "notDetermined"
    }
}

pub fn status() -> CalendarStatus {
    CalendarStatus {
        state: state().to_string(),
    }
}

pub async fn request_access() -> CalendarStatus {
    let current = state();
    if current != "notDetermined" {
        return status();
    }

    // The store, the block, and the channel all stay inside one blocking
    // closure so the async future only carries a plain string.
    let _ = tauri::async_runtime::spawn_blocking(|| {
        let (tx, rx) = mpsc::channel::<bool>();
        let block = RcBlock::new(move |granted: Bool, _error| {
            let _ = tx.send(granted.as_bool());
        });
        let handler = &*block as *const DynBlock<dyn Fn(Bool, *mut objc2_foundation::NSError)>
            as EKEventStoreRequestAccessCompletionHandler;
        let store = unsafe { EKEventStore::new() };
        request(&store, handler);
        let _ = rx.recv_timeout(PROMPT_TIMEOUT);
        // Keep the block alive until the callback can no longer run.
        drop(block);
    })
    .await;

    status()
}

/// The full-access method is macOS 14+. macOS 13 still has the deprecated
/// entity-type request, which asks for the same calendar access.
fn request(store: &EKEventStore, handler: EKEventStoreRequestAccessCompletionHandler) {
    let full_access = objc2::sel!(requestFullAccessToEventsWithCompletion:);
    if store.respondsToSelector(full_access) {
        unsafe { store.requestFullAccessToEventsWithCompletion(handler) };
    } else {
        #[allow(deprecated)]
        unsafe {
            store.requestAccessToEntityType_completion(EKEntityType::Event, handler)
        };
    }
}

pub async fn upcoming(limit: usize, allowed: Option<Vec<String>>) -> Vec<CalendarEvent> {
    if state() != "granted" {
        return Vec::new();
    }
    tauri::async_runtime::spawn_blocking(move || collect(limit, allowed))
        .await
        .unwrap_or_default()
}

pub async fn calendars() -> Vec<CalendarInfo> {
    if state() != "granted" {
        return Vec::new();
    }
    tauri::async_runtime::spawn_blocking(list)
        .await
        .unwrap_or_default()
}

fn source_label(source: EKSourceType) -> &'static str {
    if source.0 == EKSourceType::Exchange.0 {
        "exchange"
    } else if source.0 == EKSourceType::CalDAV.0 {
        "caldav"
    } else if source.0 == EKSourceType::MobileMe.0 {
        "mobileme"
    } else if source.0 == EKSourceType::Subscribed.0 {
        "subscribed"
    } else if source.0 == EKSourceType::Birthdays.0 {
        "birthdays"
    } else if source.0 == EKSourceType::Local.0 {
        "local"
    } else {
        "other"
    }
}

fn list() -> Vec<CalendarInfo> {
    let store = unsafe { EKEventStore::new() };
    let calendars = unsafe { store.calendarsForEntityType(EKEntityType::Event) };
    let mut out: Vec<CalendarInfo> = Vec::new();
    for calendar in calendars.iter() {
        let (id, title, source, source_type) = unsafe {
            let source = calendar.source();
            (
                calendar.calendarIdentifier().to_string(),
                calendar.title().to_string(),
                source
                    .as_ref()
                    .map(|entry| entry.title().to_string())
                    .unwrap_or_default(),
                source
                    .as_ref()
                    .map(|entry| source_label(entry.sourceType()).to_string())
                    .unwrap_or_else(|| "other".to_string()),
            )
        };
        out.push(CalendarInfo {
            id,
            title,
            source,
            source_type,
        });
    }
    out.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    out
}

fn collect(limit: usize, allowed: Option<Vec<String>>) -> Vec<CalendarEvent> {
    if let Some(ids) = &allowed {
        if ids.is_empty() {
            return Vec::new();
        }
    }
    let store = unsafe { EKEventStore::new() };
    let start = NSDate::now();
    let end = NSDate::dateWithTimeIntervalSinceNow(2.0 * 86_400.0);
    let events = unsafe {
        let predicate = store.predicateForEventsWithStartDate_endDate_calendars(&start, &end, None);
        store.eventsMatchingPredicate(&predicate)
    };

    let now_ms = (start.timeIntervalSince1970() * 1000.0) as i64;
    let mut out: Vec<CalendarEvent> = Vec::new();
    for event in events.iter() {
        let (starts_at_ms, ends_at_ms, all_day, title, id, calendar, calendar_id) = unsafe {
            let starts = event.startDate();
            let ends = event.endDate();
            let title = event.title().to_string();
            let id = event
                .eventIdentifier()
                .map(|value| value.to_string())
                .unwrap_or_default();
            let calendar = event.calendar();
            let calendar_title = calendar.as_ref().map(|value| value.title().to_string());
            let calendar_id = calendar
                .as_ref()
                .map(|value| value.calendarIdentifier().to_string());
            (
                (starts.timeIntervalSince1970() * 1000.0) as i64,
                (ends.timeIntervalSince1970() * 1000.0) as i64,
                event.isAllDay(),
                title,
                id,
                calendar_title,
                calendar_id,
            )
        };

        if all_day || ends_at_ms < now_ms || title.trim().is_empty() {
            continue;
        }
        if let Some(ids) = &allowed {
            let keep = calendar_id
                .as_deref()
                .map(|id| ids.iter().any(|entry| entry == id))
                .unwrap_or(false);
            if !keep {
                continue;
            }
        }
        out.push(CalendarEvent {
            id: if id.is_empty() {
                format!("{starts_at_ms}-{title}")
            } else {
                id
            },
            title: title.trim().to_string(),
            starts_at_ms,
            ends_at_ms,
            all_day,
            calendar,
        });
    }

    out.sort_by_key(|event| event.starts_at_ms);
    out.truncate(limit);
    out
}

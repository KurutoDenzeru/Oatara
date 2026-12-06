//! EventKit bindings. Everything non-Send stays inside a blocking closure.

use std::sync::mpsc;
use std::time::Duration;

use block2::{DynBlock, RcBlock};
use objc2::runtime::{Bool, NSObjectProtocol};
use objc2_event_kit::{
    EKAuthorizationStatus, EKCalendar, EKEntityType, EKEvent, EKEventStore,
    EKEventStoreRequestAccessCompletionHandler, EKSourceType, EKSpan,
};
use objc2_foundation::{NSDate, NSString};

use crate::error::{Error, Result};

use super::{CalendarEvent, CalendarInfo, CalendarStatus, EventEdit, NewEvent};

const PROMPT_TIMEOUT: Duration = Duration::from_secs(180);

/// Ids this app made up because the calendar hides the real one.
pub const READ_ONLY_ID_PREFIX: &str = "readonly:";

/// Subscribed and birthday calendars have no editable events.
fn ensure_editable(id: &str) -> Result<()> {
    if id.starts_with(READ_ONLY_ID_PREFIX) {
        return Err(Error::Invalid(
            "This calendar is read-only; its events come from a subscription".into(),
        ));
    }
    Ok(())
}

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
    let end = NSDate::dateWithTimeIntervalSinceNow(30.0 * 86_400.0);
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
        let attendees = unsafe {
            event
                .attendees()
                .map(|list| {
                    list.iter()
                        .filter_map(|attendee| {
                            attendee
                                .name()
                                .map(|name| name.to_string())
                                .filter(|name| !name.trim().is_empty())
                        })
                        .collect::<Vec<String>>()
                })
                .unwrap_or_default()
        };

        out.push(CalendarEvent {
            // A subscribed or birthday calendar reports no identifier. The
            // prefix marks the row read-only instead of a broken edit button.
            id: if id.is_empty() {
                format!("{READ_ONLY_ID_PREFIX}{starts_at_ms}-{title}")
            } else {
                id
            },
            title: title.trim().to_string(),
            starts_at_ms,
            ends_at_ms,
            all_day,
            calendar,
            attendees,
        });
    }

    out.sort_by_key(|event| event.starts_at_ms);
    out.truncate(limit);
    out
}

/// Write one event through EventKit. The store and the strings stay inside the
/// blocking closure because none of them are `Send`.
pub async fn create(event: NewEvent) -> Result<CalendarEvent> {
    if state() != "granted" {
        return Err(Error::Permission(
            "Calendar access is not granted. Open System Settings > Privacy & Security > Calendars."
                .into(),
        ));
    }
    if event.title.trim().is_empty() {
        return Err(Error::Invalid("Give the event a title".into()));
    }
    if event.ends_at_ms <= event.starts_at_ms {
        return Err(Error::Invalid("The end must be after the start".into()));
    }

    tauri::async_runtime::spawn_blocking(move || {
        let store = unsafe { EKEventStore::new() };
        let calendar: Option<objc2::rc::Retained<EKCalendar>> = match &event.calendar_id {
            Some(id) => unsafe {
                store
                    .calendarsForEntityType(EKEntityType::Event)
                    .iter()
                    .find(|calendar| calendar.calendarIdentifier().to_string() == *id)
            },
            None => unsafe { store.defaultCalendarForNewEvents() },
        };
        let Some(calendar) = calendar else {
            return Err(Error::NotFound("That calendar no longer exists".into()));
        };

        let start = NSDate::dateWithTimeIntervalSince1970(event.starts_at_ms as f64 / 1000.0);
        let end = NSDate::dateWithTimeIntervalSince1970(event.ends_at_ms as f64 / 1000.0);
        let draft = unsafe { EKEvent::eventWithEventStore(&store) };
        let title = NSString::from_str(event.title.trim());
        unsafe {
            draft.setCalendar(Some(&calendar));
            draft.setTitle(Some(&title));
            draft.setStartDate(Some(&start));
            draft.setEndDate(Some(&end));
            if let Some(notes) = event.notes.as_deref().map(str::trim) {
                if !notes.is_empty() {
                    draft.setNotes(Some(&NSString::from_str(notes)));
                }
            }
        }

        unsafe {
            store
                .saveEvent_span_commit_error(&draft, EKSpan::ThisEvent, true)
                .map_err(|error| Error::Invalid(format!("Calendar refused the event: {error}")))?
        };

        Ok(CalendarEvent {
            id: unsafe { draft.eventIdentifier().map(|id| id.to_string()) }
                .filter(|id| !id.is_empty())
                .unwrap_or_else(|| format!("{}-{}", event.starts_at_ms, event.title)),
            title: event.title.trim().to_string(),
            starts_at_ms: event.starts_at_ms,
            ends_at_ms: event.ends_at_ms,
            all_day: false,
            calendar: Some(unsafe { calendar.title().to_string() }),
            attendees: Vec::new(),
        })
    })
    .await
    .map_err(|error| Error::Invalid(format!("Calendar task failed: {error}")))?
}

/// Edit the fields an event form can change. The calendar and the invitee list
/// stay as the system has them.
pub async fn update(id: &str, edit: EventEdit) -> Result<CalendarEvent> {
    ensure_editable(id)?;
    if state() != "granted" {
        return Err(Error::Permission(
            "Calendar access is not granted. Open System Settings > Privacy & Security > Calendars."
                .into(),
        ));
    }
    if edit.title.trim().is_empty() {
        return Err(Error::Invalid("Give the event a title".into()));
    }
    if edit.ends_at_ms <= edit.starts_at_ms {
        return Err(Error::Invalid("The end must be after the start".into()));
    }
    let id = id.to_string();

    tauri::async_runtime::spawn_blocking(move || -> Result<CalendarEvent> {
        let store = unsafe { EKEventStore::new() };
        let event = unsafe { store.eventWithIdentifier(&NSString::from_str(&id)) }
            .ok_or_else(|| Error::NotFound("That event is gone".into()))?;
        let start = NSDate::dateWithTimeIntervalSince1970(edit.starts_at_ms as f64 / 1000.0);
        let end = NSDate::dateWithTimeIntervalSince1970(edit.ends_at_ms as f64 / 1000.0);
        unsafe {
            event.setTitle(Some(&NSString::from_str(edit.title.trim())));
            event.setStartDate(Some(&start));
            event.setEndDate(Some(&end));
            match edit.notes.as_deref().map(str::trim) {
                Some(notes) if !notes.is_empty() => {
                    event.setNotes(Some(&NSString::from_str(notes)));
                }
                _ => event.setNotes(None),
            }
            store
                .saveEvent_span_commit_error(&event, EKSpan::ThisEvent, true)
                .map_err(|error| Error::Invalid(format!("Calendar refused the edit: {error}")))?;
        }
        Ok(to_event(&event, Some(&id)))
    })
    .await
    .map_err(|error| Error::Invalid(format!("Calendar task failed: {error}")))?
}

/// Delete one event through EventKit. A recurring event removes this
/// occurrence only.
pub async fn remove(id: &str) -> Result<()> {
    ensure_editable(id)?;
    if state() != "granted" {
        return Err(Error::Permission(
            "Calendar access is not granted. Open System Settings > Privacy & Security > Calendars."
                .into(),
        ));
    }
    let id = id.to_string();
    tauri::async_runtime::spawn_blocking(move || -> Result<()> {
        let store = unsafe { EKEventStore::new() };
        let event = unsafe { store.eventWithIdentifier(&NSString::from_str(&id)) }
            .ok_or_else(|| Error::NotFound("That event is gone".into()))?;
        unsafe {
            store
                .removeEvent_span_commit_error(&event, EKSpan::ThisEvent, true)
                .map_err(|error| Error::Invalid(format!("Calendar refused the delete: {error}")))?
        };
        Ok(())
    })
    .await
    .map_err(|error| Error::Invalid(format!("Calendar task failed: {error}")))?
}

/// One event's fields, shared by create, update, and the list.
fn to_event(event: &EKEvent, fallback_id: Option<&str>) -> CalendarEvent {
    let title = unsafe { event.title().to_string() };
    let start = unsafe { event.startDate() }.timeIntervalSince1970() * 1000.0;
    let end = unsafe { event.endDate() }.timeIntervalSince1970() * 1000.0;
    let calendar = unsafe { event.calendar() };
    let id = unsafe { event.eventIdentifier().map(|id| id.to_string()) }
        .filter(|id| !id.is_empty())
        .or_else(|| fallback_id.map(str::to_string))
        .unwrap_or_else(|| format!("{READ_ONLY_ID_PREFIX}{}-{}", start as i64, title));
    let attendees = unsafe {
        event
            .attendees()
            .map(|list| {
                list.iter()
                    .filter_map(|attendee| {
                        attendee
                            .name()
                            .map(|name| name.to_string())
                            .filter(|name| !name.trim().is_empty())
                    })
                    .collect::<Vec<String>>()
            })
            .unwrap_or_default()
    };
    CalendarEvent {
        id,
        title,
        starts_at_ms: start as i64,
        ends_at_ms: end as i64,
        all_day: unsafe { event.isAllDay() },
        calendar: calendar.map(|entry| unsafe { entry.title().to_string() }),
        attendees,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_synthetic_id_is_refused_before_eventkit() {
        let id = format!("{READ_ONLY_ID_PREFIX}1764990000000-Standup");
        let error = ensure_editable(&id).unwrap_err().to_string();
        assert!(error.contains("read-only"), "{error}");
    }

    #[test]
    fn a_real_identifier_is_allowed() {
        assert!(ensure_editable("6D2A1F4C-0000-4000-8000-000000000000").is_ok());
    }
}

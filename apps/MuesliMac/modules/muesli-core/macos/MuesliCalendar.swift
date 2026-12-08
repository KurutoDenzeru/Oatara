import EventKit
import Foundation
import React

/// The calendar the app reads and writes through EventKit.
///
/// Nothing is read before the system permission is granted, and the app never
/// starts a recording on its own because of a calendar event.
@objc(MuesliCalendar)
final class MuesliCalendar: NSObject {
  /// A subscribed or birthday calendar reports no identifier. The prefix marks
  /// the row read-only instead of a broken edit button.
  private static let readOnlyPrefix = "readonly:"

  @objc static func requiresMainQueueSetup() -> Bool { false }

  static func state() -> String {
    switch EKEventStore.authorizationStatus(for: .event) {
    case .fullAccess, .authorized:
      return "granted"
    case .denied:
      return "denied"
    case .restricted:
      return "restricted"
    default:
      return "notDetermined"
    }
  }

  /// Asks for calendar access and reports the new state, for the native panes.
  static func requestAccess(_ done: @escaping (String) -> Void) {
    let store = EKEventStore()
    if #available(macOS 14.0, *) {
      store.requestFullAccessToEvents { _, _ in
        DispatchQueue.main.async { done(state()) }
      }
    } else {
      store.requestAccess(to: .event) { _, _ in
        DispatchQueue.main.async { done(state()) }
      }
    }
  }

  @objc func status(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(["state": Self.state()])
  }

  @objc func requestAccess(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    let store = EKEventStore()
    // The full access method is macOS 14+. macOS 13 still has the deprecated
    // entity type request, which asks for the same calendar access.
    if #available(macOS 14.0, *) {
      store.requestFullAccessToEvents { _, _ in
        resolve(["state": Self.state()])
      }
    } else {
      store.requestAccess(to: .event) { _, _ in
        resolve(["state": Self.state()])
      }
    }
  }

  /// The next events, soonest first. Empty without permission.
  @objc func upcoming(
    _ limit: NSNumber,
    allowed: NSArray,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard Self.state() == "granted" else {
      resolve([])
      return
    }
    DispatchQueue.global(qos: .userInitiated).async {
      let allowedIds = allowed.compactMap { $0 as? String }
      resolve(Self.collect(limit: limit.intValue, allowed: allowedIds))
    }
  }

  /// The calendars the system exposes, including Google and Exchange accounts.
  @objc func calendars(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard Self.state() == "granted" else {
      resolve([])
      return
    }
    DispatchQueue.global(qos: .userInitiated).async {
      let store = EKEventStore()
      let rows = store.calendars(for: .event).map { calendar -> [String: Any] in
        let source = calendar.source
        return [
          "id": calendar.calendarIdentifier,
          "title": calendar.title,
          "source": source?.title ?? "",
          "sourceType": Self.sourceLabel(source?.sourceType),
        ]
      }
      resolve(
        rows.sorted { left, right in
          (left["title"] as? String ?? "") < (right["title"] as? String ?? "")
        })
    }
  }

  /// Writes one event to the system calendar.
  @objc func create(
    _ event: NSDictionary,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard Self.state() == "granted" else {
      reject(
        "calendar_permission",
        "Calendar access is not granted. Open System Settings > Privacy & Security > Calendars.",
        nil)
      return
    }
    let title = (event["title"] as? String ?? "").trimmingCharacters(in: .whitespaces)
    guard !title.isEmpty else {
      reject("invalid_event", "Give the event a title", nil)
      return
    }
    DispatchQueue.global(qos: .userInitiated).async {
      let store = EKEventStore()
      let calendar = (event["calendarId"] as? String).flatMap { id in
        store.calendars(for: .event).first { $0.calendarIdentifier == id }
      } ?? store.defaultCalendarForNewEvents
      guard let calendar else {
        reject("no_calendar", "The system has no calendar to write to", nil)
        return
      }
      let newEvent = EKEvent(eventStore: store)
      newEvent.calendar = calendar
      newEvent.title = title
      let start = (event["startsAtMs"] as? NSNumber)?.doubleValue ?? 0
      let end = (event["endsAtMs"] as? NSNumber)?.doubleValue ?? start
      newEvent.startDate = Date(timeIntervalSince1970: start / 1000)
      newEvent.endDate = Date(timeIntervalSince1970: end / 1000)
      newEvent.notes = event["notes"] as? String

      do {
        try store.save(newEvent, span: .thisEvent)
        resolve(Self.describe(newEvent))
      } catch {
        reject("calendar_save", error.localizedDescription, error)
      }
    }
  }

  /// Replaces the fields an edit can change on an existing event.
  @objc func update(
    _ identifier: String,
    edit: NSDictionary,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard Self.state() == "granted" else {
      reject(
        "calendar_permission",
        "Calendar access is not granted. Open System Settings > Privacy & Security > Calendars.",
        nil)
      return
    }
    guard !identifier.hasPrefix(Self.readOnlyPrefix) else {
      reject("calendar_read_only", "This event cannot be edited", nil)
      return
    }
    DispatchQueue.global(qos: .userInitiated).async {
      let store = EKEventStore()
      guard let existing = store.event(withIdentifier: identifier) else {
        reject("event_missing", "The event is no longer in the calendar", nil)
        return
      }
      let title = (edit["title"] as? String ?? "").trimmingCharacters(in: .whitespaces)
      guard !title.isEmpty else {
        reject("invalid_event", "Give the event a title", nil)
        return
      }
      existing.title = title
      let start = (edit["startsAtMs"] as? NSNumber)?.doubleValue ?? 0
      let end = (edit["endsAtMs"] as? NSNumber)?.doubleValue ?? start
      existing.startDate = Date(timeIntervalSince1970: start / 1000)
      existing.endDate = Date(timeIntervalSince1970: end / 1000)
      if let notes = edit["notes"] as? String {
        existing.notes = notes
      }
      do {
        try store.save(existing, span: .thisEvent)
        resolve(Self.describe(existing))
      } catch {
        reject("calendar_save", error.localizedDescription, error)
      }
    }
  }

  /// Deletes an event through the system calendar.
  @objc func remove(
    _ identifier: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard Self.state() == "granted" else {
      reject(
        "calendar_permission",
        "Calendar access is not granted. Open System Settings > Privacy & Security > Calendars.",
        nil)
      return
    }
    guard !identifier.hasPrefix(Self.readOnlyPrefix) else {
      reject("calendar_read_only", "This event cannot be deleted", nil)
      return
    }
    DispatchQueue.global(qos: .userInitiated).async {
      let store = EKEventStore()
      guard let existing = store.event(withIdentifier: identifier) else {
        reject("event_missing", "The event is no longer in the calendar", nil)
        return
      }
      do {
        try store.remove(existing, span: .thisEvent)
        resolve(nil)
      } catch {
        reject("calendar_remove", error.localizedDescription, error)
      }
    }
  }

  private static func sourceLabel(_ source: EKSourceType?) -> String {
    switch source {
    case .exchange:
      return "exchange"
    case .calDAV:
      return "caldav"
    case .mobileMe:
      return "mobileme"
    case .subscribed:
      return "subscribed"
    case .birthdays:
      return "birthdays"
    case .local:
      return "local"
    default:
      return "other"
    }
  }

  private static func describe(_ event: EKEvent) -> [String: Any] {
    let identifier = event.eventIdentifier ?? ""
    let startsAt = Int64(event.startDate.timeIntervalSince1970 * 1000)
    return [
      "id": identifier.isEmpty ? "\(readOnlyPrefix)\(startsAt)-\(event.title)" : identifier,
      "title": event.title ?? "",
      "startsAtMs": startsAt,
      "endsAtMs": Int64(event.endDate.timeIntervalSince1970 * 1000),
      "allDay": event.isAllDay,
      "calendar": event.calendar?.title as Any,
      "attendees": event.attendees?.compactMap { $0.name }.filter { !$0.isEmpty } ?? [],
    ]
  }

  private static func collect(limit: Int, allowed: [String]) -> [[String: Any]] {
    if !allowed.isEmpty && allowed.count == 0 {
      return []
    }
    let store = EKEventStore()
    let start = Date()
    let end = start.addingTimeInterval(30 * 86_400)
    let events = store.events(matching: store.predicateForEvents(withStart: start, end: end, calendars: nil))

    let nowMs = Int64(start.timeIntervalSince1970 * 1000)
    var out: [[String: Any]] = []
    for event in events {
      let startsAt = Int64(event.startDate.timeIntervalSince1970 * 1000)
      let endsAt = Int64(event.endDate.timeIntervalSince1970 * 1000)
      let title = (event.title ?? "").trimmingCharacters(in: .whitespaces)
      if event.isAllDay || endsAt < nowMs || title.isEmpty {
        continue
      }
      if !allowed.isEmpty {
        let calendarId = event.calendar?.calendarIdentifier ?? ""
        if !allowed.contains(calendarId) {
          continue
        }
      }
      out.append(describe(event))
    }
    out.sort { ($0["startsAtMs"] as! Int64) < ($1["startsAtMs"] as! Int64) }
    return Array(out.prefix(limit))
  }
}

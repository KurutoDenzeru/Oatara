import CoreGraphics
import Foundation
import React

/// Meeting detection from the macOS window list.
///
/// Owner names identify native apps; window titles identify browser tabs. Title
/// text requires Screen Recording permission, which the app requests anyway for
/// system audio, so detection degrades to app-only when the user declines.
@objc(MuesliDetect)
final class MuesliDetect: NSObject {
  private static let browsers = [
    "google chrome", "chrome", "safari", "microsoft edge", "brave browser", "arc",
    "firefox", "vivaldi", "opera",
  ]

  @objc static func requiresMainQueueSetup() -> Bool { false }

  /// Scans the open windows and returns the first meeting that looks live.
  @objc func detect(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(Self.detect())
  }

  private static func detect() -> [String: Any]? {
    for (owner, title) in windows() {
      guard let app = classify(owner: owner, title: title) else { continue }
      return ["app": app, "window": title]
    }
    return nil
  }

  /// Matches a window against the meeting apps version 1 supports.
  static func classify(owner: String, title: String) -> String? {
    let owner = owner.trimmingCharacters(in: .whitespaces).lowercased()
    let title = title.trimmingCharacters(in: .whitespaces).lowercased()

    if owner.contains("zoom") {
      let looksLikeMeeting =
        title.contains("zoom meeting") || title.contains("zoom webinar")
        || title.contains("meeting room") || title.contains("waiting room")
        || title.contains("screen sharing")
      return looksLikeMeeting ? "Zoom" : nil
    }

    if owner.contains("microsoft teams") || owner.contains("msteams") {
      // Teams titles look like "Design sync | Microsoft Teams" for a meeting
      // and "Chat | Microsoft Teams" for everything else.
      let section = title.split(separator: "|").first.map(String.init) ?? ""
      let chrome = [
        "", "chat", "calendar", "activity", "files", "teams", "calls", "settings",
        "search", "approvals", "microsoft teams",
      ]
      let looksLikeMeeting =
        title.contains("meeting") || title.contains("call") || !chrome.contains(section)
      return looksLikeMeeting ? "Microsoft Teams" : nil
    }

    if browsers.contains(where: { owner.contains($0) }) {
      let meetTab = title.contains("meet.google.com")
        || title.hasPrefix("meet - ")
        || title.contains(" - meet")
        || title.contains("google meet")
      if meetTab {
        return "Google Meet"
      }
    }
    return nil
  }

  /// The owner and the title of every window on screen.
  private static func windows() -> [(String, String)] {
    guard
      let list = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
    else { return [] }
    var out: [(String, String)] = []
    for entry in list {
      guard let owner = entry[kCGWindowOwnerName as String] as? String,
            let title = entry[kCGWindowName as String] as? String,
            !owner.isEmpty, !title.isEmpty
      else { continue }
      out.append((owner, title))
    }
    return out
  }
}

import Foundation
import React

/// JS-facing wrapper around the SQLite store. Every method mirrors a query the
/// Rust command layer used to expose.
@objc(MuesliStore)
final class MuesliStore: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc func listMeetings(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.listMeetings())
    } catch {
      reject("store_list_meetings", error.localizedDescription, error)
    }
  }

  @objc func getMeeting(
    _ id: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.getMeeting(id))
    } catch {
      reject("store_get_meeting", error.localizedDescription, error)
    }
  }

  @objc func listNotes(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.listNotes())
    } catch {
      reject("store_list_notes", error.localizedDescription, error)
    }
  }

  @objc func saveNote(
    _ id: String,
    title: String,
    body: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.saveNote(id, title: title, body: body)
      resolve(nil)
    } catch {
      reject("store_save_note", error.localizedDescription, error)
    }
  }

  @objc func deleteNote(
    _ id: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.deleteNote(id)
      resolve(nil)
    } catch {
      reject("store_delete_note", error.localizedDescription, error)
    }
  }

  @objc func listFolders(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.listFolders())
    } catch {
      reject("store_list_folders", error.localizedDescription, error)
    }
  }

  @objc func createMeeting(
    _ title: String,
    dir: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.createMeeting(title: title, dir: dir))
    } catch {
      reject("store_create_meeting", error.localizedDescription, error)
    }
  }

  @objc func finishMeeting(
    _ id: String,
    durationMs: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.finishMeeting(id, durationMs: durationMs.intValue)
      resolve(nil)
    } catch {
      reject("store_finish_meeting", error.localizedDescription, error)
    }
  }

  @objc func searchSegments(
    _ term: String,
    limit: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.searchSegments(term, limit: limit.intValue))
    } catch {
      reject("store_search_segments", error.localizedDescription, error)
    }
  }

  @objc func saveSegments(
    _ meetingId: String,
    segments: [[String: Any]],
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.saveSegments(meetingId: meetingId, segments: segments)
      resolve(nil)
    } catch {
      reject("store_save_segments", error.localizedDescription, error)
    }
  }

  @objc func setSummary(
    _ meetingId: String,
    summary: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setSummary(meetingId, summary: summary)
      resolve(nil)
    } catch {
      reject("store_set_summary", error.localizedDescription, error)
    }
  }

  @objc func setEnhancedSummary(
    _ meetingId: String,
    summary: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setEnhancedSummary(meetingId, summary: summary)
      resolve(nil)
    } catch {
      reject("store_set_enhanced_summary", error.localizedDescription, error)
    }
  }

  @objc func replaceItems(
    _ meetingId: String,
    items: [[String: Any]],
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.replaceItems(meetingId, items: items)
      resolve(nil)
    } catch {
      reject("store_replace_items", error.localizedDescription, error)
    }
  }

  @objc func exportBackup(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.exportBackup())
    } catch {
      reject("store_export_backup", error.localizedDescription, error)
    }
  }

  @objc func importBackup(
    _ data: NSDictionary,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      var values: [String: Any] = [:]
      for (key, value) in data {
        if let key = key as? String {
          values[key] = value
        }
      }
      resolve(try Store.shared.importBackup(values))
    } catch {
      reject("store_import_backup", error.localizedDescription, error)
    }
  }
}

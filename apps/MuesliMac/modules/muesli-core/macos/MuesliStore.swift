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

  @objc func renameMeeting(
    _ id: String,
    title: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.renameMeeting(id, title: title)
      resolve(nil)
    } catch {
      reject("store_rename_meeting", error.localizedDescription, error)
    }
  }

  @objc func setMeetingNotes(
    _ id: String,
    notes: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setMeetingNotes(id, notes: notes)
      resolve(nil)
    } catch {
      reject("store_set_meeting_notes", error.localizedDescription, error)
    }
  }

  @objc func setSpeakers(
    _ id: String,
    speakers: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setSpeakers(id, speakers: speakers)
      resolve(nil)
    } catch {
      reject("store_set_speakers", error.localizedDescription, error)
    }
  }

  @objc func setMeetingFolder(
    _ id: String,
    folderId: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setMeetingFolder(id, folderId: folderId)
      resolve(nil)
    } catch {
      reject("store_set_meeting_folder", error.localizedDescription, error)
    }
  }

  @objc func setItemDone(
    _ meetingId: String,
    itemId: NSNumber,
    done: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setItemDone(meetingId, itemId: itemId.intValue, done: done.boolValue)
      resolve(nil)
    } catch {
      reject("store_set_item_done", error.localizedDescription, error)
    }
  }

  @objc func deleteMeeting(
    _ id: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.deleteMeeting(id)
      resolve(nil)
    } catch {
      reject("store_delete_meeting", error.localizedDescription, error)
    }
  }

  @objc func stats(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.stats())
    } catch {
      reject("store_stats", error.localizedDescription, error)
    }
  }

  @objc func unfinished(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.unfinished())
    } catch {
      reject("store_unfinished", error.localizedDescription, error)
    }
  }

  @objc func setNotePinned(
    _ id: String,
    pinned: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setNotePinned(id, pinned: pinned.boolValue)
      resolve(nil)
    } catch {
      reject("store_set_note_pinned", error.localizedDescription, error)
    }
  }

  @objc func setNoteFolder(
    _ id: String,
    folderId: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setNoteFolder(id, folderId: folderId)
      resolve(nil)
    } catch {
      reject("store_set_note_folder", error.localizedDescription, error)
    }
  }

  @objc func appendChatTurn(
    _ thread: String,
    role: String,
    content: String,
    sources: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(
        try Store.shared.appendChatTurn(
          thread: thread, role: role, content: content, sources: sources))
    } catch {
      reject("store_append_chat_turn", error.localizedDescription, error)
    }
  }

  @objc func chatThread(
    _ thread: String,
    limit: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.chatThread(thread, limit: limit.intValue))
    } catch {
      reject("store_chat_thread", error.localizedDescription, error)
    }
  }

  @objc func truncateChatThread(
    _ thread: String,
    keep: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.truncateChatThread(thread, keep: keep.intValue)
      resolve(nil)
    } catch {
      reject("store_truncate_chat_thread", error.localizedDescription, error)
    }
  }

  @objc func createConversation(
    _ scope: String,
    title: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.createConversation(scope: scope, title: title))
    } catch {
      reject("store_create_conversation", error.localizedDescription, error)
    }
  }

  @objc func conversations(
    _ scope: String,
    limit: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.conversations(scope: scope, limit: limit.intValue))
    } catch {
      reject("store_conversations", error.localizedDescription, error)
    }
  }

  @objc func renameConversation(
    _ id: String,
    title: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.renameConversation(id, title: title)
      resolve(nil)
    } catch {
      reject("store_rename_conversation", error.localizedDescription, error)
    }
  }

  @objc func setConversationPinned(
    _ id: String,
    pinned: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setConversationPinned(id, pinned: pinned.boolValue)
      resolve(nil)
    } catch {
      reject("store_set_conversation_pinned", error.localizedDescription, error)
    }
  }

  @objc func setConversationFolder(
    _ id: String,
    folderId: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setConversationFolder(id, folderId: folderId)
      resolve(nil)
    } catch {
      reject("store_set_conversation_folder", error.localizedDescription, error)
    }
  }

  @objc func touchConversation(
    _ id: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.touchConversation(id)
      resolve(nil)
    } catch {
      reject("store_touch_conversation", error.localizedDescription, error)
    }
  }

  @objc func deleteConversation(
    _ id: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.deleteConversation(id)
      resolve(nil)
    } catch {
      reject("store_delete_conversation", error.localizedDescription, error)
    }
  }

  @objc func createFolder(
    _ name: String,
    color: String,
    parent: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.createFolder(name: name, color: color, parent: parent))
    } catch {
      reject("store_create_folder", error.localizedDescription, error)
    }
  }

  @objc func renameFolder(
    _ id: String,
    name: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.renameFolder(id, name: name)
      resolve(nil)
    } catch {
      reject("store_rename_folder", error.localizedDescription, error)
    }
  }

  @objc func setFolderColor(
    _ id: String,
    color: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setFolderColor(id, color: color)
      resolve(nil)
    } catch {
      reject("store_set_folder_color", error.localizedDescription, error)
    }
  }

  @objc func moveFolder(
    _ id: String,
    up: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.moveFolder(id, up: up.boolValue)
      resolve(nil)
    } catch {
      reject("store_move_folder", error.localizedDescription, error)
    }
  }

  @objc func setFolderParent(
    _ id: String,
    parent: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.setFolderParent(id, parent: parent)
      resolve(nil)
    } catch {
      reject("store_set_folder_parent", error.localizedDescription, error)
    }
  }

  @objc func deleteFolder(
    _ id: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.deleteFolder(id)
      resolve(nil)
    } catch {
      reject("store_delete_folder", error.localizedDescription, error)
    }
  }

  @objc func renameNote(
    _ id: String,
    title: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      try Store.shared.renameNote(id, title: title)
      resolve(nil)
    } catch {
      reject("store_rename_note", error.localizedDescription, error)
    }
  }

  @objc func segmentMatches(
    _ words: NSArray,
    limit: NSNumber,
    folderId: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      let terms = words.compactMap { $0 as? String }
      resolve(
        try Store.shared.segmentMatches(
          words: terms, limit: limit.intValue, folderId: folderId))
    } catch {
      reject("store_segment_matches", error.localizedDescription, error)
    }
  }

  @objc func meetingAudio(
    _ id: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      resolve(try Store.shared.meetingAudio(id))
    } catch {
      reject("store_meeting_audio", error.localizedDescription, error)
    }
  }
}

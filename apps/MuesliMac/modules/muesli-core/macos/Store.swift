import Foundation
import SQLite3

/// sqlite3's own sentinel, which the C macro is not exported for Swift.
private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)


/// Reads the same SQLite database the Rust app wrote, so existing meetings and
/// notes show up in the RN shell without a migration step.
final class Store {
  static let shared = Store()

  private var db: OpaquePointer?

  /// ~/Library/Application Support/com.muesli.app/muesli.db
  static func databaseURL() throws -> URL {
    let support = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask,
      appropriateFor: nil, create: true)
    let dir = support.appendingPathComponent("com.muesli.app", isDirectory: true)
    try FileManager.default.createDirectory(
      at: dir, withIntermediateDirectories: true)
    return dir.appendingPathComponent("muesli.db")
  }

  func open() throws {
    if db != nil { return }
    let path = try Self.databaseURL().path
    guard sqlite3_open(path, &db) == SQLITE_OK else {
      throw NSError(
        domain: "muesli.store", code: 1,
        userInfo: [NSLocalizedDescriptionKey: "Cannot open \(path)"])
    }
    try exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
  }

  // MARK: Queries

  func listMeetings() throws -> [[String: Any]] {
    try open()
    return try query(
      """
      SELECT id, title, started_at, ended_at, duration_ms, language, model,
             status, summary, error, dir, app
      FROM meetings ORDER BY started_at DESC
      """)
  }

  func getMeeting(_ id: String) throws -> [String: Any]? {
    try open()
    guard
      let meeting = try query(
        """
        SELECT id, title, started_at, ended_at, duration_ms, language, model,
               status, summary, error, dir, app, user_notes, speakers,
               enhanced_summary, folder_id
        FROM meetings WHERE id = ?
        """, [id]).first
    else { return nil }
    var result = meeting
    result["segments"] = try query(
      """
      SELECT idx, start_ms, end_ms, speaker, text
      FROM segments WHERE meeting_id = ? ORDER BY idx
      """, [id])
    result["items"] = try query(
      """
      SELECT id, kind, text, owner, quote, done
      FROM items WHERE meeting_id = ? ORDER BY id
      """, [id])
    return result
  }

  /// Stores the summary of one meeting and marks it ready.
  func setSummary(_ id: String, summary: String) throws {
    try open()
    try run(
      "UPDATE meetings SET summary = ?, status = 'ready', error = NULL WHERE id = ?",
      [summary, id])
  }

  /// Stores the formatted variant of the note. The first note stays untouched.
  func setEnhancedSummary(_ id: String, summary: String) throws {
    try open()
    try run("UPDATE meetings SET enhanced_summary = ? WHERE id = ?", [summary, id])
  }

  /// Replaces the action items and the decisions of one meeting.
  func replaceItems(_ id: String, items: [[String: Any]]) throws {
    try open()
    try run("DELETE FROM items WHERE meeting_id = ?", [id])
    for item in items {
      let kind = item["kind"] as? String ?? "action"
      let text = item["text"] as? String ?? ""
      let owner = item["owner"] as? String ?? ""
      let quote = item["quote"] as? String ?? ""
      try run(
        """
        INSERT INTO items (meeting_id, kind, text, owner, quote, done)
        VALUES (?, ?, ?, ?, ?, 0)
        """, [id, kind, text, owner, quote])
    }
  }

  /// Every meeting with its transcript, items, and notes, for a backup.
  func exportBackup() throws -> [String: Any] {
    try open()
    let meetings = try query(
      "SELECT id FROM meetings ORDER BY started_at")
    var out: [[String: Any]] = []
    for row in meetings {
      guard let id = row["id"] as? String, let detail = try getMeeting(id) else { continue }
      out.append(detail)
    }
    let folders = try query(
      "SELECT id, name, color, sort_order, parent_id FROM folders ORDER BY sort_order")
    return ["folders": folders, "meetings": out]
  }

  /// Adds the meetings that are missing. Existing ids stay untouched.
  func importBackup(_ data: [String: Any]) throws -> [String: Any] {
    try open()
    let meetings = data["meetings"] as? [[String: Any]] ?? []
    let folders = data["folders"] as? [[String: Any]] ?? []

    // Meeting ids become folder names, so a backup is untrusted input.
    // Reject anything that is not a UUID before writing rows.
    for meeting in meetings {
      guard let id = meeting["id"] as? String, UUID(uuidString: id) != nil else {
        throw NSError(
          domain: "muesli.store", code: 20,
          userInfo: [NSLocalizedDescriptionKey: "The backup contains an invalid meeting id"])
      }
    }
    for folder in folders {
      guard let id = folder["id"] as? String, UUID(uuidString: id) != nil else {
        throw NSError(
          domain: "muesli.store", code: 21,
          userInfo: [NSLocalizedDescriptionKey: "The backup contains an invalid folder id"])
      }
    }

    let created = ISO8601DateFormatter().string(from: Date())
    for folder in folders {
      guard let id = folder["id"] as? String,
            let name = folder["name"] as? String
      else { continue }
      let order = (folder["sort_order"] as? NSNumber)?.intValue ?? 0
      let color = folder["color"] as? String ?? ""
      let parent = folder["parent_id"] as? String ?? ""
      try run(
        """
        INSERT OR IGNORE INTO folders (id, name, color, sort_order, created_at, parent_id)
        VALUES (?, ?, ?, ?, ?, ?)
        """, [id, name, color, order, created, parent])
    }

    var imported = 0
    var skipped = 0
    var importedIds: [String] = []
    for meeting in meetings {
      guard let id = meeting["id"] as? String else { continue }
      let exists = try query(
        "SELECT id FROM meetings WHERE id = ?", [id]).first != nil
      if exists {
        skipped += 1
        continue
      }
      let dir = meetingsDir().appendingPathComponent(id).path
      try run(
        """
        INSERT INTO meetings
        (id, title, started_at, ended_at, duration_ms, language, model, status,
         summary, error, dir, app, user_notes, speakers, folder_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, [
          id,
          meeting["title"] as? String ?? "",
          meeting["started_at"] as? String ?? created,
          meeting["ended_at"] as? String ?? "",
          (meeting["duration_ms"] as? NSNumber)?.intValue ?? 0,
          meeting["language"] as? String ?? "en",
          meeting["model"] as? String ?? "",
          meeting["status"] as? String ?? "recorded",
          meeting["summary"] as? String ?? "",
          meeting["error"] as? String ?? "",
          dir,
          meeting["app"] as? String ?? "",
          meeting["user_notes"] as? String ?? "",
          meeting["speakers"] as? String ?? "{}",
          meeting["folder_id"] as? String ?? "",
        ])

      let segments = meeting["segments"] as? [[String: Any]] ?? []
      for (index, segment) in segments.enumerated() {
        let text = segment["text"] as? String ?? ""
        try run(
          """
          INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text)
          VALUES (?, ?, ?, ?, ?, ?)
          """, [
            id,
            index,
            (segment["start_ms"] as? NSNumber)?.intValue ?? 0,
            (segment["end_ms"] as? NSNumber)?.intValue ?? 0,
            segment["speaker"] as? String ?? "Speaker 1",
            text,
          ])
        try run(
          "INSERT INTO segments_fts (text, meeting_id, idx) VALUES (?, ?, ?)",
          [text, id, index])
      }

      let items = meeting["items"] as? [[String: Any]] ?? []
      for item in items {
        try run(
          """
          INSERT INTO items (meeting_id, kind, text, owner, quote, done)
          VALUES (?, ?, ?, ?, ?, ?)
          """, [
            id,
            item["kind"] as? String ?? "action",
            item["text"] as? String ?? "",
            item["owner"] as? String ?? "",
            item["quote"] as? String ?? "",
            (item["done"] as? NSNumber)?.intValue ?? 0,
          ])
      }
      imported += 1
      importedIds.append(id)
    }
    return ["imported": imported, "skipped": skipped, "importedIds": importedIds]
  }

  /// ~/Library/Application Support/com.muesli.app/meetings
  func meetingsDir() -> URL {
    let support = try? FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask,
      appropriateFor: nil, create: true)
    let base = support ?? URL(fileURLWithPath: NSHomeDirectory())
    return base
      .appendingPathComponent("com.muesli.app", isDirectory: true)
      .appendingPathComponent("meetings", isDirectory: true)
  }

  func listNotes() throws -> [[String: Any]] {
    try open()
    return try query(
      """
      SELECT id, title, body, created_at, updated_at, pinned, folder_id
      FROM notes ORDER BY updated_at DESC
      """)
  }

  func saveNote(_ id: String, title: String, body: String) throws {
    try open()
    let now = ISO8601DateFormatter().string(from: Date())
    try run(
      """
      INSERT INTO notes (id, title, body, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title,
        body = excluded.body, updated_at = excluded.updated_at
      """, [id, title, body, now, now])
  }

  func setNotePinned(_ id: String, pinned: Bool) throws {
    try open()
    try run("UPDATE notes SET pinned = ? WHERE id = ?", [pinned ? 1 : 0, id])
  }

  func renameNote(_ id: String, title: String) throws {
    try open()
    try run("UPDATE notes SET title = ? WHERE id = ?", [title, id])
  }

  func setNoteFolder(_ id: String, folderId: String) throws {
    try open()
    try run("UPDATE notes SET folder_id = ? WHERE id = ?", [folderId, id])
  }

  func deleteNote(_ id: String) throws {
    try open()
    try run("DELETE FROM notes WHERE id = ?", [id])
  }

  /// The tags with the number of meetings in each.
  func listFolders() throws -> [[String: Any]] {
    try open()
    return try query(
      """
      SELECT f.id, f.name, f.color, f.sort_order,
             (SELECT COUNT(*) FROM meetings m WHERE m.folder_id = f.id),
             f.parent_id
      FROM folders f ORDER BY f.sort_order, f.name COLLATE NOCASE
      """)
  }

  /// Creates a tag. New tags land at the end of the list.
  func createFolder(name: String, color: String, parent: String) throws -> [String: Any] {
    try open()
    let trimmed = name.trimmingCharacters(in: .whitespaces)
    guard !trimmed.isEmpty else {
      throw NSError(
        domain: "muesli.store", code: 30,
        userInfo: [NSLocalizedDescriptionKey: "Give the tag a name"])
    }
    if !parent.isEmpty {
      let exists = try query("SELECT id FROM folders WHERE id = ?", [parent]).first != nil
      guard exists else {
        throw NSError(
          domain: "muesli.store", code: 31,
          userInfo: [NSLocalizedDescriptionKey: "That parent tag is gone"])
      }
    }
    let id = UUID().uuidString.lowercased()
    let created = ISO8601DateFormatter().string(from: Date())
    let next =
      (try query("SELECT COALESCE(MAX(sort_order), -1) + 1 AS value FROM folders").first?["value"]
        as? Int64) ?? 0
    let swatch = Self.safeColor(color)
    try run(
      """
      INSERT INTO folders (id, name, color, sort_order, created_at, parent_id)
      VALUES (?, ?, ?, ?, ?, ?)
      """, [id, trimmed, swatch, next, created, parent])
    return [
      "id": id,
      "name": trimmed,
      "color": swatch,
      "sort_order": next,
      "count": 0,
      "parent_id": parent,
    ]
  }

  func renameFolder(_ id: String, name: String) throws {
    try open()
    let trimmed = name.trimmingCharacters(in: .whitespaces)
    guard !trimmed.isEmpty else {
      throw NSError(
        domain: "muesli.store", code: 32,
        userInfo: [NSLocalizedDescriptionKey: "Give the tag a name"])
    }
    try run("UPDATE folders SET name = ? WHERE id = ?", [trimmed, id])
  }

  func setFolderColor(_ id: String, color: String) throws {
    try open()
    try run("UPDATE folders SET color = ? WHERE id = ?", [Self.safeColor(color), id])
  }

  /// Moves a tag one slot up or down, swapping the order with its neighbour.
  func moveFolder(_ id: String, up: Bool) throws {
    try open()
    let folders = try query(
      "SELECT id FROM folders ORDER BY sort_order, name COLLATE NOCASE")
      .compactMap { $0["id"] as? String }
    guard let index = folders.firstIndex(of: id) else { return }
    let target = up ? index - 1 : index + 1
    guard target >= 0, target < folders.count else { return }
    let other = folders[target]
    let order = try query("SELECT sort_order FROM folders WHERE id = ?", [other])
      .first?["sort_order"] as? Int64 ?? 0
    try run("UPDATE folders SET sort_order = ? WHERE id = ?", [order + 1, id])
    try run("UPDATE folders SET sort_order = ? WHERE id = ?", [order, other])
  }

  /// Files a tag under another, or back to the top level.
  func setFolderParent(_ id: String, parent: String) throws {
    try open()
    guard parent != id else {
      throw NSError(
        domain: "muesli.store", code: 33,
        userInfo: [NSLocalizedDescriptionKey: "A tag cannot contain itself"])
    }
    if !parent.isEmpty {
      // A cycle is not allowed: the new parent may not sit under this tag.
      var ancestor = parent
      while !ancestor.isEmpty {
        if ancestor == id {
          throw NSError(
            domain: "muesli.store", code: 34,
            userInfo: [NSLocalizedDescriptionKey: "A tag cannot contain itself"])
        }
        let next = try query("SELECT parent_id FROM folders WHERE id = ?", [ancestor])
          .first?["parent_id"] as? String ?? ""
        ancestor = next
      }
    }
    try run("UPDATE folders SET parent_id = ? WHERE id = ?", [parent, id])
  }

  /// Removes the tag. Its meetings stay in the library, unfiled.
  func deleteFolder(_ id: String) throws {
    try open()
    // Every descendant loses its parent, so a deep chain never keeps a
    // dangling parent.
    var descendants: [String] = []
    var cursor = 0
    var pending = [id]
    while cursor < pending.count {
      let current = pending[cursor]
      cursor += 1
      let children = try query(
        "SELECT id FROM folders WHERE parent_id = ?", [current])
        .compactMap { $0["id"] as? String }
      for child in children where !descendants.contains(child) {
        descendants.append(child)
        pending.append(child)
      }
    }
    try run("UPDATE meetings SET folder_id = '' WHERE folder_id = ?", [id])
    for child in descendants {
      try run("UPDATE folders SET parent_id = '' WHERE id = ?", [child])
    }
    try run("DELETE FROM folders WHERE id = ?", [id])
  }

  /// Only a plain hex swatch is stored; anything else clears the color.
  static func safeColor(_ color: String) -> String {
    let trimmed = color.trimmingCharacters(in: .whitespaces)
    guard trimmed.count == 7, trimmed.hasPrefix("#"),
          trimmed.dropFirst().allSatisfy({ $0.isHexDigit })
    else { return "" }
    return trimmed
  }

  /// Starts a meeting row for a recording that just finished capturing.
  func createMeeting(title: String, dir: String) throws -> String {
    try open()
    let id = UUID().uuidString.lowercased()
    let started = ISO8601DateFormatter().string(from: Date())
    try run(
      """
      INSERT INTO meetings (id, title, started_at, duration_ms, language, status, dir)
      VALUES (?, ?, ?, 0, 'en', 'recorded', ?)
      """, [id, title, started, dir])
    return id
  }

  func finishMeeting(_ id: String, durationMs: Int) throws {
    try open()
    let ended = ISO8601DateFormatter().string(from: Date())
    try run(
      "UPDATE meetings SET ended_at = ?, duration_ms = ? WHERE id = ?",
      [ended, durationMs, id])
  }

  /// Renames a meeting.
  func renameMeeting(_ id: String, title: String) throws {
    try open()
    try run("UPDATE meetings SET title = ? WHERE id = ?", [title, id])
  }

  /// Stores the notes the user typed during the meeting.
  func setMeetingNotes(_ id: String, notes: String) throws {
    try open()
    try run("UPDATE meetings SET user_notes = ? WHERE id = ?", [notes, id])
  }

  /// Stores the names the user gave the speakers.
  func setSpeakers(_ id: String, speakers: String) throws {
    try open()
    try run("UPDATE meetings SET speakers = ? WHERE id = ?", [speakers, id])
  }

  /// Files a meeting under a tag. An empty id leaves it unfiled.
  func setMeetingFolder(_ id: String, folderId: String) throws {
    try open()
    try run("UPDATE meetings SET folder_id = ? WHERE id = ?", [folderId, id])
  }

  /// Marks an action item as done or not.
  func setItemDone(_ meetingId: String, itemId: Int, done: Bool) throws {
    try open()
    try run(
      "UPDATE items SET done = ? WHERE id = ? AND meeting_id = ?",
      [done ? 1 : 0, itemId, meetingId])
  }

  /// Removes a meeting and its transcript.
  func deleteMeeting(_ id: String) throws {
    try open()
    try run("DELETE FROM segments_fts WHERE meeting_id = ?", [id])
    try run("DELETE FROM meetings WHERE id = ?", [id])
  }

  /// The numbers the dashboard shows.
  func stats() throws -> [String: Any] {
    try open()
    func total(_ sql: String) -> Int64 {
      let row = try? query(sql).first
      return (row?["value"] as? Int64) ?? 0
    }
    let languages = try query(
      "SELECT DISTINCT language FROM meetings ORDER BY language")
      .compactMap { $0["language"] as? String }
    return [
      "meetings": total("SELECT COUNT(*) AS value FROM meetings"),
      "totalMs": total("SELECT COALESCE(SUM(duration_ms), 0) AS value FROM meetings"),
      "words": total(
        """
        SELECT COALESCE(SUM(LENGTH(TRIM(text)) - LENGTH(REPLACE(TRIM(text), ' ', '')) + 1), 0)
        AS value FROM segments
        """),
      "actions": total(
        """
        SELECT COALESCE(SUM(CASE WHEN kind = 'action' THEN 1 ELSE 0 END), 0) AS value
        FROM items
        """),
      "decisions": total(
        """
        SELECT COALESCE(SUM(CASE WHEN kind = 'decision' THEN 1 ELSE 0 END), 0) AS value
        FROM items
        """),
      "languages": languages,
    ]
  }

  /// The meetings that still need work: recorded, transcribing, or summarizing.
  func unfinished() throws -> [String] {
    try open()
    return try query(
      "SELECT id FROM meetings WHERE status IN ('recording', 'transcribing', 'summarizing')")
      .compactMap { $0["id"] as? String }
  }

  // MARK: Chat

  /// Appends one message to a thread. Threads are named by the caller.
  func appendChatTurn(
    thread: String,
    role: String,
    content: String,
    sources: String
  ) throws -> [String: Any] {
    try open()
    let created = ISO8601DateFormatter().string(from: Date())
    try run(
      """
      INSERT INTO chat_turns (thread, role, content, sources, created_at)
      VALUES (?, ?, ?, ?, ?)
      """, [thread, role, content, sources, created])
    let id = try query(
      "SELECT last_insert_rowid() AS value").first?["value"] as? Int64 ?? 0
    return [
      "id": id,
      "thread": thread,
      "role": role,
      "content": content,
      "sources": sources,
      "created_at": created,
    ]
  }

  /// The newest turns of one thread, oldest first, so a page can replay it.
  func chatThread(_ thread: String, limit: Int) throws -> [[String: Any]] {
    try open()
    let rows = try query(
      """
      SELECT id, thread, role, content, sources, created_at
      FROM chat_turns WHERE thread = ? ORDER BY id DESC LIMIT ?
      """, [thread, limit])
    return rows.reversed()
  }

  /// Drops every turn from `keep` onward, so an edit leaves one branch.
  func truncateChatThread(_ thread: String, keep: Int) throws {
    try open()
    let ids = try query(
      "SELECT id FROM chat_turns WHERE thread = ? ORDER BY id", [thread])
      .compactMap { $0["id"] as? Int64 }
    guard keep >= 0, keep < ids.count else { return }
    let first = ids[keep]
    try run("DELETE FROM chat_turns WHERE thread = ? AND id >= ?", [thread, first])
    try run(
      "UPDATE chat_conversations SET updated_at = ? WHERE id = ?",
      [ISO8601DateFormatter().string(from: Date()), thread])
  }

  /// Starts a conversation. The first question becomes its title.
  func createConversation(scope: String, title: String) throws -> [String: Any] {
    try open()
    let id = UUID().uuidString.lowercased()
    let now = ISO8601DateFormatter().string(from: Date())
    let name = Self.conciseTitle(title).isEmpty ? "New chat" : Self.conciseTitle(title)
    try run(
      """
      INSERT INTO chat_conversations (id, scope, title, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      """, [id, scope, name, now, now])
    return [
      "id": id,
      "scope": scope,
      "title": name,
      "updated_at": now,
      "pinned": false,
      "folder_id": "",
    ]
  }

  /// The conversations of one scope, newest first.
  func conversations(scope: String, limit: Int) throws -> [[String: Any]] {
    try open()
    return try query(
      """
      SELECT id, scope, title, updated_at, pinned, folder_id
      FROM chat_conversations
      WHERE scope = ? ORDER BY pinned DESC, updated_at DESC LIMIT ?
      """, [scope, limit])
  }

  /// Renaming keeps the sort position: a title edit is not activity.
  func renameConversation(_ id: String, title: String) throws {
    try open()
    try run(
      "UPDATE chat_conversations SET title = ? WHERE id = ?",
      [Self.conciseTitle(title), id])
  }

  func setConversationPinned(_ id: String, pinned: Bool) throws {
    try open()
    try run(
      "UPDATE chat_conversations SET pinned = ? WHERE id = ?",
      [pinned ? 1 : 0, id])
  }

  func setConversationFolder(_ id: String, folderId: String) throws {
    try open()
    try run(
      "UPDATE chat_conversations SET folder_id = ? WHERE id = ?", [folderId, id])
  }

  /// Touches a conversation so the newest one sorts first.
  func touchConversation(_ id: String) throws {
    try open()
    try run(
      "UPDATE chat_conversations SET updated_at = ? WHERE id = ?",
      [ISO8601DateFormatter().string(from: Date()), id])
  }

  func deleteConversation(_ id: String) throws {
    try open()
    try run("DELETE FROM chat_turns WHERE thread = ?", [id])
    try run("DELETE FROM chat_conversations WHERE id = ?", [id])
  }

  /// A chat title is a label, not a sentence: first line, six words, 48 chars.
  static func conciseTitle(_ question: String) -> String {
    let line = question.split(separator: "\n").first.map(String.init) ?? ""
    var title = line.split(separator: " ").prefix(6).joined(separator: " ")
    if title.count > 48 {
      title = String(title.prefix(48))
    }
    return title
      .trimmingCharacters(in: CharacterSet(charactersIn: ".,?!;:"))
      .trimmingCharacters(in: .whitespaces)
  }

  /// Keyword hits over the transcripts, used to ground chat answers.
  func searchSegments(_ term: String, limit: Int) throws -> [[String: Any]] {
    try open()
    return try query(
      """
      SELECT meeting_id, speaker, text FROM segments
      WHERE text LIKE ? ORDER BY idx LIMIT ?
      """, ["%\(term)%", limit])
  }

  /// The transcript excerpts that match the question.
  ///
  /// The full-text index answers first; a scan takes over when the index has
  /// nothing, so a question always finds something.
  func segmentMatches(
    words: [String],
    limit: Int,
    folderId: String
  ) throws -> [[String: Any]] {
    try open()
    if let expression = Self.ftsQuery(words) {
      let hits = try query(
        """
        SELECT f.meeting_id, m.title, s.start_ms, f.text, s.speaker
        FROM segments_fts f
        JOIN meetings m ON m.id = f.meeting_id
        JOIN segments s ON s.meeting_id = f.meeting_id AND s.idx = f.idx
        WHERE segments_fts MATCH ?
          AND (? = '' OR m.folder_id = ?)
        ORDER BY rank
        LIMIT ?
        """, [expression, folderId, folderId, limit])
      if !hits.isEmpty {
        return hits
      }
    }
    return try scanMatches(words: words, limit: limit, folderId: folderId)
  }

  /// The hits a plain scan finds when the index has nothing.
  private func scanMatches(
    words: [String],
    limit: Int,
    folderId: String
  ) throws -> [[String: Any]] {
    var hits: [[String: Any]] = []
    var seen = Set<String>()
    for word in words {
      let trimmed = word.trimmingCharacters(in: .whitespaces)
      if trimmed.count < 3 {
        continue
      }
      let rows = try query(
        """
        SELECT s.meeting_id, m.title, s.start_ms, s.text, s.speaker
        FROM segments s JOIN meetings m ON m.id = s.meeting_id
        WHERE s.text LIKE ?
          AND (? = '' OR m.folder_id = ?)
        ORDER BY m.started_at DESC, s.idx
        LIMIT ?
        """, ["%\(trimmed)%", folderId, folderId, limit])
      for row in rows {
        let key = "\(row["meeting_id"] as? String ?? "")-\(row["start_ms"] as? Int64 ?? 0)"
        if seen.contains(key) {
          continue
        }
        seen.insert(key)
        hits.append(row)
      }
    }
    return hits
  }

  /// The FTS5 expression: each word as a prefix, joined with OR.
  static func ftsQuery(_ words: [String]) -> String? {
    let terms: [String] = words.compactMap { word in
      guard !word.isEmpty,
            word.allSatisfy({ $0.isLetter || $0.isNumber })
      else { return nil }
      return "\"\(word)\"*"
    }
    return terms.isEmpty ? nil : terms.joined(separator: " OR ")
  }

  /// The meeting audio, or nothing when the file is gone.
  func meetingAudio(_ id: String) throws -> String {
    try open()
    guard let row = try query("SELECT dir FROM meetings WHERE id = ?", [id]).first,
          let dir = row["dir"] as? String
    else { return "" }
    let path = URL(fileURLWithPath: dir).appendingPathComponent("mixed.wav")
    return FileManager.default.fileExists(atPath: path.path) ? path.path : ""
  }

  /// Replaces the transcript of one meeting with the model output.
  func saveSegments(meetingId: String, segments: [[String: Any]]) throws {
    try open()
    try run("DELETE FROM segments WHERE meeting_id = ?", [meetingId])
    try run("DELETE FROM segments_fts WHERE meeting_id = ?", [meetingId])
    for (index, segment) in segments.enumerated() {
      let text = segment["text"] as? String ?? ""
      let start = (segment["start_ms"] as? NSNumber)?.int64Value ?? 0
      let end = (segment["end_ms"] as? NSNumber)?.int64Value ?? start
      let speaker = segment["speaker"] as? String ?? "Speaker"
      try run(
        """
        INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text)
        VALUES (?, ?, ?, ?, ?, ?)
        """, [meetingId, index, start, end, speaker, text])
      try run(
        "INSERT INTO segments_fts (text, meeting_id, idx) VALUES (?, ?, ?)",
        [text, meetingId, index])
    }
    try run(
      "UPDATE meetings SET status = 'transcribed', error = NULL WHERE id = ?",
      [meetingId])
  }

  // MARK: Plumbing

  private func exec(_ sql: String) throws {
    var error: UnsafeMutablePointer<CChar>?
    guard sqlite3_exec(db, sql, nil, nil, &error) == SQLITE_OK else {
      let message = error.map { String(cString: $0) } ?? "sqlite error"
      sqlite3_free(error)
      throw NSError(
        domain: "muesli.store", code: 2,
        userInfo: [NSLocalizedDescriptionKey: message])
    }
  }

  private func prepare(_ sql: String, _ bind: [Any]) throws -> OpaquePointer? {
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else {
      throw NSError(
        domain: "muesli.store", code: 3,
        userInfo: [
          NSLocalizedDescriptionKey: String(cString: sqlite3_errmsg(db))
        ])
    }
    for (offset, value) in bind.enumerated() {
      let index = Int32(offset + 1)
      switch value {
      case let text as String:
        sqlite3_bind_text(statement, index, text, -1, SQLITE_TRANSIENT)
      case let number as Int:
        sqlite3_bind_int64(statement, index, Int64(number))
      case let number as Int64:
        sqlite3_bind_int64(statement, index, number)
      case let number as Double:
        sqlite3_bind_double(statement, index, number)
      case let flag as Bool:
        sqlite3_bind_int(statement, index, flag ? 1 : 0)
      default:
        sqlite3_bind_null(statement, index)
      }
    }
    return statement
  }

  private func query(_ sql: String, _ bind: [Any] = []) throws -> [[String: Any]] {
    let statement = try prepare(sql, bind)
    defer { sqlite3_finalize(statement) }
    var rows: [[String: Any]] = []
    while sqlite3_step(statement) == SQLITE_ROW {
      var row: [String: Any] = [:]
      for column in 0..<sqlite3_column_count(statement) {
        let name = String(cString: sqlite3_column_name(statement, column))
        switch sqlite3_column_type(statement, column) {
        case SQLITE_TEXT:
          row[name] = String(cString: sqlite3_column_text(statement, column))
        case SQLITE_INTEGER:
          row[name] = sqlite3_column_int64(statement, column)
        case SQLITE_FLOAT:
          row[name] = sqlite3_column_double(statement, column)
        default:
          row[name] = NSNull()
        }
      }
      rows.append(row)
    }
    return rows
  }

  private func run(_ sql: String, _ bind: [Any] = []) throws {
    let statement = try prepare(sql, bind)
    defer { sqlite3_finalize(statement) }
    guard sqlite3_step(statement) == SQLITE_DONE else {
      throw NSError(
        domain: "muesli.store", code: 4,
        userInfo: [
          NSLocalizedDescriptionKey: String(cString: sqlite3_errmsg(db))
        ])
    }
  }
}

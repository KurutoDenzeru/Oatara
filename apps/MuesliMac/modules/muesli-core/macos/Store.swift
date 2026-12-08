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
      SELECT id, title, body, created_at, updated_at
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

  func deleteNote(_ id: String) throws {
    try open()
    try run("DELETE FROM notes WHERE id = ?", [id])
  }

  func listFolders() throws -> [[String: Any]] {
    try open()
    return try query(
      "SELECT id, name, created_at FROM folders ORDER BY created_at")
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

  /// Keyword hits over the transcripts, used to ground chat answers.
  func searchSegments(_ term: String, limit: Int) throws -> [[String: Any]] {
    try open()
    return try query(
      """
      SELECT meeting_id, speaker, text FROM segments
      WHERE text LIKE ? ORDER BY idx LIMIT ?
      """, ["%\(term)%", limit])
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

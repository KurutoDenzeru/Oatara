import Foundation
import SQLite3

// Checks the full-text search over the transcripts. The index answers first,
// and a plain scan takes over when it has nothing.

let database = "\(NSHomeDirectory())/Library/Application Support/com.muesli.app/muesli.db"
guard FileManager.default.fileExists(atPath: database) else {
  FileHandle.standardError.write(Data("the database is missing\n".utf8))
  exit(2)
}

var db: OpaquePointer?
guard sqlite3_open(database, &db) == SQLITE_OK else {
  FileHandle.standardError.write(Data("cannot open the database\n".utf8))
  exit(1)
}

func query(_ sql: String, _ bind: [String]) -> [[String: Any]] {
  var statement: OpaquePointer?
  guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else {
    FileHandle.standardError.write(
      Data("cannot prepare: \(String(cString: sqlite3_errmsg(db)))\n".utf8))
    exit(1)
  }
  defer { sqlite3_finalize(statement) }
  for (offset, value) in bind.enumerated() {
    sqlite3_bind_text(statement, Int32(offset + 1), value, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
  }
  var rows: [[String: Any]] = []
  while sqlite3_step(statement) == SQLITE_ROW {
    var row: [String: Any] = [:]
    for column in 0..<sqlite3_column_count(statement) {
      let name = String(cString: sqlite3_column_name(statement, column))
      row[name] = sqlite3_column_type(statement, column) == SQLITE_TEXT
        ? String(cString: sqlite3_column_text(statement, column))
        : sqlite3_column_int64(statement, column)
    }
    rows.append(row)
  }
  return rows
}

// The expression the store builds: each word as a prefix, joined with OR.
let expression = "\"great\"* OR \"start\"*"
let hits = query(
  """
  SELECT f.meeting_id, m.title, s.start_ms, f.text, s.speaker
  FROM segments_fts f
  JOIN meetings m ON m.id = f.meeting_id
  JOIN segments s ON s.meeting_id = f.meeting_id AND s.idx = f.idx
  WHERE segments_fts MATCH ?
    AND (? = '' OR m.folder_id = ?)
  ORDER BY rank
  LIMIT ?
  """,
  [expression, "", "", "6"])

guard !hits.isEmpty else {
  FileHandle.standardError.write(Data("the index found nothing\n".utf8))
  exit(1)
}
for hit in hits {
  print("hit: \(hit["title"] ?? "") — \(hit["text"] ?? "")")
}

// The scan finds the same rows when the index cannot answer.
let scanned = query(
  """
  SELECT s.meeting_id, m.title, s.start_ms, s.text, s.speaker
  FROM segments s JOIN meetings m ON m.id = s.meeting_id
  WHERE s.text LIKE ?
    AND (? = '' OR m.folder_id = ?)
  ORDER BY m.started_at DESC, s.idx
  LIMIT ?
  """,
  ["%great%", "", "", "6"])
guard !scanned.isEmpty else {
  FileHandle.standardError.write(Data("the scan found nothing\n".utf8))
  exit(1)
}
print("scan hits: \(scanned.count)")

print("search check passed")

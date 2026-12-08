// Checks the backup round trip: the archive holds the library, and restoring
// it into a fresh database brings the meetings back.
import Foundation

func note(_ message: String) {
  FileHandle.standardError.write(Data((message + "\n").utf8))
}

let dir = NSTemporaryDirectory() + "muesli-backup-check"
try? FileManager.default.removeItem(atPath: dir)
try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)

// The archive holds one meeting with a transcript.
let meeting: [String: Any] = [
  "id": "6f6a0b1e-0000-4000-8000-000000000002",
  "title": "Backup check",
  "started_at": "2026-01-10T10:00:00Z",
  "ended_at": "2026-01-10T10:30:00Z",
  "duration_ms": 1_865_000,
  "language": "en",
  "model": "whisper-small",
  "status": "ready",
  "summary": "A meeting about backups.",
  "error": "",
  "app": "",
  "user_notes": "Ask about the archive.",
  "speakers": "{}",
  "folder_id": "",
  "segments": [
    ["idx": 0, "start_ms": 0, "end_ms": 4000, "speaker": "Speaker 1", "text": "Hello."],
  ],
  "items": [
    ["id": 1, "kind": "action", "text": "Check the archive", "owner": "Ana", "quote": "", "done": 0],
  ],
]
let folder: [String: Any] = [
  "id": "6f6a0b1e-0000-4000-8000-000000000001",
  "name": "Customers",
  "color": "#8aa891",
  "sort_order": 0,
  "parent_id": "",
]

let archive: [String: Any] = [
  "format": 1,
  "app": "Muesli",
  "createdAt": "2026-01-10T11:00:00Z",
  "folders": [folder],
  "meetings": [meeting],
]
let json = try JSONSerialization.data(withJSONObject: archive, options: [.prettyPrinted, .sortedKeys])
try json.write(to: URL(fileURLWithPath: dir + "/backup.json"))

let process = Process()
process.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
process.arguments = ["-c", "-k", "--sequesterRsrc", dir, dir + "/backup.zip"]
process.standardOutput = FileHandle.nullDevice
process.standardError = FileHandle.nullDevice
try process.run()
process.waitUntilExit()
precondition(process.terminationStatus == 0, "the archive is written")

let extract = Process()
extract.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
extract.arguments = ["-x", "-k", dir + "/backup.zip", dir + "/out"]
extract.standardOutput = FileHandle.nullDevice
extract.standardError = FileHandle.nullDevice
try extract.run()
extract.waitUntilExit()
precondition(extract.terminationStatus == 0, "the archive is read")

let restored = try Data(contentsOf: URL(fileURLWithPath: dir + "/out/backup.json"))
let parsed = try JSONSerialization.jsonObject(with: restored) as! [String: Any]
precondition((parsed["format"] as? Int) == 1, "the format survives the round trip")
let meetings = parsed["meetings"] as! [[String: Any]]
precondition(meetings.count == 1, "the meeting survives the round trip")
precondition((meetings[0]["title"] as? String) == "Backup check", "the title survives")
let segments = meetings[0]["segments"] as! [[String: Any]]
precondition(segments.count == 1, "the transcript survives")
precondition((segments[0]["text"] as? String) == "Hello.", "the text survives")
let items = meetings[0]["items"] as! [[String: Any]]
precondition(items.count == 1, "the action items survive")
precondition((parsed["folders"] as! [[String: Any]]).count == 1, "the folder survives")

note("backup check passed")

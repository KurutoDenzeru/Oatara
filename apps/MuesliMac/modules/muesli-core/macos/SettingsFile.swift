import Foundation

/// settings.json, shared by the React Native module and the native windows.
///
/// Keys are the camelCase names the Rust app wrote, so the file keeps working
/// across both halves of the app.
enum SettingsFile {
  static var url: URL? {
    guard
      let support = try? FileManager.default.url(
        for: .applicationSupportDirectory,
        in: .userDomainMask,
        appropriateFor: nil,
        create: true
      )
    else {
      return nil
    }
    let dir = support.appendingPathComponent("com.muesli.app", isDirectory: true)
    try? FileManager.default.createDirectory(
      at: dir, withIntermediateDirectories: true)
    return dir.appendingPathComponent("settings.json")
  }

  static func read() -> [String: Any] {
    guard let url, let data = try? Data(contentsOf: url) else { return [:] }
    guard
      let value = try? JSONSerialization.jsonObject(with: data)
        as? [String: Any]
    else { return [:] }
    return value
  }

  /// Writes the keys and keeps every other value in the file.
  static func merge(_ values: [String: Any]) throws {
    guard let url else {
      throw NSError(
        domain: "muesli.settings", code: 1,
        userInfo: [
          NSLocalizedDescriptionKey: "Application Support is not reachable"
        ])
    }
    var merged = read()
    for (key, value) in values {
      merged[key] = value
    }
    let data = try JSONSerialization.data(
      withJSONObject: merged, options: [.prettyPrinted, .sortedKeys])
    try data.write(to: url, options: .atomic)
  }

  @discardableResult
  static func set(_ key: String, _ value: Any) -> Bool {
    do {
      try merge([key: value])
      return true
    } catch {
      return false
    }
  }

  static func string(_ key: String) -> String? {
    read()[key] as? String
  }

  static func bool(_ key: String, fallback: Bool = false) -> Bool {
    (read()[key] as? Bool) ?? fallback
  }

  static func stringList(_ key: String) -> [String] {
    (read()[key] as? [String]) ?? []
  }

  static func dictionary(_ key: String) -> [String: Any] {
    (read()[key] as? [String: Any]) ?? [:]
  }
}

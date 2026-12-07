import Foundation
import React

/// Reads and writes settings.json, the same file the Rust app owned.
@objc(MuesliSettings)
final class MuesliSettings: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { false }

  private var url: URL? {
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
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir.appendingPathComponent("settings.json")
  }

  @objc func load(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let url, let data = try? Data(contentsOf: url) else {
      resolve([String: Any]())
      return
    }
    do {
      let value = try JSONSerialization.jsonObject(with: data)
      resolve(value)
    } catch {
      reject("settings_load", error.localizedDescription, error)
    }
  }

  @objc func save(
    _ values: NSDictionary,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let url else {
      reject("settings_path", "Application Support is not reachable", nil)
      return
    }
    var merged = [String: Any]()
    if let data = try? Data(contentsOf: url),
      let current = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    {
      merged = current
    }
    for (key, value) in values {
      guard let key = key as? String else { continue }
      merged[key] = value
    }
    do {
      let data = try JSONSerialization.data(withJSONObject: merged, options: [.prettyPrinted, .sortedKeys])
      try data.write(to: url, options: .atomic)
      resolve(nil)
    } catch {
      reject("settings_save", error.localizedDescription, error)
    }
  }
}

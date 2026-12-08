import Foundation
import React

/// Reads and writes settings.json, the same file the Rust app owned.
@objc(MuesliSettings)
final class MuesliSettings: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc func load(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(SettingsFile.read())
  }

  @objc func save(
    _ values: NSDictionary,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    var patch = [String: Any]()
    for (key, value) in values {
      guard let key = key as? String else { continue }
      patch[key] = value
    }
    do {
      try SettingsFile.merge(patch)
      resolve(nil)
    } catch {
      reject("settings_save", error.localizedDescription, error)
    }
  }
}

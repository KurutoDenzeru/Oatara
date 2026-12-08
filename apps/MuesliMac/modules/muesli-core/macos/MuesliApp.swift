import AppKit
import Foundation
import React

/// The small platform helpers the app needs: the version, opening a link, and
/// opening the right System Settings pane.
@objc(MuesliApp)
final class MuesliApp: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc func version(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    let bundle = Bundle.main
    let short = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
    let build = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String
    resolve(short ?? build ?? "0.0.0")
  }

  /// The platform the app runs on.
  @objc func platform(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve("macos")
  }

  /// Opens a link in the default browser.
  @objc func openUrl(
    _ url: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let target = URL(string: url), let scheme = target.scheme else {
      reject("bad_url", "That address cannot be opened", nil)
      return
    }
    NSWorkspace.shared.open(target)
    resolve(nil)
    _ = scheme
  }

  /// Opens the System Settings pane the user needs.
  ///
  /// The panes are the ones macOS uses for the permissions the app asks for.
  @objc func openSettingsPane(
    _ pane: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    let anchors: [String: String] = [
      "screen_recording": "Privacy_ScreenCapture",
      "microphone": "Privacy_Microphone",
      "calendar": "Privacy_Calendars",
      "internet_accounts": "InternetAccounts",
      "accessibility": "Privacy_Accessibility",
    ]
    guard let anchor = anchors[pane] else {
      reject("bad_pane", "That settings pane is unknown", nil)
      return
    }
    guard let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)") else {
      reject("bad_pane", "That settings pane cannot be opened", nil)
      return
    }
    NSWorkspace.shared.open(url)
    resolve(nil)
  }

  /// Saves text to a file the user picks.
  @objc func saveText(
    _ fileName: String,
    contents: String,
    fileExtension: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      let panel = NSSavePanel()
      let name = fileExtension.isEmpty ? fileName : "\(fileName).\(fileExtension)"
      panel.nameFieldStringValue = name
      panel.begin { response in
        guard response == .OK, let url = panel.url else {
          resolve(nil)
          return
        }
        do {
          try contents.write(to: url, atomically: true, encoding: .utf8)
          resolve(url.path)
        } catch {
          reject("save_text", error.localizedDescription, error)
        }
      }
    }
  }
}

import Foundation
import React

/// The bridge between the native sidebar and the React Native content.
///
/// The sidebar posts the section it selected; the content screens render it.
/// Settings and onboarding are native windows, so the screens only need to
/// know which section is showing.
@objc(MuesliShell)
final class MuesliShell: RCTEventEmitter {
  private static weak var shared: MuesliShell?
  private static var observing = false
  private static var lastSection = "home"

  override init() {
    super.init()
    MuesliShell.shared = self
  }

  @objc override static func requiresMainQueueSetup() -> Bool { true }

  override func supportedEvents() -> [String]! { ["muesli:section"] }

  override func startObserving() {
    MuesliShell.observing = true
    MuesliShell.emit(section: MuesliShell.lastSection)
  }

  override func stopObserving() {
    MuesliShell.observing = false
  }

  /// Moves the sidebar and tells the content. Called by the native chrome.
  static func emit(section: String) {
    lastSection = section
    let send = {
      guard observing, let shared else { return }
      shared.sendEvent(withName: "muesli:section", body: ["section": section])
    }
    if Thread.isMainThread { send() } else { DispatchQueue.main.async(execute: send) }
  }

  @objc func openSection(_ section: String) {
    DispatchQueue.main.async { ShellHost.select(section) }
  }

  @objc func openSettings() {
    DispatchQueue.main.async { ShellHost.openSettings() }
  }

  @objc func currentSection(
    _ resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock
  ) {
    resolve(MuesliShell.lastSection)
  }
}

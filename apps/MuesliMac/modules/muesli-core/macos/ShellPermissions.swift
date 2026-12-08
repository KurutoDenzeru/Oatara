import AppKit
import AVFoundation
import CoreGraphics

/// The two system permissions the app asks for, read and requested the same way
/// the React Native screens do.
enum ShellPermissions {
  static func microphone() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return "granted"
    case .denied, .restricted: return "denied"
    default: return "undetermined"
    }
  }

  static func screen() -> Bool {
    CGPreflightScreenCaptureAccess()
  }

  static func requestMicrophone(_ done: @escaping (Bool) -> Void) {
    AVCaptureDevice.requestAccess(for: .audio) { granted in
      DispatchQueue.main.async { done(granted) }
    }
  }

  static func requestScreen() -> Bool {
    CGRequestScreenCaptureAccess()
  }

  /// macOS records a screen decision once, so a second ask has to open the pane.
  static func openScreenSettings() {
    open("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
  }

  static func openMicrophoneSettings() {
    open("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
  }

  private static func open(_ target: String) {
    guard let url = URL(string: target) else { return }
    NSWorkspace.shared.open(url)
  }
}

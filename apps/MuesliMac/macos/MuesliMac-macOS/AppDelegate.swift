// [macOS]

import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import SwiftUI
import muesli_core

@main
struct MuesliMacApp: App {
  @NSApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

  var body: some Scene {
    Window("Muesli", id: "main") {
      ShellView(factory: appDelegate.reactNativeFactory)
    }
    .defaultSize(width: 1180, height: 760)
    .commands {
      CommandGroup(replacing: .appSettings) {
        Button("Settings…") { ShellHost.openSettings() }
          .keyboardShortcut(",", modifiers: .command)
      }
    }
  }
}

// MARK: - App Delegate

class AppDelegate: NSObject, NSApplicationDelegate {
  private let reactNativeDelegate: ReactNativeDelegate
  let reactNativeFactory: RCTReactNativeFactory
  private var statusItem: NSStatusItem?

  override init() {
    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory
    super.init()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    let item = NSStatusBar.system.statusItem(
      withLength: NSStatusItem.variableLength)
    item.button?.image = NSImage(
      systemSymbolName: "waveform", accessibilityDescription: "Muesli")

    let menu = NSMenu()
    let open = NSMenuItem(
      title: "Open Muesli", action: #selector(showMainWindow), keyEquivalent: "o")
    open.target = self
    menu.addItem(open)
    let settings = NSMenuItem(
      title: "Settings…", action: #selector(openSettings), keyEquivalent: ",")
    settings.target = self
    menu.addItem(settings)
    menu.addItem(.separator())
    let quit = NSMenuItem(
      title: "Quit Muesli", action: #selector(NSApplication.terminate(_:)),
      keyEquivalent: "q")
    quit.target = NSApp
    menu.addItem(quit)

    item.menu = menu
    statusItem = item
  }

  @objc private func showMainWindow() {
    NSApp.activate(ignoringOtherApps: true)
    for window in NSApp.windows where window.canBecomeMain {
      window.makeKeyAndOrderFront(nil)
    }
  }

  @objc private func openSettings() {
    ShellHost.openSettings()
  }
}

// MARK: - React Native Delegate

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}

// MARK: - The native shell

/// Hosts the split view: the AppKit sidebar, the toolbar, and the React Native
/// content as the detail pane.
struct ShellView: NSViewRepresentable {
  let factory: RCTReactNativeFactory

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeNSView(context: Context) -> NSView {
    let root = factory.rootViewFactory.view(withModuleName: "MuesliMac")
    let controller = ShellHost.makeController(rootView: root)
    context.coordinator.controller = controller

    let container = NSView()
    let child = controller.view
    child.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(child)
    NSLayoutConstraint.activate([
      child.topAnchor.constraint(equalTo: container.topAnchor),
      child.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      child.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      child.bottomAnchor.constraint(equalTo: container.bottomAnchor),
    ])
    return container
  }

  func updateNSView(_ nsView: NSView, context: Context) {}

  final class Coordinator {
    var controller: NSViewController?
  }
}

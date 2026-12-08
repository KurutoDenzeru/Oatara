import AppKit

/// The app window: a native split view with a source-list sidebar, the React
/// Native content in the detail pane, a unified toolbar, and the splash.
public final class ShellHost: NSObject {
  static weak var split: ShellSplitController?

  /// Built once by the SwiftUI app and handed to the window.
  public static func makeController(rootView: NSView) -> NSViewController {
    let controller = ShellSplitController(rootView: rootView)
    split = controller
    return controller
  }

  /// Called by the sidebar footer and by the React Native module.
  public static func openSettings() {
    ShellSettingsWindow.shared.show()
  }

  static func select(_ id: String) {
    split?.select(id)
  }

  /// Shows the first-run sheet again, from the About pane.
  static func presentOnboarding() {
    split?.showOnboarding()
  }

  static var version: String {
    Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
  }
}

final class ShellSplitController: NSSplitViewController, NSToolbarDelegate {
  private let sidebar = ShellSidebarController()
  private let content: ShellContentController
  private var toolbarInstalled = false
  private var announced = false

  init(rootView: NSView) {
    content = ShellContentController(rootView: rootView)
    super.init(nibName: nil, bundle: nil)

    let side = NSSplitViewItem(sidebarWithViewController: sidebar)
    side.minimumThickness = 190
    side.maximumThickness = 260
    side.canCollapse = true
    addSplitViewItem(side)
    addSplitViewItem(NSSplitViewItem(viewController: content))

    sidebar.onSelect = { [weak self] id in self?.select(id) }
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func viewDidAppear() {
    super.viewDidAppear()
    guard let window = view.window else { return }
    configure(window)
    if !announced {
      announced = true
      sidebar.select(sidebar.current, notify: true)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
      self?.presentOnboardingIfNeeded()
    }
  }

  func select(_ id: String) {
    sidebar.select(id, notify: false)
    MuesliShell.emit(section: id)
  }

  private func configure(_ window: NSWindow) {
    window.title = "Muesli"
    window.toolbarStyle = .unified
    window.setContentSize(NSSize(width: 1180, height: 760))
    window.minSize = NSSize(width: 900, height: 560)

    if !toolbarInstalled {
      toolbarInstalled = true
      let toolbar = NSToolbar(identifier: "app.muesli.main")
      toolbar.delegate = self
      toolbar.displayMode = .iconOnly
      toolbar.allowsUserCustomization = false
      window.toolbar = toolbar
    }
  }

  @objc private func record() {
    select("record")
  }

  @objc private func toggleSidebarAction() {
    let item = splitViewItems[0]
    item.isCollapsed.toggle()
  }

  private func presentOnboardingIfNeeded() {
    guard !SettingsFile.bool("onboarded") else { return }
    showOnboarding()
  }

  /// Presents the first-run sheet. It owns the window until the user finishes.
  func showOnboarding() {
    guard presentedViewControllers?.isEmpty ?? true else { return }
    NSApp.activate(ignoringOtherApps: true)
    let onboarding = ShellOnboardingController()
    onboarding.onFinish = { [weak self] in
      guard let self else { return }
      self.dismiss(onboarding)
    }
    presentAsSheet(onboarding)
  }

  // MARK: Toolbar

  private enum Item {
    static let record = NSToolbarItem.Identifier("app.muesli.record")
    static let sidebar = NSToolbarItem.Identifier("app.muesli.sidebar")
  }

  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar)
    -> [NSToolbarItem.Identifier]
  {
    [Item.sidebar, .flexibleSpace, Item.record]
  }

  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar)
    -> [NSToolbarItem.Identifier]
  {
    [Item.sidebar, Item.record, .flexibleSpace, .space]
  }

  func toolbar(
    _ toolbar: NSToolbar,
    itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
    willBeInsertedIntoToolbar flag: Bool
  ) -> NSToolbarItem? {
    let item = NSToolbarItem(itemIdentifier: itemIdentifier)
    switch itemIdentifier {
    case Item.record:
      item.label = "New recording"
      item.paletteLabel = "New recording"
      item.toolTip = "Start a recording"
      item.image = NSImage(
        systemSymbolName: "record.circle", accessibilityDescription: nil)
      item.target = self
      item.action = #selector(record)
      item.isBordered = true
    case Item.sidebar:
      item.label = "Sidebar"
      item.paletteLabel = "Sidebar"
      item.toolTip = "Show or hide the sidebar"
      item.image = NSImage(
        systemSymbolName: "sidebar.left", accessibilityDescription: nil)
      item.target = self
      item.action = #selector(toggleSidebarAction)
    default:
      return nil
    }
    return item
  }
}

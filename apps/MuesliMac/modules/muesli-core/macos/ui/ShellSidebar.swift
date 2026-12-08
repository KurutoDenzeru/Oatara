import AppKit

/// The macOS source list. A real `NSTableView` in source-list style, so the
/// rows match Finder and Mail: the system accent, the system emphasis, and the
/// system sidebar material.
final class ShellSidebarController: NSViewController, NSTableViewDataSource,
  NSTableViewDelegate
{
  struct Item {
    let id: String
    let title: String
    let symbol: String
  }

  static let items: [Item] = [
    Item(id: "home", title: "Home", symbol: "house"),
    Item(id: "record", title: "Record", symbol: "record.circle"),
    Item(id: "meetings", title: "Meetings", symbol: "list.bullet.rectangle"),
    Item(id: "notes", title: "Notes", symbol: "note.text"),
    Item(id: "chat", title: "Chat", symbol: "bubble.left.and.bubble.right"),
  ]

  /// Called when the user clicks a row. Programmatic selection stays silent.
  var onSelect: ((String) -> Void)?
  private(set) var current = "home"

  private let table = NSTableView()
  private let scroll = NSScrollView()
  private var quiet = false
  private var ready = false

  override func viewDidAppear() {
    super.viewDidAppear()
    ready = true
  }

  override func loadView() {
    let effect = NSVisualEffectView()
    effect.material = .sidebar
    effect.blendingMode = .behindWindow
    effect.state = .followsWindowActiveState
    view = effect

    table.headerView = nil
    table.style = .sourceList
    table.rowHeight = 28
    table.intercellSpacing = NSSize(width: 0, height: 2)
    table.backgroundColor = .clear
    table.selectionHighlightStyle = .regular
    table.allowsEmptySelection = false
    table.allowsMultipleSelection = false
    let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("item"))
    column.resizingMask = .autoresizingMask
    table.addTableColumn(column)
    table.dataSource = self
    table.delegate = self
    table.reloadData()

    scroll.documentView = table
    scroll.drawsBackground = false
    scroll.hasVerticalScroller = false
    scroll.autohidesScrollers = true
    scroll.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(scroll)

    let settings = NSButton(
      title: "Settings", target: self, action: #selector(openSettings))
    settings.isBordered = false
    settings.font = .systemFont(ofSize: 12)
    settings.contentTintColor = .secondaryLabelColor
    settings.image = NSImage(
      systemSymbolName: "gearshape", accessibilityDescription: nil)
    settings.imagePosition = .imageLeading
    settings.alignment = .left

    let version = NSTextField(labelWithString: "Version \(ShellHost.version)")
    version.font = .systemFont(ofSize: 10)
    version.textColor = .tertiaryLabelColor

    let footer = ShellStyle.stack([settings, version], .vertical, spacing: 4)
    footer.edgeInsets = NSEdgeInsets(top: 0, left: 12, bottom: 0, right: 12)
    view.addSubview(footer)

    NSLayoutConstraint.activate([
      scroll.topAnchor.constraint(equalTo: view.topAnchor, constant: 6),
      scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      scroll.bottomAnchor.constraint(equalTo: footer.topAnchor, constant: -6),
      footer.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      footer.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      footer.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -12),
    ])

    select(current, notify: false)
  }

  /// Moves the highlight without calling back into the app.
  func select(_ id: String, notify: Bool) {
    guard let row = Self.items.firstIndex(where: { $0.id == id }) else { return }
    current = id
    quiet = true
    if table.selectedRow != row {
      table.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
    }
    quiet = false
    if notify {
      onSelect?(id)
    }
  }

  @objc private func openSettings() {
    ShellHost.openSettings()
  }

  // MARK: Data source

  func numberOfRows(in tableView: NSTableView) -> Int {
    Self.items.count
  }

  func tableView(
    _ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int
  ) -> NSView? {
    let item = Self.items[row]
    let cell = SidebarCell()
    cell.identifier = NSUserInterfaceItemIdentifier("cell")
    cell.label.stringValue = item.title
    cell.icon.image = NSImage(
      systemSymbolName: item.symbol, accessibilityDescription: nil)
    return cell
  }

  func tableViewSelectionDidChange(_ notification: Notification) {
    guard ready, !quiet else { return }
    let row = table.selectedRow
    guard row >= 0, row < Self.items.count else { return }
    let id = Self.items[row].id
    current = id
    onSelect?(id)
  }
}

/// One sidebar row. The symbol and the label are laid out here, and the colors
/// follow the window state the way `NSTableCellView` does for its own views.
final class SidebarCell: NSTableCellView {
  let icon = NSImageView()
  let label = NSTextField(labelWithString: "")

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    icon.translatesAutoresizingMaskIntoConstraints = false
    icon.imageScaling = .scaleProportionallyUpOrDown
    icon.contentTintColor = .secondaryLabelColor
    label.translatesAutoresizingMaskIntoConstraints = false
    label.font = .systemFont(ofSize: 13)
    label.lineBreakMode = .byTruncatingTail
    addSubview(icon)
    addSubview(label)
    NSLayoutConstraint.activate([
      icon.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 4),
      icon.centerYAnchor.constraint(equalTo: centerYAnchor),
      icon.widthAnchor.constraint(equalToConstant: 16),
      icon.heightAnchor.constraint(equalToConstant: 16),
      label.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 8),
      label.trailingAnchor.constraint(
        lessThanOrEqualTo: trailingAnchor, constant: -6),
      label.centerYAnchor.constraint(equalTo: centerYAnchor),
    ])
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override var backgroundStyle: NSView.BackgroundStyle {
    didSet {
      let emphasized = backgroundStyle == .emphasized
      label.textColor =
        emphasized ? .alternateSelectedControlTextColor : .labelColor
      icon.contentTintColor =
        emphasized ? .alternateSelectedControlTextColor : .secondaryLabelColor
    }
  }
}

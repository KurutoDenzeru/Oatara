import AppKit

/// Small builders for the programmatic AppKit UI. Every control is a real
/// AppKit view, so the app follows the system appearance, the accent color, and
/// the accessibility settings macOS already offers.
enum ShellStyle {
  static let contentPadding: CGFloat = 24

  static func label(
    _ text: String,
    size: CGFloat = 13,
    weight: NSFont.Weight = .regular,
    color: NSColor = .labelColor
  ) -> NSTextField {
    let field = NSTextField(labelWithString: text)
    field.font = .systemFont(ofSize: size, weight: weight)
    field.textColor = color
    field.lineBreakMode = .byWordWrapping
    field.maximumNumberOfLines = 0
    return field
  }

  static func symbol(
    _ name: String, size: CGFloat = 13, color: NSColor? = nil
  ) -> NSImageView {
    let view = NSImageView()
    view.image = NSImage(
      systemSymbolName: name, accessibilityDescription: nil
    )?.withSymbolConfiguration(
      NSImage.SymbolConfiguration(pointSize: size, weight: .regular))
    view.contentTintColor = color
    view.imageScaling = .scaleProportionallyDown
    view.translatesAutoresizingMaskIntoConstraints = false
    return view
  }

  static func stack(
    _ views: [NSView],
    _ axis: NSUserInterfaceLayoutOrientation = .vertical,
    spacing: CGFloat = 8
  ) -> NSStackView {
    let stack = NSStackView(views: views)
    stack.orientation = axis
    stack.alignment = axis == .vertical ? .leading : .centerY
    stack.spacing = spacing
    stack.translatesAutoresizingMaskIntoConstraints = false
    return stack
  }

  static func button(
    _ title: String,
    symbol: String? = nil,
    target: AnyObject?,
    action: Selector?
  ) -> NSButton {
    let button = NSButton(title: title, target: target, action: action)
    button.bezelStyle = .rounded
    button.controlSize = .regular
    if let symbol,
      let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
    {
      button.image = image
      button.imagePosition = .imageLeading
    }
    return button
  }

  /// A rounded surface, the macOS counterpart of the old cards. A plain view
  /// with a layer, so auto layout sizes it from its content and the fill color
  /// follows the system appearance.
  static func card(_ views: [NSView], spacing: CGFloat = 12) -> NSView {
    let card = ShellCard()
    let inner = stack(views, .vertical, spacing: spacing)
    card.addSubview(inner)
    NSLayoutConstraint.activate([
      inner.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
      inner.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
      inner.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
      inner.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14),
    ])
    return card
  }

  /// Title and hint on the left, the control on the right.
  static func row(
    _ title: String, hint: String? = nil, control: NSView
  ) -> NSStackView {
    var left: [NSView] = [label(title)]
    if let hint {
      left.append(label(hint, size: 11, color: .secondaryLabelColor))
    }
    let description = stack(left, .vertical, spacing: 2)
    description.setContentHuggingPriority(.defaultLow, for: .horizontal)
    let spacer = NSView()
    spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
    spacer.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    let row = stack([description, spacer, control], .horizontal, spacing: 12)
    row.alignment = .centerY
    return row
  }

  static func switchControl(
    _ state: Bool, target: AnyObject?, action: Selector?
  ) -> NSSwitch {
    let control = NSSwitch()
    control.state = state ? .on : .off
    control.target = target
    control.action = action
    return control
  }

  static func popup(
    _ items: [(String, Any?)],
    selected: Any?,
    target: AnyObject?,
    action: Selector?
  ) -> NSPopUpButton {
    let popup = NSPopUpButton(frame: .zero, pullsDown: false)
    for (title, value) in items {
      let entry = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      entry.representedObject = value
      popup.menu?.addItem(entry)
    }
    if let selected,
      let index = popup.itemArray.firstIndex(where: {
        String(describing: $0.representedObject ?? "") == String(describing: selected)
      })
    {
      popup.selectItem(at: index)
    }
    popup.target = target
    popup.action = action
    return popup
  }

  static func textField(
    _ value: String, placeholder: String = ""
  ) -> NSTextField {
    let field = NSTextField(string: value)
    field.placeholderString = placeholder
    field.font = .systemFont(ofSize: 12)
    field.translatesAutoresizingMaskIntoConstraints = false
    field.widthAnchor.constraint(greaterThanOrEqualToConstant: 180).isActive = true
    return field
  }

  static func secureField(_ value: String) -> NSSecureTextField {
    let field = NSSecureTextField(string: value)
    field.font = .systemFont(ofSize: 12)
    field.translatesAutoresizingMaskIntoConstraints = false
    field.widthAnchor.constraint(greaterThanOrEqualToConstant: 180).isActive = true
    return field
  }

  static func progress() -> NSProgressIndicator {
    let bar = NSProgressIndicator()
    bar.isIndeterminate = false
    bar.minValue = 0
    bar.maxValue = 1
    bar.doubleValue = 0
    bar.translatesAutoresizingMaskIntoConstraints = false
    bar.widthAnchor.constraint(greaterThanOrEqualToConstant: 160).isActive = true
    return bar
  }

  static func separator() -> NSBox {
    let line = NSBox()
    line.boxType = .separator
    line.translatesAutoresizingMaskIntoConstraints = false
    return line
  }
}

/// The rounded surface behind a group of rows.
final class ShellCard: NSView {
  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    layer?.cornerRadius = 10
    layer?.borderWidth = 1
    translatesAutoresizingMaskIntoConstraints = false
    paint()
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    paint()
  }

  private func paint() {
    let color = NSColor.controlBackgroundColor
    let border = NSColor.separatorColor
    effectiveAppearance.performAsCurrentDrawingAppearance {
      layer?.backgroundColor = color.cgColor
      layer?.borderColor = border.cgColor
    }
  }
}

/// A document view for a scroll view that starts at the top edge.
final class ShellFlippedView: NSView {
  override var isFlipped: Bool { true }
}

import AppKit

/// The first frame: the icon, the name, a rule, and the tagline.
///
/// It covers the React Native view until the library has loaded, then fades
/// away. A click or a key cuts it short, so it never delays a user.
final class ShellSplashView: NSView {
  private let stage = NSStackView()
  private var dismissed = false

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor

    let icon = NSImageView()
    icon.image = NSApp.applicationIconImage
    icon.imageScaling = .scaleProportionallyUpOrDown
    icon.translatesAutoresizingMaskIntoConstraints = false
    icon.widthAnchor.constraint(equalToConstant: 96).isActive = true
    icon.heightAnchor.constraint(equalToConstant: 96).isActive = true

    let name = NSTextField(labelWithString: "Muesli")
    name.font = NSFont(name: "New York", size: 34) ?? .systemFont(ofSize: 34, weight: .medium)
    name.textColor = .labelColor

    let rule = NSBox()
    rule.boxType = .custom
    rule.fillColor = .tertiaryLabelColor
    rule.borderWidth = 0
    rule.translatesAutoresizingMaskIntoConstraints = false
    rule.widthAnchor.constraint(equalToConstant: 44).isActive = true
    rule.heightAnchor.constraint(equalToConstant: 1).isActive = true

    let tagline = NSTextField(labelWithString: "Local meeting notes")
    tagline.font = .systemFont(ofSize: 12)
    tagline.textColor = .secondaryLabelColor

    stage.orientation = .vertical
    stage.alignment = .centerX
    stage.spacing = 12
    for part in [icon, name, rule, tagline] {
      stage.addArrangedSubview(part)
    }
    stage.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stage)
    NSLayoutConstraint.activate([
      stage.centerXAnchor.constraint(equalTo: centerXAnchor),
      stage.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -12),
    ])
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override var acceptsFirstResponder: Bool { true }

  override func mouseDown(with event: NSEvent) {
    dismiss()
  }

  override func keyDown(with event: NSEvent) {
    dismiss()
  }

  func dismiss() {
    guard !dismissed else { return }
    dismissed = true
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0.24
      animator().alphaValue = 0
    } completionHandler: {
      DispatchQueue.main.async {
        self.removeFromSuperview()
      }
    }
  }
}

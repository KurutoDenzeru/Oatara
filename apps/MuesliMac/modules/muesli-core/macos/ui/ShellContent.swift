import AppKit

/// Hosts the React Native view and the native splash above it.
final class ShellContentController: NSViewController {
  private let rootView: NSView
  private var splash: ShellSplashView?

  init(rootView: NSView) {
    self.rootView = rootView
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func loadView() {
    let container = NSView()
    container.translatesAutoresizingMaskIntoConstraints = false
    view = container
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    rootView.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(rootView)
    NSLayoutConstraint.activate([
      rootView.topAnchor.constraint(equalTo: view.topAnchor),
      rootView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      rootView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      rootView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
  }

  override func viewDidAppear() {
    super.viewDidAppear()
    guard splash == nil else { return }
    let cover = ShellSplashView(frame: view.bounds)
    cover.autoresizingMask = [.width, .height]
    view.addSubview(cover)
    splash = cover
    view.window?.makeFirstResponder(cover)

    // Reduce Motion shortens the hold, the same rule the web UI followed.
    let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let hold = reduced ? 0.35 : 1.25
    DispatchQueue.main.asyncAfter(deadline: .now() + hold) { [weak cover] in
      cover?.dismiss()
    }
  }
}

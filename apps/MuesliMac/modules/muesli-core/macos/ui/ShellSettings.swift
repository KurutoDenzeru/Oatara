import AppKit

/// The settings window. A native preferences window with a toolbar of panes,
/// the macOS convention: Cmd+, opens it, the panes live in the title bar.
final class ShellSettingsWindow: NSWindowController {
  static let shared = ShellSettingsWindow()

  private let tabs = NSTabViewController()

  private init() {
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 780, height: 620),
      styleMask: [.titled, .closable, .miniaturizable],
      backing: .buffered,
      defer: false)
    window.title = "Muesli Settings"
    window.isReleasedWhenClosed = false
    window.setFrameAutosaveName("MuesliSettingsFrame")
    window.center()
    super.init(window: window)

    tabs.tabStyle = .toolbar
    tabs.transitionOptions = []
    add("General", "gearshape", ShellGeneralPane())
    add("Appearance", "paintbrush", ShellAppearancePane())
    add("Models", "waveform", ShellModelsPane())
    add("AI notes", "sparkles", ShellAIPane())
    add("Calendar", "calendar", ShellCalendarPane())
    add("Backup", "externaldrive", ShellBackupPane())
    add("About", "info.circle", ShellAboutPane())
    window.contentViewController = tabs
    window.setContentSize(NSSize(width: 780, height: 620))
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  private func add(
    _ title: String, _ symbol: String, _ controller: NSViewController
  ) {
    let item = NSTabViewItem(viewController: controller)
    item.label = title
    item.image = NSImage(
      systemSymbolName: symbol, accessibilityDescription: title)
    tabs.addTabViewItem(item)
  }

  func show() {
    guard let window else { return }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }
}

/// A scrollable pane of stacked cards, shared by every settings tab.
class ShellPane: NSViewController {
  private let column = NSStackView()

  override func loadView() {
    preferredContentSize = NSSize(width: 760, height: 600)
    let scroll = NSScrollView()
    scroll.hasVerticalScroller = true
    scroll.drawsBackground = false
    scroll.autohidesScrollers = true
    view = scroll

    let document = ShellFlippedView()
    document.translatesAutoresizingMaskIntoConstraints = false

    column.orientation = .vertical
    column.alignment = .leading
    column.spacing = 16
    column.translatesAutoresizingMaskIntoConstraints = false
    document.addSubview(column)
    scroll.documentView = document
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: document.topAnchor, constant: 22),
      column.leadingAnchor.constraint(equalTo: document.leadingAnchor, constant: 26),
      column.trailingAnchor.constraint(equalTo: document.trailingAnchor, constant: -26),
      column.bottomAnchor.constraint(equalTo: document.bottomAnchor, constant: -22),
      document.widthAnchor.constraint(equalTo: scroll.contentView.widthAnchor),
    ])
  }

  /// Adds a full-width view to the pane.
  func add(_ view: NSView) {
    column.addArrangedSubview(view)
    view.widthAnchor.constraint(equalTo: column.widthAnchor).isActive = true
  }

  override func viewDidAppear() {
    super.viewDidAppear()
    scrollToTop()
  }

  /// Starts every pane at its heading, whatever the focus did on first show.
  private func scrollToTop() {
    guard let scroll = view as? NSScrollView else { return }
    scroll.contentView.scroll(to: NSPoint(x: 0, y: 0))
    scroll.reflectScrolledClipView(scroll.contentView)
  }

  func heading(_ title: String, _ hint: String? = nil) -> NSView {
    var views: [NSView] = [ShellStyle.label(title, size: 17, weight: .semibold)]
    if let hint {
      views.append(note(hint))
    }
    return ShellStyle.stack(views, .vertical, spacing: 3)
  }

  func note(_ text: String) -> NSTextField {
    let label = ShellStyle.label(text, size: 11, color: .secondaryLabelColor)
    label.preferredMaxLayoutWidth = 640
    return label
  }

  /// A switch bound to one settings key by its identifier.
  func toggle(_ key: String, _ fallback: Bool) -> NSSwitch {
    let control = ShellStyle.switchControl(
      SettingsFile.bool(key, fallback: fallback),
      target: self, action: #selector(toggleChanged(_:)))
    control.identifier = NSUserInterfaceItemIdentifier(key)
    return control
  }

  @objc func toggleChanged(_ sender: NSSwitch) {
    guard let key = sender.identifier?.rawValue else { return }
    SettingsFile.set(key, sender.state == .on)
  }
}

// MARK: - General

final class ShellGeneralPane: ShellPane {
  override func loadView() {
    super.loadView()
    add(heading("General", "Language, sources, and the recordings folder."))

    let language = NSPopUpButton(frame: .zero, pullsDown: false)
    language.addItem(withTitle: "Automatic (detect)")
    language.lastItem?.representedObject = ModelCatalog.auto
    for entry in ModelCatalog.languages {
      language.addItem(withTitle: "\(entry.label) · \(entry.native)")
      language.lastItem?.representedObject = entry.code
    }
    let current = SettingsFile.string("meetingLanguage") ?? ModelCatalog.auto
    if let index = language.itemArray.firstIndex(where: {
      ($0.representedObject as? String) == current
    }) {
      language.selectItem(at: index)
    }
    language.target = self
    language.action = #selector(languageChanged(_:))
    language.widthAnchor.constraint(equalToConstant: 240).isActive = true

    let devices = NSPopUpButton(frame: .zero, pullsDown: false)
    for device in MuesliCore.microphones() {
      devices.addItem(withTitle: device["name"] ?? "Input")
      devices.lastItem?.representedObject = device["id"]
    }
    if devices.numberOfItems == 0 {
      devices.addItem(withTitle: "No input found")
    }
    let selected = SettingsFile.string("micDevice") ?? ""
    if let index = devices.itemArray.firstIndex(where: {
      ($0.representedObject as? String) == selected
    }) {
      devices.selectItem(at: index)
    }
    devices.target = self
    devices.action = #selector(deviceChanged(_:))
    devices.widthAnchor.constraint(equalToConstant: 240).isActive = true

    add(ShellStyle.card([
      ShellStyle.row(
        "Meeting language", hint: "Automatic lets Whisper detect it.",
        control: language),
      ShellStyle.row("Input device", control: devices),
      ShellStyle.row("Record microphone", control: toggle("recordMic", true)),
      ShellStyle.row("Record system audio", control: toggle("recordSystem", true)),
      ShellStyle.row(
        "Live transcript", hint: "Shows the preview while the meeting runs.",
        control: toggle("liveTranscript", true)),
      ShellStyle.row(
        "Keep recordings", hint: "Audio stays only when this is on.",
        control: toggle("keepAudio", false)),
    ]))

    let reveal = NSButton(
      title: "Reveal in Finder", target: self, action: #selector(revealRecordings))
    reveal.bezelStyle = .rounded
    add(ShellStyle.card([
      ShellStyle.row(
        "Recordings", hint: "Where the audio and the transcript live.",
        control: reveal),
    ]))
  }

  @objc private func languageChanged(_ sender: NSPopUpButton) {
    let code = sender.selectedItem?.representedObject as? String
      ?? ModelCatalog.auto
    SettingsFile.set("meetingLanguage", code)
  }

  @objc private func deviceChanged(_ sender: NSPopUpButton) {
    guard let id = sender.selectedItem?.representedObject as? String else {
      return
    }
    SettingsFile.set("micDevice", id)
  }

  @objc private func revealRecordings() {
    NSWorkspace.shared.activateFileViewerSelecting([MuesliCore.meetingsDir()])
  }
}

// MARK: - Appearance

final class ShellAppearancePane: ShellPane {
  private let theme = NSSegmentedControl(
    labels: ["System", "Light", "Dark"], trackingMode: .selectOne, target: nil,
    action: nil)

  override func loadView() {
    super.loadView()
    add(heading("Appearance", "The window follows these choices immediately."))

    let stored = SettingsFile.string("appearance") ?? "system"
    theme.selectedSegment = ["system": 0, "light": 1, "dark": 2][stored] ?? 0
    theme.target = self
    theme.action = #selector(themeChanged)

    add(ShellStyle.card([
      ShellStyle.row("Theme", hint: "System follows macOS.", control: theme),
      ShellStyle.row(
        "Increase contrast", hint: "Uses the accessibility palette.",
        control: toggle("highContrast", false)),
    ]))

    add(
      note(
        "The content screens follow the same appearance, including the system accent color."
      ))
  }

  @objc private func themeChanged() {
    let value = ["system", "light", "dark"][theme.selectedSegment]
    SettingsFile.set("appearance", value)
    applyAppearance()
  }

  override func toggleChanged(_ sender: NSSwitch) {
    super.toggleChanged(sender)
    applyAppearance()
  }

  private func applyAppearance() {
    let theme = SettingsFile.string("appearance") ?? "system"
    let contrast = SettingsFile.bool("highContrast")
    if !contrast {
      NSApp.appearance =
        theme == "light" ? NSAppearance(named: .aqua)
        : theme == "dark" ? NSAppearance(named: .darkAqua) : nil
      return
    }
    let dark =
      theme == "dark"
      || (theme == "system"
        && NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua])
          == .darkAqua)
    NSApp.appearance = NSAppearance(
      named: dark
        ? .accessibilityHighContrastDarkAqua : .accessibilityHighContrastAqua)
  }
}

// MARK: - Models

final class ShellModelsPane: ShellPane {
  private var controls:
    [SpeechFamily: (button: NSButton, bar: NSProgressIndicator, status: NSTextField)] =
      [:]

  override func loadView() {
    super.loadView()
    add(
      heading(
        "Speech models",
        "One model per language family. Install the one your meeting language needs."
      ))

    for family in SpeechFamily.allCases {
      add(modelCard(family))
    }

    let speakers = NSButton(
      title: MuesliModels.diarizationReady() ? "Installed" : "Install",
      target: self, action: #selector(installSpeakers))
    speakers.bezelStyle = .rounded
    speakers.isEnabled = !MuesliModels.diarizationReady()
    speakersButton = speakers

    add(ShellStyle.card([
      ShellStyle.label("Speaker labels", weight: .medium),
      note("Separates the voices in the microphone and in the call."),
      ShellStyle.stack([speakers], .horizontal),
    ]))
    add(
      note(
        "Models come from the official sherpa-onnx releases. Removing one frees its disk space and keeps your meetings."
      ))
  }

  private var speakersButton: NSButton?

  private func modelCard(_ family: SpeechFamily) -> NSView {
    let status = ShellStyle.label("", size: 11, color: .secondaryLabelColor)
    let bar = ShellStyle.progress()
    let button = NSButton(
      title: "", target: self, action: #selector(modelButton(_:)))
    button.bezelStyle = .rounded
    button.identifier = NSUserInterfaceItemIdentifier(family.rawValue)

    controls[family] = (button, bar, status)
    let box = ShellStyle.card([
      ShellStyle.label(family.label, weight: .medium),
      note("\(family.note) About \(formatBytes(family.bytes))."),
      ShellStyle.stack([button, bar, status], .horizontal, spacing: 10),
    ])
    refresh(family)
    return box
  }

  private func refresh(_ family: SpeechFamily) {
    guard let entry = controls[family] else { return }
    entry.bar.isHidden = true
    entry.button.isEnabled = true
    if ModelCatalog.installed(family) {
      entry.button.title = "Remove"
      entry.status.stringValue =
        "Installed · \(formatBytes(ModelCatalog.diskBytes(family))) on disk"
    } else {
      entry.button.title = "Install"
      entry.status.stringValue = "Not installed"
    }
  }

  @objc private func modelButton(_ sender: NSButton) {
    guard
      let raw = sender.identifier?.rawValue,
      let family = SpeechFamily(rawValue: raw),
      let entry = controls[family]
    else { return }

    if ModelCatalog.installed(family) {
      let alert = NSAlert()
      alert.messageText = "Remove \(family.label)?"
      alert.informativeText =
        "The model is downloaded again when you install it. Your meetings stay."
      alert.addButton(withTitle: "Remove")
      alert.addButton(withTitle: "Cancel")
      guard alert.runModal() == .alertFirstButtonReturn else { return }
      MuesliModels.uninstall(family)
      refresh(family)
      return
    }

    entry.button.isEnabled = false
    entry.button.title = "Installing…"
    entry.bar.isHidden = false
    entry.bar.doubleValue = 0
    entry.status.stringValue = "Starting…"
    MuesliModels.installArchive(
      archiveUrl: family.archiveURL,
      id: family.id,
      progress: { written, total in
        guard total > 0 else { return }
        entry.bar.doubleValue = Double(written) / Double(total)
        entry.status.stringValue = "\(formatBytes(written)) of \(formatBytes(total))"
      },
      done: { [weak self] result in
        if case .failure(let error) = result {
          entry.status.stringValue = error.localizedDescription
          entry.button.title = "Install"
          entry.button.isEnabled = true
          entry.bar.isHidden = true
          return
        }
        self?.refresh(family)
      })
  }

  @objc private func installSpeakers() {
    speakersButton?.isEnabled = false
    speakersButton?.title = "Installing…"
    MuesliModels().installDiarizationModels(
      { _ in
        DispatchQueue.main.async {
          self.speakersButton?.title = "Installed"
        }
      },
      reject: { _, message, _ in
        DispatchQueue.main.async {
          self.speakersButton?.title = "Install"
          self.speakersButton?.isEnabled = true
          self.speakersButton?.toolTip = message
        }
      })
  }
}

// MARK: - AI

final class ShellAIPane: ShellPane {
  private lazy var provider = NSPopUpButton(frame: .zero, pullsDown: false)
  private lazy var url = ShellStyle.textField("")
  private lazy var model = ShellStyle.textField("")
  private lazy var key = ShellStyle.secureField("")
  private lazy var status = ShellStyle.label("", size: 11, color: .secondaryLabelColor)

  override func loadView() {
    super.loadView()
    add(heading("AI notes", "Summaries and chat use this model."))

    for option in [
      ("Local (Ollama)", "ollama"), ("LM Studio", "lmstudio"),
      ("Custom provider", "openai"),
    ] {
      provider.addItem(withTitle: option.0)
      provider.lastItem?.representedObject = option.1
    }
    let stored = SettingsFile.string("aiProvider") ?? "ollama"
    if let index = provider.itemArray.firstIndex(where: {
      ($0.representedObject as? String) == stored
    }) {
      provider.selectItem(at: index)
    }
    provider.target = self
    provider.action = #selector(providerChanged(_:))
    provider.widthAnchor.constraint(equalToConstant: 200).isActive = true

    url.stringValue =
      SettingsFile.string("aiBaseUrl") ?? "http://127.0.0.1:11434"
    url.placeholderString = "http://127.0.0.1:11434"
    url.delegate = self
    model.stringValue = SettingsFile.string("aiModel") ?? ""
    model.placeholderString = "llama3.2"
    model.delegate = self
    key.stringValue = SettingsFile.string("aiApiKey") ?? ""
    key.delegate = self
    status.preferredMaxLayoutWidth = 300

    let test = NSButton(title: "Test", target: self, action: #selector(testTapped))
    test.bezelStyle = .rounded

    add(ShellStyle.card([
      ShellStyle.row("Provider", control: provider),
      ShellStyle.row("Base URL", control: url),
      ShellStyle.row("Model", control: model),
      ShellStyle.row("API key", hint: "Custom providers only.", control: key),
      ShellStyle.stack([test, status], .horizontal, spacing: 10),
    ]))

    add(
      note(
        "Notes are written by this model. Nothing leaves this Mac unless you point it at a host."
      ))
  }

  @objc private func providerChanged(_ sender: NSPopUpButton) {
    let value = sender.selectedItem?.representedObject as? String ?? "ollama"
    SettingsFile.set("aiProvider", value)
    let defaults = [
      "ollama": "http://127.0.0.1:11434",
      "lmstudio": "http://127.0.0.1:1234/v1",
      "openai": "https://api.openai.com/v1",
    ]
    if let value = defaults[value] {
      url.stringValue = value
      SettingsFile.set("aiBaseUrl", value)
    }
  }

  @objc private func testTapped() {
    status.textColor = .secondaryLabelColor
    status.stringValue = "Testing…"
    AICheck.test(
      AICheck.Config(
        provider: SettingsFile.string("aiProvider") ?? "ollama",
        baseUrl: url.stringValue,
        model: model.stringValue,
        apiKey: key.stringValue)
    ) { [weak self] result in
      switch result {
      case .success(let text):
        self?.status.stringValue = "Answered: \(text)"
        self?.status.textColor = .systemGreen
      case .failure(let error):
        self?.status.stringValue = error.localizedDescription
        self?.status.textColor = .systemRed
      }
    }
  }
}

extension ShellAIPane: NSTextFieldDelegate {
  func controlTextDidEndEditing(_ notification: Notification) {
    guard let field = notification.object as? NSTextField else { return }
    if field === url {
      SettingsFile.set("aiBaseUrl", field.stringValue)
    } else if field === model {
      SettingsFile.set("aiModel", field.stringValue)
    } else if field === key {
      SettingsFile.set("aiApiKey", field.stringValue)
    }
  }
}

// MARK: - Calendar

final class ShellCalendarPane: ShellPane {
  private let status = ShellStyle.label("", size: 12, color: .secondaryLabelColor)

  override func loadView() {
    super.loadView()
    add(heading("Calendar", "The next events show up on Home."))

    status.stringValue = statusText()
    let connect = NSButton(
      title: MuesliCalendar.state() == "granted" ? "Open System Settings" : "Connect calendar",
      target: self, action: #selector(connectTapped))
    connect.bezelStyle = .rounded
    connectButton = connect

    add(ShellStyle.card([
      status,
      ShellStyle.stack([connect], .horizontal),
      ShellStyle.row(
        "Show upcoming meetings", hint: "Adds the next events to Home.",
        control: toggle("calendarEnabled", true)),
    ]))

    add(
      note(
        "The app reads the next events and can create one. It never invites people for you."
      ))
  }

  private var connectButton: NSButton?

  private func statusText() -> String {
    switch MuesliCalendar.state() {
    case "granted": return "Calendar connected."
    case "denied": return "Calendar access is denied in System Settings."
    case "restricted": return "Calendar access is restricted on this Mac."
    default: return "Calendar is not connected yet."
    }
  }

  @objc private func connectTapped() {
    if MuesliCalendar.state() == "granted" {
      NSWorkspace.shared.open(
        URL(
          string:
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars")!)
      return
    }
    MuesliCalendar.requestAccess { [weak self] _ in
      self?.status.stringValue = self?.statusText() ?? ""
      self?.connectButton?.title = MuesliCalendar.state() == "granted"
        ? "Open System Settings" : "Connect calendar"
    }
  }
}

// MARK: - Backup

final class ShellBackupPane: ShellPane {
  private let destination = NSPopUpButton(frame: .zero, pullsDown: false)
  private let fields = NSStackView()
  private let status = ShellStyle.label("", size: 11, color: .secondaryLabelColor)
  private var inputFields: [String: NSTextField] = [:]
  private let includeAudio = NSSwitch()

  override func loadView() {
    super.loadView()
    add(heading("Backup", "You decide when a copy leaves this Mac."))

    for option in [
      ("Synced folder", "folder"), ("WebDAV", "webdav"), ("S3", "s3"),
      ("GitHub", "github"),
    ] {
      destination.addItem(withTitle: option.0)
      destination.lastItem?.representedObject = option.1
    }
    var backup = SettingsFile.dictionary("backup")
    let stored = backup["destination"] as? String ?? "folder"
    if let index = destination.itemArray.firstIndex(where: {
      ($0.representedObject as? String) == stored
    }) {
      destination.selectItem(at: index)
    }
    destination.target = self
    destination.action = #selector(destinationChanged(_:))
    destination.widthAnchor.constraint(equalToConstant: 200).isActive = true

    includeAudio.state = (backup["includeAudio"] as? Bool ?? false) ? .on : .off
    includeAudio.target = self
    includeAudio.action = #selector(includeAudioChanged(_:))

    fields.orientation = .vertical
    fields.alignment = .leading
    fields.spacing = 10
    fields.translatesAutoresizingMaskIntoConstraints = false

    let now = NSButton(
      title: "Back up now", target: self, action: #selector(backupNow))
    now.bezelStyle = .rounded
    status.preferredMaxLayoutWidth = 520

    add(ShellStyle.card([
      ShellStyle.row("Destination", control: destination),
      fields,
      ShellStyle.row(
        "Include the audio", hint: "The archive holds the database and the notes.",
        control: includeAudio),
      ShellStyle.stack([now, status], .horizontal, spacing: 10),
    ]))

    add(
      note(
        "The archive is written to Application Support first, then copied to the destination."
      ))
    rebuildFields()
  }

  private func rebuildFields() {
    fields.arrangedSubviews.forEach { $0.removeFromSuperview() }
    inputFields = [:]
    let choice = destination.selectedItem?.representedObject as? String ?? "folder"
    let backup = SettingsFile.dictionary("backup")

    let keys: [(String, String, Bool)]
    switch choice {
    case "webdav":
      keys = [
        ("webdavUrl", "Server URL", false),
        ("webdavUsername", "Username", false),
        ("webdavPassword", "Password", true),
        ("webdavPath", "Folder", false),
      ]
    case "s3":
      keys = [
        ("s3Endpoint", "Endpoint", false),
        ("s3Bucket", "Bucket", false),
        ("s3AccessKey", "Access key", false),
        ("s3Secret", "Secret", true),
        ("s3Prefix", "Prefix", false),
      ]
    case "github":
      keys = [
        ("githubOwner", "Owner", false),
        ("githubRepo", "Repository", false),
        ("githubBranch", "Branch", false),
        ("githubToken", "Token", true),
      ]
    default:
      keys = [("folder", "Folder", false)]
    }

    for (key, title, secure) in keys {
      let field = secure
        ? ShellStyle.secureField(backup[key] as? String ?? "")
        : ShellStyle.textField(backup[key] as? String ?? "")
      field.placeholderString = title
      field.delegate = self
      field.identifier = NSUserInterfaceItemIdentifier(key)
      inputFields[key] = field
      let control: NSView = choice == "folder" && key == "folder"
        ? folderRow(field) : field
      fields.addArrangedSubview(ShellStyle.row(title, control: control))
    }
  }

  private func folderRow(_ field: NSTextField) -> NSView {
    let choose = NSButton(
      title: "Choose…", target: self, action: #selector(chooseFolder))
    choose.bezelStyle = .rounded
    return ShellStyle.stack([field, choose], .horizontal, spacing: 8)
  }

  @objc private func destinationChanged(_ sender: NSPopUpButton) {
    var backup = SettingsFile.dictionary("backup")
    backup["destination"] = sender.selectedItem?.representedObject as? String
      ?? "folder"
    SettingsFile.set("backup", backup)
    rebuildFields()
  }

  @objc private func includeAudioChanged(_ sender: NSSwitch) {
    var backup = SettingsFile.dictionary("backup")
    backup["includeAudio"] = sender.state == .on
    SettingsFile.set("backup", backup)
  }

  @objc private func chooseFolder() {
    let panel = NSOpenPanel()
    panel.canChooseDirectories = true
    panel.canChooseFiles = false
    panel.allowsMultipleSelection = false
    panel.prompt = "Use Folder"
    guard panel.runModal() == .OK, let url = panel.url else { return }
    inputFields["folder"]?.stringValue = url.path
    var backup = SettingsFile.dictionary("backup")
    backup["folder"] = url.path
    SettingsFile.set("backup", backup)
  }

  @objc private func backupNow() {
    status.textColor = .secondaryLabelColor
    status.stringValue = "Writing the archive…"
    let audio = includeAudio.state == .on
    MuesliBackup.makeArchive(includeAudio: audio) { [weak self] result in
      switch result {
      case .failure(let error):
        self?.status.stringValue = error.localizedDescription
        self?.status.textColor = .systemRed
      case .success(let archive):
        guard let path = archive["path"] as? String else {
          self?.status.stringValue = "The archive has no path."
          return
        }
        let choice = self?.destination.selectedItem?.representedObject as? String
          ?? "folder"
        var options = SettingsFile.dictionary("backup")
        for (key, field) in self?.inputFields ?? [:] {
          options[key] = field.stringValue
        }
        self?.status.stringValue = "Copying to \(choice)…"
        MuesliBackup.sendArchive(
          path: path, destination: choice, options: options
        ) { result in
          switch result {
          case .success(let sent):
            self?.status.stringValue =
              "Saved \(archive["name"] as? String ?? "the archive") to \(sent["location"] as? String ?? choice)."
            self?.status.textColor = .systemGreen
            var backup = SettingsFile.dictionary("backup")
            backup["lastBackupAt"] = sent["createdAt"] as? String
            SettingsFile.set("backup", backup)
          case .failure(let error):
            self?.status.stringValue = error.localizedDescription
            self?.status.textColor = .systemRed
          }
        }
      }
    }
  }
}

extension ShellBackupPane: NSTextFieldDelegate {
  func controlTextDidEndEditing(_ notification: Notification) {
    guard
      let field = notification.object as? NSTextField,
      let key = field.identifier?.rawValue
    else { return }
    var backup = SettingsFile.dictionary("backup")
    backup[key] = field.stringValue
    SettingsFile.set("backup", backup)
  }
}

// MARK: - About

final class ShellAboutPane: ShellPane {
  override func loadView() {
    super.loadView()
    add(heading("About Muesli"))

    let icon = NSImageView()
    icon.image = NSApp.applicationIconImage
    icon.imageScaling = .scaleProportionallyUpOrDown
    icon.translatesAutoresizingMaskIntoConstraints = false
    icon.widthAnchor.constraint(equalToConstant: 64).isActive = true
    icon.heightAnchor.constraint(equalToConstant: 64).isActive = true

    let name = ShellStyle.label("Muesli", size: 22, weight: .semibold)
    let version = ShellStyle.label(
      "Version \(ShellHost.version)", size: 11, color: .secondaryLabelColor)
    let tagline = ShellStyle.label(
      "Local meeting notes. Your audio stays on this Mac.",
      size: 12, color: .secondaryLabelColor)

    let links = ShellStyle.stack(
      [
        link("GitHub", "https://github.com/KurutoDenzeru"),
        link("LinkedIn", "https://www.linkedin.com/in/kurtcalacday"),
        link("Instagram", "https://www.instagram.com/kuruto.denzeru"),
      ], .horizontal, spacing: 8)

    add(ShellStyle.card([icon, name, version, tagline, links]))

    let setup = NSButton(
      title: "Run setup again", target: self, action: #selector(runSetup))
    setup.bezelStyle = .rounded
    add(ShellStyle.card([
      ShellStyle.label("Setup", weight: .medium),
      note("Shows the first-run steps again: permissions, model, and AI."),
      ShellStyle.stack([setup], .horizontal),
    ]))

    add(
      note(
        "This project is released under the MIT License. For the full legal text, see the LICENSE file in the repository."
      ))
  }

  private func link(_ title: String, _ address: String) -> NSButton {
    let button = NSButton(title: title, target: self, action: #selector(openLink(_:)))
    button.bezelStyle = .rounded
    button.identifier = NSUserInterfaceItemIdentifier(address)
    return button
  }

  @objc private func openLink(_ sender: NSButton) {
    guard
      let raw = sender.identifier?.rawValue,
      let url = URL(string: raw)
    else { return }
    NSWorkspace.shared.open(url)
  }

  @objc private func runSetup() {
    SettingsFile.set("onboarded", false)
    ShellHost.presentOnboarding()
  }
}

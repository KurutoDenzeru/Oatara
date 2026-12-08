import AppKit

/// The first-run sheet. Six native steps: welcome, audio access, speech model,
/// AI notes, calendar, and the summary.
///
/// It runs in the app window as a sheet, so it is the only thing the user sees
/// on first launch, and it asks the system for the permissions itself.
final class ShellOnboardingController: NSViewController {
  var onFinish: (() -> Void)?

  private var step = 0
  private let titles = [
    "Welcome", "Audio access", "Speech model", "AI notes", "Calendar", "Ready",
  ]
  private let holder = NSView()
  private let dots = NSStackView()
  private let back = NSButton()
  private let next = NSButton()
  private let skip = NSButton()

  private var languageCode = SettingsFile.string("meetingLanguage") ?? ModelCatalog.auto
  private var provider = SettingsFile.string("aiProvider") ?? "ollama"
  private var baseUrl = SettingsFile.string("aiBaseUrl") ?? "http://127.0.0.1:11434"
  private var model = SettingsFile.string("aiModel") ?? ""
  private var apiKey = SettingsFile.string("aiApiKey") ?? ""
  private var calendarOn = SettingsFile.bool("calendarEnabled", fallback: true)
  private var consent = SettingsFile.bool("consentSeen")
  private var requestedScreen = false

  private var installBar: NSProgressIndicator?
  private var installLabel: NSTextField?
  private var installButton: NSButton?
  private var modelSummary: NSTextField?

  private var baseField: NSTextField?
  private var modelField: NSTextField?
  private var keyField: NSTextField?
  private let stepLabel = NSTextField(labelWithString: "")

  override func loadView() {
    let root = NSView()
    root.frame = NSRect(x: 0, y: 0, width: 620, height: 500)
    view = root

    let header = NSStackView()
    header.orientation = .horizontal
    header.alignment = .centerY
    header.spacing = 10
    header.translatesAutoresizingMaskIntoConstraints = false

    let mark = NSImageView()
    mark.image = NSApp.applicationIconImage
    mark.imageScaling = .scaleProportionallyUpOrDown
    mark.translatesAutoresizingMaskIntoConstraints = false
    mark.widthAnchor.constraint(equalToConstant: 26).isActive = true
    mark.heightAnchor.constraint(equalToConstant: 26).isActive = true

    let name = NSTextField(labelWithString: "Muesli")
    name.font = NSFont(name: "New York", size: 17) ?? .systemFont(ofSize: 17, weight: .semibold)

    stepLabel.font = .systemFont(ofSize: 13)
    stepLabel.textColor = .secondaryLabelColor
    stepLabel.stringValue = titles[step]

    dots.orientation = .horizontal
    dots.spacing = 5
    dots.translatesAutoresizingMaskIntoConstraints = false

    let spacer = NSView()
    spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
    header.addArrangedSubview(mark)
    header.addArrangedSubview(name)
    header.addArrangedSubview(stepLabel)
    header.addArrangedSubview(spacer)
    header.addArrangedSubview(dots)

    holder.translatesAutoresizingMaskIntoConstraints = false

    skip.title = "Skip"
    skip.bezelStyle = .inline
    skip.isBordered = false
    skip.target = self
    skip.action = #selector(skipTapped)

    back.title = "Back"
    back.bezelStyle = .rounded
    back.target = self
    back.action = #selector(backTapped)

    next.title = "Continue"
    next.bezelStyle = .rounded
    next.keyEquivalent = "\r"
    next.target = self
    next.action = #selector(nextTapped)

    let buttons = ShellStyle.stack([skip, NSView(), back, next], .horizontal, spacing: 8)
    let leftSpacer = buttons.arrangedSubviews[1]
    leftSpacer.setContentHuggingPriority(.defaultLow, for: .horizontal)

    let divider = ShellStyle.separator()

    for part in [header, holder, divider, buttons] {
      view.addSubview(part)
    }

    NSLayoutConstraint.activate([
      header.topAnchor.constraint(equalTo: view.topAnchor, constant: 16),
      header.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
      header.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),

      holder.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 14),
      holder.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      holder.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      holder.bottomAnchor.constraint(equalTo: divider.topAnchor, constant: -12),

      divider.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      divider.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      divider.heightAnchor.constraint(equalToConstant: 1),
      divider.bottomAnchor.constraint(equalTo: buttons.topAnchor, constant: -12),

      buttons.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
      buttons.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
      buttons.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -16),
    ])

    render()
  }

  private func render() {
    for view in dots.arrangedSubviews {
      dots.removeArrangedSubview(view)
      view.removeFromSuperview()
    }
    for index in 0..<titles.count {
      let dot = NSBox()
      dot.boxType = .custom
      dot.cornerRadius = 2
      dot.borderWidth = 0
      dot.fillColor = index == step ? .labelColor : .quaternaryLabelColor
      dot.translatesAutoresizingMaskIntoConstraints = false
      dot.widthAnchor.constraint(equalToConstant: index == step ? 14 : 5).isActive = true
      dot.heightAnchor.constraint(equalToConstant: 4).isActive = true
      dots.addArrangedSubview(dot)
    }

    holder.subviews.forEach { $0.removeFromSuperview() }
    installBar = nil
    installLabel = nil
    installButton = nil
    modelSummary = nil

    let body: NSView
    switch step {
    case 0: body = welcomeStep()
    case 1: body = audioStep()
    case 2: body = modelStep()
    case 3: body = aiStep()
    case 4: body = calendarStep()
    default: body = readyStep()
    }
    holder.addSubview(body)
    NSLayoutConstraint.activate([
      body.topAnchor.constraint(equalTo: holder.topAnchor),
      body.leadingAnchor.constraint(equalTo: holder.leadingAnchor, constant: 24),
      body.trailingAnchor.constraint(equalTo: holder.trailingAnchor, constant: -24),
      body.bottomAnchor.constraint(lessThanOrEqualTo: holder.bottomAnchor),
    ])

    back.isEnabled = step > 0
    stepLabel.stringValue = titles[step]
    next.title = step == titles.count - 1 ? "Start using Muesli" : "Continue"
    skip.isHidden = step == titles.count - 1
    if step == 1, !requestedScreen, !ShellPermissions.screen() {
      requestedScreen = true
      _ = ShellPermissions.requestScreen()
    }
    next.isEnabled = step != 0 || consent
  }

  // MARK: Steps

  private func welcomeStep() -> NSView {
    let icon = NSImageView()
    icon.image = NSApp.applicationIconImage
    icon.imageScaling = .scaleProportionallyUpOrDown
    icon.translatesAutoresizingMaskIntoConstraints = false
    icon.widthAnchor.constraint(equalToConstant: 72).isActive = true
    icon.heightAnchor.constraint(equalToConstant: 72).isActive = true

    let title = ShellStyle.label(
      "Meeting notes that stay on this Mac", size: 22, weight: .semibold)

    let body = ShellStyle.label(
      "Muesli records the microphone and the call, transcribes them with a local model, and writes the notes with the AI you already use. No bot joins the meeting.",
      size: 13, color: .secondaryLabelColor)
    body.preferredMaxLayoutWidth = 480

    let bullets = ShellStyle.stack(
      [
        bullet("lock.shield", "Audio stays on this Mac."),
        bullet("waveform", "20 languages, one model per language."),
        bullet("sparkles", "Notes through Ollama or a provider you choose."),
      ], .vertical, spacing: 8)

    let check = NSButton(
      checkboxWithTitle: "I will tell the people in the meeting that it is recorded.",
      target: self, action: #selector(consentToggled(_:)))
    check.state = consent ? .on : .off

    let grid = NSStackView(views: [icon, title, body, bullets, check])
    grid.orientation = .vertical
    grid.alignment = .leading
    grid.spacing = 14
    grid.translatesAutoresizingMaskIntoConstraints = false
    return grid
  }

  private func bullet(_ symbol: String, _ text: String) -> NSView {
    let row = ShellStyle.stack(
      [ShellStyle.symbol(symbol, size: 12, color: .controlAccentColor),
       ShellStyle.label(text, size: 12, color: .secondaryLabelColor)],
      .horizontal, spacing: 8)
    return row
  }

  private func audioStep() -> NSView {
    let mic = permissionRow(
      "Microphone", detail: "Your voice in the room.",
      granted: ShellPermissions.microphone() == "granted",
      action: #selector(grantMicrophone))

    let screen = permissionRow(
      "Screen Recording", detail: "The other side of the call.",
      granted: ShellPermissions.screen(), action: #selector(grantScreen))

    let note = ShellStyle.label(
      "Without Screen Recording Muesli records the microphone alone. You can grant it later in System Settings.",
      size: 11, color: .secondaryLabelColor)
    note.preferredMaxLayoutWidth = 470

    let stack = NSStackView(views: [mic, screen, note])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 14
    stack.translatesAutoresizingMaskIntoConstraints = false
    return stack
  }

  private func permissionRow(
    _ title: String, detail: String, granted: Bool, action: Selector
  ) -> NSView {
    let icon = ShellStyle.symbol(
      granted ? "checkmark.circle.fill" : "circle.dotted",
      size: 16, color: granted ? .systemGreen : .secondaryLabelColor)
    let text = ShellStyle.stack(
      [ShellStyle.label(title, weight: .medium),
       ShellStyle.label(detail, size: 11, color: .secondaryLabelColor)],
      .vertical, spacing: 1)
    let button = NSButton(
      title: granted ? "Granted" : "Grant", target: self, action: action)
    button.bezelStyle = .rounded
    button.isEnabled = !granted
    let spacer = NSView()
    spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
    return ShellStyle.stack([icon, text, spacer, button], .horizontal, spacing: 10)
  }

  private func modelStep() -> NSView {
    var items: [(String, Any?)] = [("Automatic (detect)", ModelCatalog.auto)]
    for language in ModelCatalog.languages {
      items.append(("\(language.label) · \(language.native)", language.code))
    }
    let picker = ShellStyle.popup(
      items, selected: languageCode, target: self, action: #selector(languageChanged(_:)))
    picker.widthAnchor.constraint(equalToConstant: 250).isActive = true

    let summary = ShellStyle.label("", size: 11, color: .secondaryLabelColor)
    summary.preferredMaxLayoutWidth = 470
    modelSummary = summary

    let bar = ShellStyle.progress()
    bar.isHidden = true
    installBar = bar

    let progressLabel = ShellStyle.label("", size: 11, color: .secondaryLabelColor)
    installLabel = progressLabel

    let button = NSButton(
      title: "Install", target: self, action: #selector(installTapped))
    button.bezelStyle = .rounded
    installButton = button

    let stack = NSStackView(views: [
      ShellStyle.row(
        "Meeting language", hint: "Automatic lets Whisper detect it.", control: picker),
      summary,
      ShellStyle.stack([button, bar, progressLabel], .horizontal, spacing: 10),
    ])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 14
    stack.translatesAutoresizingMaskIntoConstraints = false
    refreshModel()
    return stack
  }

  private func aiStep() -> NSView {
    let picker = ShellStyle.popup(
      [
        ("Local (Ollama)", "ollama"),
        ("LM Studio", "lmstudio"),
        ("Custom provider", "openai"),
      ], selected: provider, target: self, action: #selector(providerChanged(_:)))
    picker.widthAnchor.constraint(equalToConstant: 200).isActive = true

    let url = ShellStyle.textField(baseUrl, placeholder: "http://127.0.0.1:11434")
    url.target = self
    url.action = #selector(baseUrlChanged(_:))
    url.delegate = self
    baseField = url

    let modelField = ShellStyle.textField(model, placeholder: "llama3.2")
    modelField.target = self
    modelField.action = #selector(modelChanged(_:))
    modelField.delegate = self
    self.modelField = modelField

    let key = ShellStyle.secureField(apiKey)
    key.target = self
    key.action = #selector(apiKeyChanged(_:))
    key.delegate = self
    keyField = key

    let test = NSButton(
      title: "Test", target: self, action: #selector(testAITapped))
    test.bezelStyle = .rounded
    let result = ShellStyle.label("", size: 11, color: .secondaryLabelColor)
    result.preferredMaxLayoutWidth = 300
    aiResult = result

    let note = ShellStyle.label(
      "Notes are written by this model. Nothing leaves this Mac unless you point it at a host.",
      size: 11, color: .secondaryLabelColor)
    note.preferredMaxLayoutWidth = 470

    let stack = NSStackView(views: [
      ShellStyle.row("Provider", control: picker),
      ShellStyle.row("Base URL", control: url),
      ShellStyle.row("Model", control: modelField),
      ShellStyle.row("API key", hint: "Custom providers only.", control: key),
      ShellStyle.stack([test, result], .horizontal, spacing: 10),
      note,
    ])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 12
    stack.translatesAutoresizingMaskIntoConstraints = false
    return stack
  }

  private var aiResult: NSTextField?

  private func calendarStep() -> NSView {
    let granted = MuesliCalendar.state() == "granted"
    let status = ShellStyle.label(
      granted ? "Calendar connected." : "Calendar is not connected yet.",
      size: 12, color: .secondaryLabelColor)
    calendarStatus = status

    let connect = NSButton(
      title: granted ? "Open System Settings" : "Connect calendar",
      target: self, action: #selector(calendarTapped))
    connect.bezelStyle = .rounded

    let toggle = ShellStyle.switchControl(
      calendarOn, target: self, action: #selector(calendarToggled(_:)))
    let row = ShellStyle.row(
      "Show upcoming meetings", hint: "Adds the next events to Home.", control: toggle)

    let note = ShellStyle.label(
      "The app reads the next events and can create one. It never invites people for you.",
      size: 11, color: .secondaryLabelColor)
    note.preferredMaxLayoutWidth = 470

    let stack = NSStackView(views: [status, connect, row, note])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 14
    stack.translatesAutoresizingMaskIntoConstraints = false
    return stack
  }

  private var calendarStatus: NSTextField?

  private func readyStep() -> NSView {
    let family = ModelCatalog.family(for: languageCode)
    let language = ModelCatalog.language(languageCode)?.label ?? "Automatic"
    let modelLine = ModelCatalog.installed(family)
      ? "\(family.label) is installed."
      : "\(family.label) is not installed yet. Install it from Settings."

    let lines = [
      "Meeting language: \(language)",
      "Speech model: \(modelLine)",
      "AI notes: \(provider == "ollama" ? "Ollama" : provider == "lmstudio" ? "LM Studio" : "Custom provider")",
      "Recording: \(ShellPermissions.microphone() == "granted" ? "microphone ready" : "microphone not granted") · \(ShellPermissions.screen() ? "system audio ready" : "system audio off")",
    ]

    let title = ShellStyle.label("You are ready.", size: 22, weight: .semibold)
    let body = ShellStyle.label(
      "Press Record to start a meeting. Muesli saves the audio, transcribes it when you stop, and writes the notes.",
      size: 12, color: .secondaryLabelColor)
    body.preferredMaxLayoutWidth = 470

    let list = ShellStyle.stack(
      lines.map { ShellStyle.label("• \($0)", size: 12, color: .secondaryLabelColor) },
      .vertical, spacing: 6)

    let stack = NSStackView(views: [title, body, list])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 14
    stack.translatesAutoresizingMaskIntoConstraints = false
    return stack
  }

  // MARK: Actions

  @objc private func consentToggled(_ sender: NSButton) {
    consent = sender.state == .on
    next.isEnabled = step != 0 || consent
  }

  @objc private func backTapped() {
    guard step > 0 else { return }
    step -= 1
    render()
  }

  @objc private func nextTapped() {
    if step == titles.count - 1 {
      finish()
      return
    }
    step += 1
    render()
  }

  @objc private func skipTapped() {
    finish()
  }

  @objc private func grantMicrophone() {
    ShellPermissions.requestMicrophone { [weak self] _ in
      self?.render()
    }
  }

  @objc private func grantScreen() {
    if !ShellPermissions.requestScreen() {
      ShellPermissions.openScreenSettings()
    }
    render()
  }

  @objc private func languageChanged(_ sender: NSPopUpButton) {
    languageCode = sender.selectedItem?.representedObject as? String
      ?? ModelCatalog.auto
    refreshModel()
  }

  private func refreshModel() {
    let family = ModelCatalog.family(for: languageCode)
    guard let summary = modelSummary else { return }
    let installed = ModelCatalog.installed(family)
    if installed {
      summary.stringValue =
        "\(family.label) · installed · \(formatBytes(ModelCatalog.diskBytes(family))) on disk"
      installButton?.isHidden = true
      installBar?.isHidden = true
      installLabel?.stringValue = ""
    } else {
      summary.stringValue = "\(family.label) · \(family.note) · about \(formatBytes(family.bytes))"
      installButton?.isHidden = false
      installBar?.isHidden = true
    }
  }

  @objc private func installTapped() {
    let family = ModelCatalog.family(for: languageCode)
    installButton?.isEnabled = false
    installButton?.title = "Installing…"
    installBar?.isHidden = false
    installBar?.doubleValue = 0
    installLabel?.stringValue = "Starting…"
    MuesliModels.installArchive(
      archiveUrl: family.archiveURL,
      id: family.id,
      progress: { [weak self] written, total in
        guard total > 0 else { return }
        self?.installBar?.doubleValue = Double(written) / Double(total)
        self?.installLabel?.stringValue =
          "\(formatBytes(written)) of \(formatBytes(total))"
      },
      done: { [weak self] result in
        self?.installButton?.isEnabled = true
        self?.installButton?.title = "Install"
        switch result {
        case .success:
          self?.installLabel?.stringValue = ""
          self?.refreshModel()
        case .failure(let error):
          self?.installBar?.isHidden = true
          self?.installLabel?.stringValue = error.localizedDescription
        }
      })
  }

  @objc private func providerChanged(_ sender: NSPopUpButton) {
    provider = sender.selectedItem?.representedObject as? String ?? "ollama"
    let defaults = [
      "ollama": "http://127.0.0.1:11434",
      "lmstudio": "http://127.0.0.1:1234/v1",
      "openai": "https://api.openai.com/v1",
    ]
    if let value = defaults[provider], !baseUrl.hasPrefix(value) {
      baseUrl = value
    }
    if provider == "ollama" { model = model.isEmpty ? "llama3.2" : model }
    render()
  }

  @objc private func baseUrlChanged(_ sender: NSTextField) {
    baseUrl = sender.stringValue
  }

  @objc private func modelChanged(_ sender: NSTextField) {
    model = sender.stringValue
  }

  @objc private func apiKeyChanged(_ sender: NSTextField) {
    apiKey = sender.stringValue
  }

  @objc private func testAITapped() {
    aiResult?.stringValue = "Testing…"
    AICheck.test(
      AICheck.Config(
        provider: provider, baseUrl: baseUrl, model: model, apiKey: apiKey)
    ) { [weak self] result in
      switch result {
      case .success(let text):
        self?.aiResult?.stringValue = "Answered: \(text)"
        self?.aiResult?.textColor = .systemGreen
      case .failure(let error):
        self?.aiResult?.stringValue = error.localizedDescription
        self?.aiResult?.textColor = .systemRed
      }
    }
  }

  @objc private func calendarTapped() {
    if MuesliCalendar.state() == "granted" {
      NSWorkspace.shared.open(
        URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars")!)
      return
    }
    MuesliCalendar.requestAccess { [weak self] _ in
      self?.render()
    }
  }

  @objc private func calendarToggled(_ sender: NSSwitch) {
    calendarOn = sender.state == .on
  }

  // MARK: Finish

  private func finish() {
    var patch: [String: Any] = [
      "onboarded": true,
      "consentSeen": true,
      "meetingLanguage": languageCode,
      "aiProvider": provider,
      "aiBaseUrl": baseUrl,
      "aiModel": model,
      "calendarEnabled": calendarOn,
    ]
    if !apiKey.isEmpty { patch["aiApiKey"] = apiKey }
    try? SettingsFile.merge(patch)
    onFinish?()
  }
}

extension ShellOnboardingController: NSTextFieldDelegate {
  func controlTextDidEndEditing(_ notification: Notification) {
    guard let field = notification.object as? NSTextField else { return }
    if field === keyField {
      apiKey = field.stringValue
    } else if field === baseField {
      baseUrl = field.stringValue
    } else if field === modelField {
      model = field.stringValue
    }
  }
}

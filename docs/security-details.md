# Security details

Detail behind [SECURITY.md](../SECURITY.md).

## What Oatara collects

Nothing. Oatara sends no analytics, crash reports, usage data, device
identifiers, or meeting content to the Oatara project. There is no account.

## What Oatara stores, and where

All app data stays on your computer. On macOS it lives in `~/Library/Application Support/com.oatara.app/`:

| Path             | Contents                                                                |
| ---------------- | ----------------------------------------------------------------------- |
| `oatara.db`      | Meetings, transcripts, notes, tags, chats, and chart data               |
| `settings.json`  | Preferences, including AI provider settings                             |
| `meetings/<id>/` | `mic.flac`, `system.flac`, and `mixed.flac` for each finished recording |
| `models/`        | Speech models you downloaded                                            |
| `backups/`       | Temporary archives made by the backup feature                           |

Secrets live in your OS keychain, not in `settings.json`. Settings store
placeholder markers only. Library data stays unencrypted at rest, so full-disk
encryption is the recommended boundary (FileVault on macOS, BitLocker on
Windows, LUKS on Linux), and you can remove keys you no longer use at any time.

## Network traffic

Oatara makes no outbound request on its own. Every request comes from an action
you take, and goes only to the destination you configure:

| Action                 | Destination                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| Install a speech model | `github.com` (k2-fsa/sherpa-onnx releases)                                                |
| Write notes or chat    | The provider base URL you set: a cloud API, or `localhost` for Ollama and LM Studio       |
| Use an ACP agent       | A local subprocess over stdio; the agent may contact its own service under its own policy |
| Back up                | The WebDAV, S3, or GitHub endpoint you configure                                          |
| Check for updates      | `api.github.com` (release metadata), only when you press the button                       |
| Open a link            | Your default browser                                                                      |

Calendar access reads the local macOS Calendar store through EventKit. Oatara
does not contact Google or Microsoft and stores no calendar credentials.

## Permissions

| Permission            | Used for                                                     | If denied                            |
| --------------------- | ------------------------------------------------------------ | ------------------------------------ |
| Microphone            | Recording and live input levels                              | System audio capture only            |
| Screen Recording      | System audio through ScreenCaptureKit, and meeting detection | Microphone capture only              |
| Calendar              | Read-only upcoming meetings                                  | Calendar context is hidden           |
| Accessibility (macOS) | Read participant names from the meeting app window           | Platform name suggestions stay empty |

Oatara has no camera, contacts, or location permission.

## Security design

- No inbound listeners and no remote web content in the webview.
- The webview loads only local app content. Native bridges expose fixed
  app commands only.
- Backup archives encrypt under your passphrase with a memory-hard KDF and
  an AEAD cipher when you set a passphrase.
- The app carries only the audio-input entitlement.
- Keys are never written to logs. Local crash reports stay on this device
  and never upload automatically.
- CI runs both test suites, and dependency updates arrive through Dependabot.

## Compliance

This section is not legal advice. You operate your own data.

### Recording consent

Recording laws vary. Some US states and some countries require every participant
to consent. You are responsible for obtaining consent. The app shows a one-time
reminder and cannot know who is on a call.

### GDPR and CCPA

The Oatara project receives no personal data, so it has nothing to disclose,
delete, or port. Your library stays on your computer, so you exercise those rights
directly: delete a meeting, delete the app data folder, or remove the app. When
you send data to a provider, backup host, or ACP agent, that party's terms and
privacy policy govern it.

### Regulated data

Oatara is not HIPAA, SOC 2, or ISO 27001 certified. It does not encrypt at rest
or sign audit logs. Do not record protected health information or other
regulated data without your own controls, including full-disk encryption,
endpoint management, and a compliant provider.

### Children

Oatara is not directed to children under 13.

### Export

Oatara includes standard TLS cryptography. You are responsible for compliance
with export and sanctions laws in your jurisdiction.

## Third-party components

The app bundles open-source code. Speech models are downloaded by you and keep
their own licenses. Model licenses are not reviewed or endorsed by this project;
check each model before use. Source license texts ship in the repository.

## Hardening

- Enable full-disk encryption and a screen lock.
- Prefer local providers when notes must not leave this computer.
- Use scoped, rotating API keys.
- Review backup destinations and what each archive contains.
- Keep your OS and Oatara current.

## Changes

This policy can change with the app. The repository history is the record.

# Security Policy

Muesli is a local-first desktop app. It has no account system, no telemetry, and
no server that receives your meetings. This policy covers the app, its Rust
core, and the MCP server it ships.

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |
| Older   | No        |

Development builds from `main` are supported for reports that also reproduce on
the latest release.

## Report a vulnerability

Use GitHub private vulnerability reporting:

<https://github.com/KurutoDenzeru/muesli/security/advisories/new>

That button appears only on public repositories. Muesli is private today, so if
the link returns 404, email **calacdaykurt@gmail.com** instead. Private
vulnerability reporting is enabled when the repository becomes public.

Do not open a public issue. Do not include meeting audio, transcripts, or API
keys in a report.

Include the version, the macOS version, reproduction steps, and the impact.

We aim to acknowledge within 72 hours, and to ship a fix or a mitigation plan
within 30 days for confirmed issues. We coordinate disclosure with you and
publish an advisory when a fix ships. Give us 90 days before public disclosure.

Out of scope: vulnerabilities in macOS, sherpa-onnx, Tauri, or a provider you
configure; issues that require an attacker who already controls your macOS user
account; and speech model accuracy.

## What Muesli collects

Nothing. Muesli sends no analytics, crash reports, usage data, device
identifiers, or meeting content to the Muesli project. There is no account.

## What Muesli stores, and where

All app data stays on your Mac in `~/Library/Application Support/com.muesli.app/`:

| Path             | Contents                                                    |
| ---------------- | ----------------------------------------------------------- |
| `muesli.db`      | Meetings, transcripts, notes, tags, chats, and chart data   |
| `settings.json`  | Preferences, including AI provider settings                 |
| `meetings/<id>/` | `mic.wav`, `system.wav`, and `mixed.wav` for each recording |
| `models/`        | Speech models you downloaded                                |
| `backups/`       | Temporary archives made by the backup feature               |

API keys are stored in plain text in `settings.json`. Muesli does not encrypt
data at rest. FileVault is the recommended boundary, and you can remove keys
you no longer use at any time.

## Network traffic

Muesli makes no outbound request on its own. Every request comes from an action
you take, and goes only to the destination you configure:

| Action                 | Destination                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| Install a speech model | `github.com` (k2-fsa/sherpa-onnx releases)                                                |
| Write notes or chat    | The provider base URL you set: a cloud API, or `localhost` for Ollama and LM Studio       |
| Use an ACP agent       | A local subprocess over stdio; the agent may contact its own service under its own policy |
| Back up                | The WebDAV, S3, or GitHub endpoint you configure                                          |
| Check for updates      | `api.github.com` (release metadata), only when you press the button                       |
| Open a link            | Your default browser                                                                      |

Muesli never listens on a network port. The MCP server speaks JSON-RPC over
stdin and stdout only.

Calendar access reads the local macOS Calendar store through EventKit. Muesli
does not contact Google or Microsoft and stores no calendar credentials.

## Permissions

| Permission       | Used for                                                     | If denied                  |
| ---------------- | ------------------------------------------------------------ | -------------------------- |
| Microphone       | Recording and live input levels                              | System audio capture only  |
| Screen Recording | System audio through ScreenCaptureKit, and meeting detection | Microphone capture only    |
| Calendar         | Read-only upcoming meetings                                  | Calendar context is hidden |

Muesli has no camera, contacts, location, or accessibility permission.

## Security design

- No inbound listeners and no remote web content in the webview.
- Tauri capabilities are limited to core window and events, dialog, and
  notifications.
- The app carries only the audio-input entitlement.
- Keys are never written to logs, and the app writes no crash reports.
- CI runs both test suites, and dependency updates arrive through Dependabot.

## Compliance

This section is not legal advice. You operate your own data.

### Recording consent

Recording laws vary. Some US states and some countries require every participant
to consent. You are responsible for obtaining consent. The app shows a one-time
reminder and cannot know who is on a call.

### GDPR and CCPA

The Muesli project receives no personal data, so it has nothing to disclose,
delete, or port. Your library stays on your Mac, so you exercise those rights
directly: delete a meeting, delete the app data folder, or remove the app. When
you send data to a provider, backup host, or ACP agent, that party's terms and
privacy policy govern it.

### Regulated data

Muesli is not HIPAA, SOC 2, or ISO 27001 certified. It does not encrypt at rest
or sign audit logs. Do not record protected health information or other
regulated data without your own controls, including FileVault, endpoint
management, and a compliant provider.

### Children

Muesli is not directed to children under 13.

### Export

Muesli includes standard TLS cryptography. You are responsible for compliance
with export and sanctions laws in your jurisdiction.

## Third-party components

The app bundles open-source code. Speech models are downloaded by you and keep
their own licenses. Model licenses are not reviewed or endorsed by this project;
check each model before use. Source license texts ship in the repository.

## Hardening

- Enable FileVault and a screen lock.
- Prefer local providers when notes must not leave the Mac.
- Use scoped, rotating API keys.
- Review backup destinations and what each archive contains.
- Keep macOS and Muesli current.

## Changes

This policy can change with the app. The repository history is the record.

# Security Policy

Oatara is a local-first desktop app. It has no account system, no telemetry,
and no server that receives your meetings. This policy covers the app, its Go
core, and the MCP server it ships. Full detail lives in
[docs/security-details.md](docs/security-details.md).

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |
| Older   | No        |

Development builds from `main` are supported for reports that also reproduce
on the latest release.

## Reporting a vulnerability

Use GitHub private vulnerability reporting:

<https://github.com/KurutoDenzeru/Oatara/security/advisories/new>

Private vulnerability reporting is enabled on this public repository. Reports
stay private until a fix ships.

Do not open a public issue. Do not include meeting audio, transcripts, or API
keys in a report.

Include the version, your OS and version, reproduction steps, and the impact.

We aim to acknowledge within 72 hours, and to ship a fix or a mitigation plan
within 30 days for confirmed issues. We coordinate disclosure with you and
publish an advisory when a fix ships. Give us 90 days before public
disclosure.

Out of scope: vulnerabilities in your OS, sherpa-onnx, whisper.cpp, or Wails;
issues in a provider or agent you configure; issues that require an attacker
who already controls your OS user account; and speech model accuracy.

## Data handling

- Oatara collects nothing. No analytics, accounts, device identifiers, or
  meeting content ever reach the Oatara project.
- Secrets live in your OS keychain. Backups encrypt under your passphrase
  with a memory-hard KDF and an AEAD cipher.
- The library stays unencrypted at rest. Use full-disk encryption.
- Crash reports stay on this device and never upload automatically.

Storage paths, network flows, permissions, and compliance notes live in
[docs/security-details.md](docs/security-details.md).

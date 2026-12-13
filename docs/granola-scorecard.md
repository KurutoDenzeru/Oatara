# Muesli vs Granola scorecard

Audited 2026-12-12 against the live code in this repo.
Verdict: core parity is strong. Ecosystem parity lags.

| Section            | Score | Lacking                                 | Improve                                   |
| ------------------ | ----- | --------------------------------------- | ----------------------------------------- |
| Capture            | 8/10  | No phone capture for in-person talk     | Mobile companion client                   |
| Chat memory        | 8/10  | Single-device memory                    | Encrypted sync of chat index              |
| Share/integrations | 3/10  | No Slack, Notion, Linear, or CRM pushes | Native Slack, Notion, Linear connectors   |
| Sync/platforms     | 4/10  | No mobile, web, or cloud sync           | Optional encrypted sync; web library view |

- Open items only. Done items leave this file.
- Priority order: integrations first. Sync backend second. Mobile capture third.

## What each section needs

- **Capture:** Desktop capture matches Granola on macOS.
  Mic plus ScreenCaptureKit system audio run today.
  Windows loopback and Linux PulseAudio monitor exist in code.
  Skipped by request: on-hardware checks for Windows and Linux.
  Gap: no phone app for in-person talk.
  Fix: build a mobile companion client first.
- **Chat memory:** Ask across meetings works on one device.
  Semantic chunking and vector search run locally (`internal/app/semantic.go`).
  Gap: memory stops at this machine.
  Fix: encrypted sync of the chat index; server stores ciphertext only.
- **Share/integrations:** Export and backup exist. Push destinations do not.
  The share menu copies clean Markdown for mail, Slack, or a doc.
  Gap: no Slack, Notion, or Linear destination.
  Fix: personal token connectors. User pastes a key.
  Tokens live in the OS keychain. No server. No hosting cost.
  Slack posts through a bot token. Notion uses an internal token.
  Linear accepts a personal API key.
  Skip OAuth flows. They need a redirect host.
  Skip CRM. Schemas differ per vendor.
  Skip share links. They need hosted pages.
- **Sync/platforms:** Desktop covers macOS, Windows, and Linux.
  Linux release builds target x86_64 Ubuntu only.
  Gap: no mobile app, web app, or cloud sync exists.
  Fix: optional encrypted sync first, web library view second.

## Difficulty ranking

Easiest work stays local. Hardest work needs cloud services and new clients.

- **5. Share links and integrations — Medium.** Personal token connectors
  need no hosting and no OAuth review.
  Cost is client work per vendor. Slack first, then Notion, then Linear.
- **7. Mobile capture — Hard.** Sync comes first. Background audio rules
  differ per OS, and each OS needs its own permission flow.
- **8. Sync and platforms — Very hard.** Backend, auth, encryption,
  conflict rules, and mobile clients all ship together.

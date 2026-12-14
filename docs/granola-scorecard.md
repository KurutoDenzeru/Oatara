# Oatara vs Granola scorecard

Audited 2026-12-12 against the live code in this repo.
Verdict: core parity is strong. Ecosystem parity lags.

| Section        | Score | Lacking                             | Improve                                   |
| -------------- | ----- | ----------------------------------- | ----------------------------------------- |
| Capture        | 8/10  | No phone capture for in-person talk | Mobile companion client                   |
| Chat memory    | 8/10  | Single-device memory                | Encrypted sync of chat index              |
| Sync/platforms | 4/10  | No mobile, web, or cloud sync       | Optional encrypted sync; web library view |

- Open items only. Done items leave this file.
- Priority order: sync backend first. Mobile capture second.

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
- **Sync/platforms:** Desktop covers macOS, Windows, and Linux.
  Linux release builds target x86_64 Ubuntu only.
  Gap: no mobile app, web app, or cloud sync exists.
  Fix: optional encrypted sync first, web library view second.

## Difficulty ranking

Easiest work stays local. Hardest work needs cloud services and new clients.

- **1. Mobile capture — Hard.** Sync comes first. Background audio rules
  differ per OS, and each OS needs its own permission flow.
- **2. Sync and platforms — Very hard.** Backend, auth, encryption,
  conflict rules, and mobile clients all ship together.

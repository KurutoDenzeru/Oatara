# Changelog

All notable changes to Oatara are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Oatara is a local-first meeting notes app for macOS, Windows, and Linux.
A Go shell (Wails v3) hosts a React frontend in the system webview.
Audio stays on-device: microphone plus system capture, local speech
recognition, speaker separation, and AI notes through an ACP agent or a
local model. No bot joins the meeting, and no audio leaves your machine.

## [0.1.0] - 2026-12-24

First release. Oatara is a local-first meeting notes app for macOS, Windows,
and Linux. Audio stays on-device: microphone plus system capture, local speech
recognition, speaker separation, and AI notes through an ACP agent or a local
model. No bot joins the meeting, and no audio leaves your machine.

### Added

- FLAC archive storage with verified conversion from live WAV capture.
- Audio file import for WAV, FLAC, and MP3 files.
- Import for M4A, AAC, OGG, Opus, and WebM files through FFmpeg.
- Screen snapshots in meeting notes, stored as optimized WebP images.
- Speaker separation with turn-boundary splits and voiceprint matching.
- Voiceprint library in Settings with per-meeting enrollment.
- Crash report storage on device.
- Transcript quality pass for duplicate lines and garbled segments.
- Deep search across titles, notes, and transcripts with highlight.
- Search in Trash and Settings.
- Crunched usage analytics in Settings under Data.
- Shareable Crunched summary card with image download and copy actions.
- macOS Liquid Glass app icon with Light, Dark, and tinted appearances.
- Meeting detection for browser-based meetings on any browser engine.
- Auto-stop when the detected meeting ends or stays silent.

### Changed

- Desktop shell migrated from Tauri and Rust to Wails v3 and Go.
- App renamed from Muesli to Oatara across bundle, data paths, and docs.
- Existing Muesli data migrates once to the Oatara data folder.
- Recording screen now opens the live meeting page during a session.
- Sidebar Home tab shows recording state during a session.

### Fixed

- Auto-stop now opens the stopped meeting page from the record screen.
- Stop and save no longer continues capture after save.
- Snapshot removal now asks for confirmation and supports restore from Trash.
- Chat thinking indicator now animates with the Oatara mark.

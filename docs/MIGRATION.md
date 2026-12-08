# Migration map: Tauri + Rust → React Native

The Rust backend and the webview frontend are gone. The app is the React Native
shell in `apps/MuesliMac/`, and every backend capability now lives in a native
module or in plain JS.

| Rust module                                                                   | What it does                                                            | Where it lives now                                                                                                                                                     |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audio/recorder.rs`, `mic.rs`, `system.rs`, `mix.rs`, `resample.rs`, `wav.rs` | Mic + system capture, mix to 16 kHz mono WAV                            | `muesli-core`: `MuesliRecorder.swift` (mic through AVAudioEngine), `MuesliCore.swift` (system through ScreenCaptureKit), `AudioMixer` (peak normalisation and the mix) |
| `stt/engine.rs`                                                               | sherpa-onnx ASR in 30 second chunks, token timestamps, segment grouping | `muesli-core`: `MuesliTranscriber.mm` calls the sherpa-onnx C API directly                                                                                             |
| `stt/registry.rs`, `install.rs`                                               | Model catalog, downloads                                                | `src/native/registry.ts` holds the catalog, `MuesliModels.swift` downloads and unpacks the archives                                                                    |
| `stt/live.rs`, `audio/live.rs`                                                | The live transcript preview                                             | `MuesliTranscriber.mm`: `MuesliLive` reads the growing files in windows and emits `muesli:live`                                                                        |
| `store.rs`                                                                    | SQLite schema and queries                                               | `muesli-core`: `Store.swift` over the same schema and the same file                                                                                                    |
| `diarize.rs`                                                                  | Per-source speaker clustering                                           | `MuesliTranscriber.mm` through the sherpa-onnx speaker API                                                                                                             |
| `analytics.rs`                                                                | Which source carried the speech                                         | `muesli-core`: `SpeakerTimeline.swift`                                                                                                                                 |
| `calendar/mac.rs`                                                             | EventKit read and write                                                 | `muesli-core`: `MuesliCalendar.swift`                                                                                                                                  |
| `permissions.rs`                                                              | Mic and screen recording checks                                         | `muesli-core`: `MuesliCore.swift`                                                                                                                                      |
| `detect.rs`                                                                   | Running meeting apps                                                    | `muesli-core`: `MuesliDetect.swift`                                                                                                                                    |
| `menu.rs`                                                                     | Tray icon and popover panel                                             | `muesli-core`: the status item in `AppDelegate.swift`                                                                                                                  |
| `summary.rs`, `chat.rs`                                                       | Ollama calls, prompts, JSON parsing                                     | `src/native/summary.ts` and `src/native/ollama.ts` in plain JS                                                                                                         |
| `settings.rs`                                                                 | settings.json                                                           | `muesli-core`: `MuesliSettings.swift`                                                                                                                                  |
| `backup.rs`                                                                   | The backup archive and its uploads                                      | `muesli-core`: `MuesliBackup.swift`                                                                                                                                    |
| `export.rs`                                                                   | Markdown and HTML export                                                | `src/native/export.ts` in plain JS                                                                                                                                     |
| `recipes.rs`                                                                  | The note recipes                                                        | `src/native/recipes.ts` in plain JS                                                                                                                                    |
| `detect.rs`, `semantic.rs`                                                    | Embeddings and the search graph                                         | The chat grounds its answers with the FTS5 index the database already holds                                                                                            |
| `acp.rs`, `mcp.rs`                                                            | Agent subprocess and MCP stdio                                          | Not ported. The shell talks to a local model over its HTTP API instead.                                                                                                |

## What the shell covers

Record, live transcript, meetings library, meeting detail with the transcript,
summary, action items, decisions, named speakers, tags, notes, chat with saved
conversations, the dashboard numbers, settings, the calendar, the backup, and
the export.

## The window chrome

The window, the sidebar, the toolbar, the splash, the onboarding sheet, and the
settings window are AppKit, in `modules/muesli-core/macos/ui/`. The React Native
view draws only the content pane; the native sidebar sends it the section
through `MuesliShell`.

- The sidebar is a source-list `NSTableView`, so the rows, the selection, the
  accent, and the material come from the system.
- Settings is a preferences window with the panes in its toolbar. Cmd+, opens it.
- The first run is a sheet: audio access, speech model, AI notes, calendar, and
  a summary. It asks for the permissions itself.
- The splash covers the content until the library has loaded, then fades. A
  click or a key ends it early.
- The content colors are macOS colors, so the screens follow the appearance and
  the system accent the chrome already uses.

## Notes

- `react-native-macos` 0.83.1 pairs with `react-native` 0.83.10; the app pins both.
- Old architecture (`RCT_NEW_ARCH_ENABLED` unset); legacy `NativeModules` bridge.
- Local native packages live in `apps/MuesliMac/modules/`; CocoaPods autolinks them.
- The sherpa-onnx build is vendored by `scripts/fetch-sherpa.sh` and stays out of
  git. Its C++ headers are outside the pod, so they never enter the module map.
- Linux has no RN target; the PulseAudio backend went with the Rust code.
- The Windows shell (`react-native-windows`) follows the same JS, with the
  capture and the calendar behind their own native modules.

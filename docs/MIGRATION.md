# Migration map: Tauri + Rust → React Native

The RN app lives in `apps/MuesliMac` (macOS). A Windows shell follows later.
Every Rust module gets one destination: JS, a macOS native module, or a rewrite.

| Rust module | What it does | RN destination |
| ----------- | ------------ | -------------- |
| `audio/recorder.rs`, `mic.rs`, `system.rs`, `mix.rs`, `resample.rs`, `wav.rs` | Mic + system capture, mix to 16 kHz mono WAV | `muesli-core` Swift module: AVAudioEngine (mic), ScreenCaptureKit (system), AVAudioConverter + WAV writer |
| `stt/engine.rs`, `registry.rs`, `install.rs` | sherpa-onnx ASR, model registry, downloads | Models download in JS; inference in `muesli-core` via the sherpa-onnx C API |
| `store.rs` | SQLite schema and queries (meetings, notes, folders, chat, segments) | `muesli-core` Store module over sqlite3; same SQL, JSON out |
| `calendar/mac.rs` | EventKit read/write | `muesli-core` EventKit module |
| `permissions.rs` | Mic / screen recording checks | `muesli-core` |
| `detect.rs` | Running meeting apps | `muesli-core` (NSWorkspace) |
| `menu.rs` | Tray, app menu, popover panel | `muesli-core` menus + RN window |
| `summary.rs`, `chat.rs` | Ollama / OpenAI-compatible calls | Plain JS `fetch` with streaming |
| `settings.rs` | settings.json | JS + RN file module |
| `backup.rs` | Zipped encrypted backup | `muesli-core` (CryptoKit + ZIPFoundation) |
| `acp.rs`, `mcp.rs` | Agent subprocess, MCP stdio | `muesli-core` Process module |
| `semantic.rs` | Embeddings + search | Follow-up: JS or ONNX runtime |
| `export.rs`, `analytics.rs`, `diarize.rs` | HTML export, speaker timeline | JS first, native only if slow |

## Order of work

1. Shell: sidebar, record screen, settings — native RN primitives, no Rust.
2. `muesli-core`: permissions, input devices, system audio capture.
3. Store: SQLite schema + meeting/notes queries.
4. STT: sherpa-onnx inference behind the model registry.
5. Calendar, tray/menus, backup, OCR-free extras.
6. Retire `src-tauri` once the RN app covers the feature set.

## Notes

- `react-native-macos` 0.83.1 pairs with `react-native` 0.83.10; the app pins both.
- Old architecture (`RCT_NEW_ARCH_ENABLED` unset); legacy `NativeModules` bridge.
- Local native packages live in `apps/MuesliMac/modules/`; CocoaPods autolinks them.
- Linux has no RN target; the PulseAudio backend is dropped by this migration.

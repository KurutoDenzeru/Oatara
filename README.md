![Muesli](./docs/banner.png)

# 🥣 Muesli — Local Meeting Notes

[![macOS](https://shieldcn.dev/badge/macOS-13%2B-111111.svg?variant=branded&size=xs&logo=apple)](https://www.apple.com/macos)
[![React Native](https://shieldcn.dev/badge/React--Native-0.83-61dafb.svg?variant=branded&size=xs&logo=react)](https://reactnative.dev)
[![Bun](https://shieldcn.dev/badge/Bun-1.2%2B-fbf0df.svg?variant=branded&size=xs&logo=bun)](https://bun.sh)
[![Apache-2.0](https://shieldcn.dev/badge/license-Apache--2.0-2563eb.svg?variant=branded&size=xs&logo=opensourceinitiative)](./LICENSE)

[![Swift](https://shieldcn.dev/badge/Swift-5.9%2B-F05138.svg?variant=branded&size=xs&logo=swift)](https://swift.org)
[![TypeScript](https://shieldcn.dev/badge/TypeScript-6-3178c6.svg?variant=branded&size=xs&logo=typescript)](https://www.typescriptlang.org)
[![SQLite](https://shieldcn.dev/badge/SQLite-local-003b57.svg?variant=branded&size=xs&logo=sqlite)](https://sqlite.org)
[![sherpa-onnx](https://shieldcn.dev/badge/sherpa--onnx-ASR-2f6f4f.svg?variant=branded&size=xs)](https://github.com/k2-fsa/sherpa-onnx)

A local-first macOS meeting recorder and a Granola alternative. It captures the
microphone and system audio, transcribes with ASR on this Mac, and writes AI
notes with a local model. No bot joins, no audio leaves the Mac, and nothing
uploads unless you point it at a host.

## 🎯 What this is, and why you would use it

Meeting recorders usually ask you to invite a bot, upload the audio, or trust a
vendor's retention policy. Muesli does none of that:

- **A Granola alternative that keeps the data.** Recordings, transcripts, and
  AI notes stay on this Mac instead of a vendor's servers.

- **No bot joins.** Audio comes from your own devices, so the app works with
  Zoom, Meet, Teams, Webex, Slack, Discord, FaceTime, and anything else that
  plays sound.
- **Nothing leaves the machine.** Speech models run in-process, the database is
  SQLite in your Application Support folder, and local models stay on localhost.
- **The recording is the source.** Source audio is kept, transcripts are
  rebuildable, and a crash mid-meeting leaves a recoverable file.
- **You get notes, not a wall of text.** A summary, action items, decisions,
  named speakers, and the full transcript, all from the same recording.

## ✨ Features

| Area                 | What you get                                                                                                                                                                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 📝 **Recording**     | Microphone and system audio captured into separate files and mixed into one 16 kHz file. System audio comes from ScreenCaptureKit on macOS. Recording starts only from a click, never on its own.                                                                             |
| 🗣️ **Transcription** | sherpa-onnx Whisper models, run automatically after a recording when a model is installed. The live transcript is a preview with one window of slack: when the model falls behind it skips ahead and marks the skipped seconds, and the final transcript stays the reference. |
| 👥 **Speakers**      | Local diarization clusters the microphone and the system audio separately, and each line takes the voice covering most of it. Rename any speaker once.                                                                                                                        |
| 🧠 **Notes**         | Summary, action items, and decisions from a local model, plus an Enhanced variant: the same meeting rewritten as a formatted document. Both variants stay side by side.                                                                                                       |
| ✍️ **Scratchpad**    | Notes you can write, rename, pin, tag, and delete.                                                                                                                                                                                                                            |
| 🔍 **Library**       | SQLite storage, colored tags you can create, reorder, and nest, search across titles and transcripts, rename, delete, and per-meeting notes.                                                                                                                                  |
| 💬 **Chat**          | A page of its own, with saved conversations you can pin, rename, tag, or delete. Answers quote the library through the full-text index.                                                                                                                                       |
| 📅 **Calendar**      | The next 30 days with attendees. Create, edit, and delete an event. Subscribed and birthday rows stay read-only.                                                                                                                                                              |
| 🌍 **Languages**     | 20 meeting languages, and an English or Spanish interface.                                                                                                                                                                                                                    |
| 📦 **Models**        | Download and disk usage per speech model, plus the speaker models for the diarization.                                                                                                                                                                                        |
| 📤 **Backup**        | A zip of the library, uploaded to a synced folder, WebDAV, S3, or GitHub.                                                                                                                                                                                                     |
| 🖥️ **Menu bar**      | A native macOS menu bar item that opens the app or quits it.                                                                                                                                                                                                                  |
| 🎨 **Appearance**    | One dark palette with an accent color, and a light variant.                                                                                                                                                                                                                   |

## ⚡ Getting Started

The toolchain is Bun, Node, and Xcode. The macOS shell is a native
`react-native-macos` app, so there is no bundled browser.

```bash
git clone https://github.com/KurutoDenzeru/Muesli.git
cd Muesli
bun install
bash scripts/fetch-sherpa.sh          # the sherpa-onnx build the shell links
cd apps/MuesliMac/macos && pod install && cd ../..
npm --prefix apps/MuesliMac run start # Metro
npm --prefix apps/MuesliMac run mac  # build and launch the app
```

Release build:

```bash
cd apps/MuesliMac
npx react-native run-macos --configuration Release
```

The release app is unsigned. macOS asks for confirmation the first time you open
it. Signing and notarization need an Apple Developer account.

### Requirements

| Need      | Detail                                                                |
| --------- | --------------------------------------------------------------------- |
| OS        | macOS 13 (Ventura) or later. Built and run on macOS.                  |
| Bun       | 1.2 or later, through [bun.sh](https://bun.sh).                       |
| Node      | 20 or later, for the React Native toolchain.                          |
| Xcode     | 15 or later, with the command line tools.                             |
| CocoaPods | 1.13 or later, for the native module.                                 |
| Ollama    | Optional. Notes and chat need it; recording and transcription do not. |

## 🎙️ Speech models

Models come from the official sherpa-onnx releases and live in
`~/Library/Application Support/com.muesli.app/models`.

| Family             | Size    | Voices in version 1                                                     | License    |
| ------------------ | ------- | ----------------------------------------------------------------------- | ---------- |
| NVIDIA Parakeet v3 | ~640 MB | English, Spanish, French, German, Portuguese, Italian, Dutch, Russian   | CC-BY-4.0  |
| SenseVoice         | ~230 MB | Mandarin Chinese, Cantonese, Japanese, Korean                           | Apache-2.0 |
| Whisper small      | ~490 MB | Thai, Hindi, Filipino, Arabic, Vietnamese, Indonesian, Bengali, Turkish | MIT        |
| Whisper medium     | ~1.5 GB | Same languages as small, slower and more accurate                       | MIT        |

Each language uses its dedicated model when one exists, and Whisper otherwise.
Settings can force a family, and `Auto` lets Whisper detect the language.

Diarization uses pyannote segmentation 3.0 (MIT) and the NVIDIA NeMo TitaNet
small embedding model. The first transcription downloads both, about 45 MB.

## 🧪 Testing

```bash
bun run format:check  # fail when a file is unformatted
bun run lint          # oxlint, the oxc linter
bun run typecheck     # tsc --noEmit over the shell
bun run test          # jest over the shell
bun run check:native  # the native checks: mixer, diarization, backup, audio, live preview
```

The native checks compile the shell's own Swift and Objective-C++ sources and
run them without the app, so the audio path, the speaker clustering, the backup
archive, and the live preview are all verified on the command line.

## 🗂️ Files

| What               | Path                                                         |
| ------------------ | ------------------------------------------------------------ |
| Database           | `~/Library/Application Support/com.muesli.app/muesli.db`     |
| Scratchpad notes   | `notes` table in the same database                           |
| Chat threads       | `chat_conversations` and `chat_turns` in the same database   |
| Settings           | `~/Library/Application Support/com.muesli.app/settings.json` |
| Meetings and audio | `~/Library/Application Support/com.muesli.app/meetings/`     |
| Speech models      | `~/Library/Application Support/com.muesli.app/models/`       |

An older install under `com.meetscribe.app` is moved into place on first launch.

## 📁 Layout

```
apps/MuesliMac/
  App.tsx                    The shell: sidebar and the six screens
  src/native/                Typed wrappers for every native module
  src/screens/               Record, meetings, notes, chat, settings, home
  modules/muesli-core/       The native module
    macos/                   Swift and Objective-C++ sources
    macos/MuesliCore.swift   Permissions, input devices, capture, mixing
    macos/MuesliStore.swift  The SQLite store
    macos/MuesliTranscriber.mm  sherpa-onnx transcription, diarization, live preview
    macos/MuesliCalendar.swift  EventKit
    macos/MuesliBackup.swift    The backup archive and its uploads
    macos/MuesliModels.swift    The speech model downloads
    macos/MuesliDetect.swift    The meeting detection
    macos/MuesliAudio.swift     The recording playback
    macos/MuesliApp.swift       The version, links, and save panels
    tests/                 The native checks, run by scripts/check-native.sh
scripts/fetch-sherpa.sh      Vendors the sherpa-onnx build the shell links
scripts/check-native.sh      Runs the native checks
docs/MIGRATION.md            The Tauri to React Native map
```

## 🤝 Contributing

Security reports go through [SECURITY.md](./SECURITY.md), not public issues.

Issues and pull requests are welcome. Run `bun run lint`, `bun run test`, and
`bun run check:native` before you open one.

## ⚖️ License

This project is released under the Apache-2.0 License, giving you the freedom to use, modify, and distribute the code with minimal restrictions.

For the full legal text, see the LICENSE file.

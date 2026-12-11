![Muesli](./docs/banner.png)

# 🥣 Muesli — Local Meeting Notes

[![macOS](https://shieldcn.dev/badge/macOS-13%2B-111111.svg?variant=branded&size=xs&logo=apple)](https://www.apple.com/macos)
[![Wails](https://shieldcn.dev/badge/Wails-3-eb4969.svg?variant=branded&size=xs&logo=wails)](https://wails.io)
[![Bun](https://shieldcn.dev/badge/Bun-1.2%2B-fbf0df.svg?variant=branded&size=xs&logo=bun)](https://bun.sh)
[![Apache-2.0](https://shieldcn.dev/badge/license-Apache--2.0-2563eb.svg?variant=branded&size=xs&logo=opensourceinitiative)](./LICENSE)

[![Go](https://shieldcn.dev/badge/Go-1.26-00add8.svg?variant=branded&size=xs&logo=go)](https://go.dev)
[![React](https://shieldcn.dev/badge/React-19-61dafb.svg?variant=branded&size=xs&logo=react)](https://react.dev)
[![TypeScript](https://shieldcn.dev/badge/TypeScript-7-3178c6.svg?variant=branded&size=xs&logo=typescript)](https://www.typescriptlang.org)
[![SQLite](https://shieldcn.dev/badge/SQLite-local-003b57.svg?variant=branded&size=xs&logo=sqlite)](https://sqlite.org)
[![sherpa-onnx](https://shieldcn.dev/badge/sherpa--onnx-ASR-2f6f4f.svg?variant=branded&size=xs)](https://github.com/k2-fsa/sherpa-onnx)
[![ACP](https://shieldcn.dev/badge/ACP-agents-2f6f4f.svg?variant=branded&size=xs)](https://agentclientprotocol.com)

A local-first macOS meeting recorder and a Granola alternative. It captures the
microphone and system audio, transcribes with ASR on this Mac, and writes AI
notes through ACP agents or a local model. No bot joins, no audio leaves the
Mac, and nothing uploads unless you point it at a host.

## ⚡ Getting Started

Bun and Go are the whole toolchain. Wails uses the system webview, so there is
no bundled browser.

```bash
git clone https://github.com/KurutoDenzeru/Muesli.git
cd Muesli
bun install
source ./build-whisper.sh
wails3 dev
```

Release build:

```bash
source ./build-whisper.sh
wails3 build
```

The release app is unsigned. macOS asks for confirmation the first time you open
it. Signing and notarization need an Apple Developer account.

### Requirements

| Need     | Detail                                                                |
| -------- | --------------------------------------------------------------------- |
| OS       | macOS 14 or later, Windows 10 or later, or Linux with GTK 4.          |
| Go       | 1.26 or later, through [go.dev](https://go.dev/dl/).                  |
| Bun      | 1.2 or later, through [bun.sh](https://bun.sh).                       |
| Ollama   | Optional. Notes and chat need it; recording and transcription do not. |
| Xcode 26 | Optional. Only the macOS 26 Liquid Glass icon compile needs `actool`. |

Wails dev mode starts its own Vite server through the taskfile. Do not run
`bun run dev` at the same time, or the second server fails with `EADDRINUSE`.

## 🎙️ ASR Market

Speech models install from the ASR Market inside the app. The catalog
searches Hugging Face for automatic-speech-recognition models and shows
only ones Muesli can run: sherpa-onnx ONNX exports and whisper.cpp GGML
binaries. Gated and closed-license listings stay filtered out.

Installed models live in `~/Library/Application Support/com.muesli.app/models`.
The market downloads with checksum verification, pause and resume, and
uninstall from the same row. Nothing runs until you install it.

The first-party families in Settings install from sherpa-onnx releases:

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

## 🔌 MCP

The app binary serves the library to MCP clients over stdio.

```bash
/Applications/Muesli.app/Contents/MacOS/muesli --mcp
```

```json
{
  "mcpServers": {
    "muesli": {
      "command": "/Applications/Muesli.app/Contents/MacOS/muesli",
      "args": ["--mcp"]
    }
  }
}
```

Tools: `list_meetings`, `search_meetings`, `get_meeting`. The server reads the
same SQLite database as the app. Pass `--db <path>` to read another one; the
default is `~/Library/Application Support/com.muesli.app/muesli.db`.

The server only reads. It does not record, transcribe, or change meetings.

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
frontend/src/                 React UI
  components/
    chat-panel.tsx            Chat page: threads, streaming answers, model popout
    notes-view.tsx            Scratchpad page: rich text editor and note dialog
    meeting-view.tsx          One meeting: transcript, notes, charts, flow
    meetings-view.tsx         Library list, search, tags, filters
    record-view.tsx           Recording, live transcript, calendar events
    settings-view.tsx         Settings sections and the model popout
    ask-dock.tsx              Sticky Ask bar on every page
  components/ui/              shadcn primitives, code block, context menu
  hooks/                      Recording controller, async query helper, hotkeys
  lib/api.ts                  Typed wrappers for every desktop command
  lib/analytics.ts            Chart and flow derivation, unit tested
  i18n/                       English and Spanish strings
main.go, build/              Go desktop shell (Wails v3): window, menus,
                              tray panel, build config, packaging tasks
  audio, recorder, mix        Microphone and system audio per OS
                              (ScreenCaptureKit, WASAPI loopback, PulseAudio
                              monitor), resampler, WAV writer, recorder
  engine, registry, market    Model catalog, sherpa-onnx and GGML engines,
                              model installer and ASR market
  menu, tray, panel           Native menu, tray menu, and the popover panel
  store                       SQLite schema and queries
  summary, chat               Provider prompts, SSE streaming, JSON parsing
  semantic                    Local embeddings, chunking, and the search index
  diarize                     Per-source speaker clustering
  acp                         ACP agent client: models, effort, prompts
  detect                      Window list and meeting classification
  flows, commands             Desktop command surface
  third_party/whisper.cpp     Vendored whisper.cpp for GGML models
scripts/build-icons.sh        Rebuilds every icon from the layered bundle
docs/                         README banner
```

## 🤝 Contributing

Security reports go through [SECURITY.md](./SECURITY.md), not public issues.

Issues and pull requests are welcome. Run `bun run lint`, `bun run test`, and
`go test ./...` before you open one.

## ⚖️ License

This project is released under the Apache-2.0 License, giving you the freedom to use, modify, and distribute the code with minimal restrictions.

For the full legal text, see the LICENSE file.

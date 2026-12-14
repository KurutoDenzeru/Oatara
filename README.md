![Oatara](./docs/banner.png)

# 🥣 Oatara — Local Meeting Notes

[![macOS](https://shieldcn.dev/badge/macOS-14%2B-111111.svg?variant=branded&size=xs&logo=apple)](https://www.apple.com/macos)
[![Wails](https://shieldcn.dev/badge/Wails-3-eb4969.svg?variant=branded&size=xs&logo=wails)](https://wails.io)
[![Bun](https://shieldcn.dev/badge/Bun-1.2%2B-fbf0df.svg?variant=branded&size=xs&logo=bun)](https://bun.sh)
[![Apache-2.0](https://shieldcn.dev/badge/license-Apache--2.0-2563eb.svg?variant=branded&size=xs&logo=opensourceinitiative)](./LICENSE)

[![Go](https://shieldcn.dev/badge/Go-1.26-00add8.svg?variant=branded&size=xs&logo=go)](https://go.dev)
[![React](https://shieldcn.dev/badge/React-19-61dafb.svg?variant=branded&size=xs&logo=react)](https://react.dev)
[![TypeScript](https://shieldcn.dev/badge/TypeScript-7-3178c6.svg?variant=branded&size=xs&logo=typescript)](https://www.typescriptlang.org)
[![SQLite](https://shieldcn.dev/badge/SQLite-local-003b57.svg?variant=branded&size=xs&logo=sqlite)](https://sqlite.org)

A local-first desktop meeting recorder. It captures the microphone and
system audio, transcribes on-device, and writes AI notes through ACP agents
or a local model. No bot joins, no audio leaves your machine, and nothing
uploads unless you point it at a host.

## ⚡ Getting Started

Bun and Go are the whole toolchain. Wails uses the system webview, so there is
no bundled browser.

```bash
git clone https://github.com/KurutoDenzeru/Oatara.git
cd Oatara
bun install
source ./scripts/build-whisper.sh
wails3 dev
```

Release build:

```bash
source ./scripts/build-whisper.sh
wails3 build
```

The release app uses ad-hoc signing. macOS may refuse the first launch.
Right-click the app in Finder, choose Open, then confirm. Or remove the
quarantine flag from a terminal:

```bash
xattr -dr com.apple.quarantine /Applications/Oatara.app
```

Signing and notarization need an Apple Developer account.

### Requirements

- End users need only a supported OS.
- Builders also need Go 1.26 and Bun 1.2.
- **macOS 13.0+** — 65 MB
- **Windows 10 (1809)+** — 53 MB
- **Linux GTK 4.14+, x86_64** — 62 MB
- Speech models download on first use. Budget 250 MB to 1.5 GB per model.

Wails dev mode starts its own Vite server through the taskfile. Do not run
`bun run dev` at the same time, or the second server fails with `EADDRINUSE`.

## 🎙️ ASR Market

The ASR Market lists open speech models Oatara can run locally.
Download, pause, resume, and uninstall run from each row.

| Model                      | Provider    |     Size | Languages                                                       |
| -------------------------- | ----------- | -------: | --------------------------------------------------------------- |
| NVIDIA Parakeet v3         | NVIDIA      |  ~465 MB | en, es, fr, de, pt, it, nl, ru                                  |
| SenseVoice                 | FunAudioLLM |  ~999 MB | zh, en, ja, ko, yue                                             |
| Whisper small              | OpenAI      |  ~610 MB | th, hi, fil, ar, vi, id, bn, tr                                 |
| Cohere Transcribe 2.0 Nano | CohereLabs  |  ~492 MB | en, fr, de, it, es, pt, el, nl, pl, zh, ja, ko, vi, ar          |
| Whisper large v3           | OpenAI      | ~1019 MB | 99 languages                                                    |
| Qwen3-ASR 0.6B             | Qwen        |  ~838 MB | zh, yue, en, ar, de, es, fr, hi, it, ja, ko, pt, ru, th, tr, vi |

Each language uses its dedicated model when one exists, and Whisper otherwise.
Diarization uses pyannote segmentation 3.0 (MIT) and the NVIDIA NeMo TitaNet
small embedding model. The first transcription downloads both, about 45 MB.

## 🔌 MCP

The app binary serves the library to MCP clients over stdio.

```bash
/Applications/Oatara.app/Contents/MacOS/oatara --mcp
```

```json
{
  "mcpServers": {
    "oatara": {
      "command": "/Applications/Oatara.app/Contents/MacOS/oatara",
      "args": ["--mcp"]
    }
  }
}
```

Tools: `list_meetings`, `search_meetings`, `get_meeting`. The server reads the
same SQLite database as the app. Pass `--db <path>` to read another one; the
default is `~/Library/Application Support/com.oatara.app/oatara.db`.

The server only reads. It does not record, transcribe, or change meetings.

## 🗂️ Files

| What               | Path                                                         |
| ------------------ | ------------------------------------------------------------ |
| Database           | `~/Library/Application Support/com.oatara.app/oatara.db`     |
| Scratchpad notes   | `notes` table in the same database                           |
| Chat threads       | `chat_conversations` and `chat_turns` in the same database   |
| Settings           | `~/Library/Application Support/com.oatara.app/settings.json` |
| Meetings and audio | `~/Library/Application Support/com.oatara.app/meetings/`     |
| Speech models      | `~/Library/Application Support/com.oatara.app/models/`       |

An older install under `com.meetscribe.app` is moved into place on first launch.

## 📁 Layout

| Path                                         | Role                                           |
| -------------------------------------------- | ---------------------------------------------- |
| `main.go`, `Taskfile.yml`                    | Wails v3 shell: window, menus, tray, settings  |
| `build/`                                     | Packaging tasks, Info.plist, tray icons, NSIS  |
| `scripts/build-whisper.sh`                   | Builds whisper.cpp static libraries            |
| `frontend/src/components/record-view.tsx`    | Home recording, live transcript, calendar      |
| `frontend/src/components/meetings-view.tsx`  | Library list, search, filters, paging          |
| `frontend/src/components/meeting-view.tsx`   | One meeting: notes, summary, transcript        |
| `frontend/src/components/notes-view.tsx`     | Scratchpad notes                               |
| `frontend/src/components/chat-panel.tsx`     | Chat across the library                        |
| `frontend/src/components/settings-view.tsx`  | Settings tabs and model popout                 |
| `frontend/src/components/app-shell.tsx`      | Sidebar, tags, navigation shell                |
| `frontend/src/components/panel.tsx`          | Tray popover: status, sources, recents         |
| `frontend/src/components/onboarding.tsx`     | First-run setup                                |
| `frontend/src/components/ui/`                | shadcn primitives                              |
| `frontend/src/hooks/`                        | Recording, player, query, hotkeys              |
| `frontend/src/lib/api.ts`                    | Typed desktop command wrappers                 |
| `frontend/src/lib/audio/`                    | Frame sources and waveform helpers             |
| `frontend/src/i18n/locales/`                 | 22 UI languages                                |
| `internal/app/`                              | Commands, flows, providers, summary, chat      |
| `internal/app/engine.go, ggml.go, market.go` | ASR engines and model market                   |
| `internal/app/diarize.go, voiceid.go`        | Speaker clusters and enrolled voices           |
| `internal/app/semantic.go, embedder.go`      | Local embeddings and search index              |
| `internal/app/acp.go, providers.go`          | Agent client and HTTP model clients            |
| `internal/app/menu.go, panel_geometry.go`    | App menu, tray, panel placement                |
| `internal/audio/`                            | Mic and system capture per OS, WAV, mix        |
| `internal/store/`                            | SQLite schema, meetings, folders, comments     |
| `internal/osintegrate/`                      | Calendar, notifications, permissions, detect   |
| `internal/backup/`                           | Encrypted backup and restore                   |
| `third_party/whisper.cpp/`                   | Vendored whisper.cpp, GGML models only         |
| `docs/`                                      | Scorecard, signing notes, locale review, stash |

## 🤝 Contributing

Security reports go through [SECURITY.md](./SECURITY.md), not public issues.

Issues and pull requests are welcome. Run `bun run lint`, `bun run test`, and
`go test ./...` before you open one.

## ⚖️ License

This project is released under the Apache-2.0 License, giving you the freedom to use, modify, and distribute the code with minimal restrictions.

For the full legal text, see the LICENSE file.

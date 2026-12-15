![Oatara](./docs/banner.webp)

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

Downloads use a self-signed build. macOS may refuse the first launch.
Open System Settings, go to Privacy & Security, and click Open Anyway
beside Oatara. macOS remembers approval for that build.

Signing and notarization need an Apple Developer account.

### Requirements

- End users need only a supported OS.
- Builders also need Go 1.26 and Bun 1.2+.
- **macOS 13.0+** — about 24 MB installer.
- **Windows 10 or later** — the installer sets up the WebView2 runtime.
- **Linux x86_64** — GTK 4 and WebKitGTK 6.0 runtime libraries.
- FFmpeg is not bundled. M4A, AAC, OGG, Opus, and WebM import needs FFmpeg on PATH.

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

## 🤝 Contributing

Security reports go through [SECURITY.md](./SECURITY.md), not public issues.

Issues and pull requests are welcome. Run `bun run lint`, `bun run test`, and
`go test ./...` before you open one.

## ⚖️ License

This project is released under the Apache-2.0 License, giving you the freedom to use, modify, and distribute the code with minimal restrictions.

For the full legal text, see the LICENSE file.

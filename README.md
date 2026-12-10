![Muesli](./docs/banner.png)

# 🥣 Muesli — Local Meeting Notes

[![macOS](https://shieldcn.dev/badge/macOS-13%2B-111111.svg?variant=branded&size=xs&logo=apple)](https://www.apple.com/macos)
[![Wails](https://shieldcn.dev/badge/Wails-3-eb4969.svg?variant=branded&size=xs&logo=wails)](https://wails.io)
[![Bun](https://shieldcn.dev/badge/Bun-1.2%2B-fbf0df.svg?variant=branded&size=xs&logo=bun)](https://bun.sh)
[![Apache-2.0](https://shieldcn.dev/badge/license-Apache--2.0-2563eb.svg?variant=branded&size=xs&logo=opensourceinitiative)](./LICENSE)

[![Go](https://shieldcn.dev/badge/Go-1.26-00add8.svg?variant=branded&size=xs&logo=go)](https://go.dev)
[![React](https://shieldcn.dev/badge/React-19-61dafb.svg?variant=branded&size=xs&logo=react)](https://react.dev)
[![TypeScript](https://shieldcn.dev/badge/TypeScript-6-3178c6.svg?variant=branded&size=xs&logo=typescript)](https://www.typescriptlang.org)
[![SQLite](https://shieldcn.dev/badge/SQLite-local-003b57.svg?variant=branded&size=xs&logo=sqlite)](https://sqlite.org)
[![sherpa-onnx](https://shieldcn.dev/badge/sherpa--onnx-ASR-2f6f4f.svg?variant=branded&size=xs)](https://github.com/k2-fsa/sherpa-onnx)
[![ACP](https://shieldcn.dev/badge/ACP-agents-2f6f4f.svg?variant=branded&size=xs)](https://agentclientprotocol.com)

A local-first macOS meeting recorder and a Granola alternative. It captures the
microphone and system audio, transcribes with ASR on this Mac, and writes AI
notes through ACP agents or a local model. No bot joins, no audio leaves the
Mac, and nothing uploads unless you point it at a host.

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
- **You get notes, not a wall of text.** A summary, action items, decisions, a
  speaker talk-time chart, a clickable timeline, and a flow diagram, all from
  the same transcript.

## ✨ Features

| Area                 | What you get                                                                                                                                                                                                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 📝 **Recording**     | Microphone and system audio mixed into one 16 kHz file, with a live level meter and elapsed timer. System audio comes from ScreenCaptureKit on macOS, the session loopback on Windows, and the PulseAudio monitor on Linux, which needs a running PulseAudio or PipeWire server. Recording starts only from a click, never on its own. |
| 🗣️ **Transcription** | sherpa-onnx per-language models, run automatically after a recording when a model is installed. The live transcript is a preview with one window of slack: when the model falls behind it skips ahead and marks the skipped seconds, and the final transcript stays the reference.                                                     |
| 🧠 **Notes**         | Summary, action items, and decisions from an ACP agent or a local model, plus an Enhanced variant: the same meeting rewritten as a formatted document. Both variants stay side by side.                                                                                                                                                |
| ✍️ **Scratchpad**    | A full-width editor with a note dialog for search, pin, rename, tag, and delete.                                                                                                                                                                                                                                                       |
| ✍️ **Rich text**     | Notes render as a document, not markup. Bold, italic, lists, quotes, and links with ⌘B, ⌘I, ⌘U, and ⌘K.                                                                                                                                                                                                                                |
| 🔍 **Library**       | SQLite storage, colored tags you can drag, reorder, and nest to any depth, search across titles and transcripts, rename, delete, and per-meeting notes.                                                                                                                                                                                |
| 📊 **Charts**        | Talk time per speaker, a clickable timeline that jumps to transcript text, speaking pace, and top words.                                                                                                                                                                                                                               |
| 🕸️ **Flow**          | An interactive React Flow diagram of decisions and the actions that follow them.                                                                                                                                                                                                                                                       |
| 👥 **Speakers**      | Local diarization clusters the microphone and the system audio separately, and each line takes the voice covering most of it. Two people talking at once inside one source share a label. Rename any speaker once.                                                                                                                     |
| 💬 **Chat**          | A page of its own, with saved conversations you can search, pin, rename, tag, or delete. Every answer streams; a provider that answers in one block is revealed in pieces. Tables render, mermaid fences draw diagrams, and other fences get a syntax-colored code block with a copy button.                                           |
| 🧭 **Search**        | Chat fuses keyword hits with local embeddings over a usearch HNSW graph. The first question downloads the E5 model with a byte progress bar.                                                                                                                                                                                           |
| 🤖 **Providers**     | Local Ollama or LM Studio, a custom OpenAI, Anthropic, or Gemini endpoint, or an ACP agent (OpenCode, Claude Code, Codex, omp, DeepSeek). One model popout everywhere.                                                                                                                                                                 |
| 📅 **Calendar**      | The next 30 days with attendees. Create, edit, and delete an event. Subscribed and birthday rows stay read-only, and invites go out from your system calendar.                                                                                                                                                                         |
| 🌍 **Languages**     | 20 meeting languages, and an English or Spanish interface.                                                                                                                                                                                                                                                                             |
| 📦 **Models**        | Download size, disk usage, progress, and uninstall per speech model.                                                                                                                                                                                                                                                                   |
| 🔌 **MCP**           | The meeting library served to Claude Desktop, Cursor, and any MCP client.                                                                                                                                                                                                                                                              |
| 🖥️ **Menu bar**      | A native macOS menu, a tray icon, and a popover panel with live status and recent meetings.                                                                                                                                                                                                                                            |
| ⌨️ **Keyboard**      | Command palette, ⌘F transcript search, per-view shortcuts, and a collapsible sidebar.                                                                                                                                                                                                                                                  |
| 🔔 **Notifications** | A system notification when a recording starts, when it is saved, and when the notes finish or fail. Desktop needs no permission prompt.                                                                                                                                                                                                |
| 🎨 **Appearance**    | Sage, ink, ocean, amber, or plum accent, four text sizes, dyslexia font, high contrast, and Glass or Classic window surfaces.                                                                                                                                                                                                          |
| 🌗 **Ask dock**      | One Ask bar that follows the page, with meeting, folder, and library scope.                                                                                                                                                                                                                                                            |


## ⚡ Getting Started

Bun and Go are the whole toolchain. Wails uses the system webview, so there is
no bundled browser.

```bash
git clone https://github.com/KurutoDenzeru/Muesli.git
cd Muesli
bun install
source apps/Muesli/build-whisper.sh
cd apps/Muesli && wails3 dev
```

Release build:

```bash
source apps/Muesli/build-whisper.sh
cd apps/Muesli && wails3 build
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
Settings can force a family, and `Auto` lets Whisper detect the language. Quality
labels are planning estimates; measure each language with your own audio before
you rely on it.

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

## 🧪 Testing

```bash
bun run test          # Vitest, jsdom, Testing Library
bun run lint          # oxlint, the oxc linter
bun run format        # oxfmt, the oxc formatter
bun run format:check  # fail when a file is unformatted
bun run typecheck     # tsc -b, the project build check
source apps/Muesli/build-whisper.sh && go test ./...   # in apps/Muesli
```

The frontend tests mock the desktop bindings, so they run without the Go backend.
The Go tests cover resampling, mixing, silence detection, storage, model
resolution, summary parsing, and the JSON contract the webview reads.

Release builds run on macOS, Windows, and Linux in CI. Record a meeting on
Windows or Linux hardware before you trust those audio backends.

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
src/                          React UI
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
apps/Muesli/                  Go desktop shell (Wails v3)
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
`go test ./...` in `apps/Muesli` before you open one.

## ⚖️ License

This project is released under the Apache-2.0 License, giving you the freedom to use, modify, and distribute the code with minimal restrictions.

For the full legal text, see the LICENSE file.

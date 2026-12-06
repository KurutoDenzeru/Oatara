![Muesli](./docs/banner.png)

# 🥣 Muesli — Local Meeting Notes

[![macOS](https://shieldcn.dev/badge/macOS-13%2B-111111.svg?variant=branded&size=xs&logo=apple)](https://www.apple.com/macos)
[![Tauri](https://shieldcn.dev/badge/Tauri-2-24c8db.svg?variant=branded&size=xs&logo=tauri)](https://tauri.app)
[![Bun](https://shieldcn.dev/badge/Bun-1.2%2B-fbf0df.svg?variant=branded&size=xs&logo=bun)](https://bun.sh)
[![Apache-2.0](https://shieldcn.dev/badge/license-Apache--2.0-2563eb.svg?variant=branded&size=xs&logo=opensourceinitiative)](./LICENSE)

[![Rust](https://shieldcn.dev/badge/Rust-1.82%2B-000000.svg?variant=branded&size=xs&logo=rust)](https://www.rust-lang.org)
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

| Area                 | What you get                                                                                                                                                                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 📝 **Recording**     | Microphone and system audio mixed into one 16 kHz file, with a live level meter and elapsed timer.                                                                                                                                                                            |
| 🗣️ **Transcription** | sherpa-onnx per-language models, run automatically after a recording when a model is installed, or streamed live as a preview.                                                                                                                                                |
| 🧠 **Notes**         | Summary, action items, and decisions from an ACP agent or a local model, plus an Enhanced variant: the same meeting rewritten as a formatted document. Both variants stay side by side.                                                                                       |
| ✍️ **Scratchpad**    | A full-width editor with a note dialog for search, pin, rename, tag, and delete.                                                                                                                                                                                              |
| ✍️ **Rich text**     | Notes render as a document, not markup. Bold, italic, lists, quotes, and links with ⌘B, ⌘I, ⌘U, and ⌘K.                                                                                                                                                                       |
| 🔍 **Library**       | SQLite storage, colored tags you can drag, reorder, and nest to any depth, search across titles and transcripts, rename, delete, and per-meeting notes.                                                            |
| 📊 **Charts**        | Talk time per speaker, a clickable timeline that jumps to transcript text, speaking pace, and top words.                                                                                                                                                                      |
| 🕸️ **Flow**          | An interactive React Flow diagram of decisions and the actions that follow them.                                                                                                                                                                                              |
| 👥 **Speakers**      | Local diarization clusters the mic and the system audio separately, and each line takes the voice that covers most of it. Rename any speaker once.                                                                                                              |
| 💬 **Chat**          | A page of its own, with saved conversations in a dialog you can search, pin, rename, tag, or delete. Every turn has copy, edit, and retry, and a jump-to-latest control appears when you scroll up. Answers stream in, render tables, and draw diagrams that download as SVG. |
| 🧭 **Search**        | Chat fuses keyword hits with local embeddings over a usearch HNSW graph. The first question downloads the E5 model with a byte progress bar.                                        |
| 🤖 **Providers**     | Local Ollama or LM Studio, a custom OpenAI, Anthropic, or Gemini endpoint, or an ACP agent (OpenCode, Claude Code, Codex, omp, DeepSeek). One model popout everywhere.                                                                                                        |
| 📅 **Calendar**      | The next 30 days with attendees. Create, edit, and delete an event; subscribed rows stay read-only.                                                            |
| 🌍 **Languages**     | 20 meeting languages, and an English or Spanish interface.                                                                                                                                                                                                                    |
| 📦 **Models**        | Download size, disk usage, progress, and uninstall per speech model.                                                                                                                                                                                                          |
| 🔌 **MCP**           | The meeting library served to Claude Desktop, Cursor, and any MCP client.                                                                                                                                                                                                     |
| 🖥️ **Menu bar**      | A native macOS menu, a tray icon, and a popover panel with live status and recent meetings.                                                                                                                                                                                   |
| ⌨️ **Keyboard**      | Command palette, ⌘F transcript search, per-view shortcuts, and a collapsible sidebar.                                                                                                                                                                                         |
| 🔔 **Notifications** | A system notification when a recording starts, when it is saved, and when the notes finish or fail. Desktop needs no permission prompt.                                                                                                                                       |
| 🎨 **Appearance**    | Sage, ink, ocean, amber, or plum accent, four text sizes, dyslexia font, high contrast, and Glass or Classic window surfaces.                                                                                                                                                 |
| 🌗 **Ask dock**      | One Ask bar that follows the page, with meeting, folder, and library scope.                                                                                                                                                                                                   |

## ⚡ Getting Started

Bun and Rust are the whole toolchain. Tauri uses the system webview, so there is
no bundled browser.

```bash
git clone https://github.com/KurutoDenzeru/Muesli.git
cd Muesli
bun install
bun tauri dev
```

Release build:

```bash
bun tauri build
```

The release app is unsigned. macOS asks for confirmation the first time you open
it. Signing and notarization need an Apple Developer account.

### Requirements

| Need     | Detail                                                                |
| -------- | --------------------------------------------------------------------- |
| OS       | macOS 13 (Ventura) or later. Built and verified on macOS only.       |
| Rust     | 1.82 or later, through [rustup](https://rustup.rs).                   |
| Bun      | 1.2 or later, through [bun.sh](https://bun.sh).                       |
| Ollama   | Optional. Notes and chat need it; recording and transcription do not. |
| Xcode 26 | Optional. Only the macOS 26 Liquid Glass icon compile needs `actool`. |

Tauri starts its own Vite server through `beforeDevCommand`. Do not run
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
cargo test --manifest-path src-tauri/Cargo.toml
```

The frontend tests mock the Tauri commands, so they run without the Rust backend.
The Rust tests cover resampling, mixing, silence detection, storage, model
resolution, summary parsing, and the JSON contract the webview reads.

## 🗂️ Files

| What               | Path                                                         |
| ------------------ | ------------------------------------------------------------ |
| Database           | `~/Library/Application Support/com.muesli.app/muesli.db`     |
| Settings           | `~/Library/Application Support/com.muesli.app/settings.json` |
| Meetings and audio | `~/Library/Application Support/com.muesli.app/meetings/`     |
| Speech models      | `~/Library/Application Support/com.muesli.app/models/`       |

An older install under `com.meetscribe.app` is moved into place on first launch.

## 📁 Layout

```
src/                          React UI
  components/                 Views, charts, the flow diagram, the tray panel
  hooks/                      Recording controller, async query helper, hotkeys
  lib/api.ts                  Typed wrappers for every Tauri command
  lib/analytics.ts            Chart and flow derivation, unit tested
  i18n/                       English and Spanish strings
src-tauri/src/
  audio/                      cpal microphone, ScreenCaptureKit system audio,
                              streaming resampler, WAV writer, and the recorder
  stt/                        Model catalog, sherpa-onnx engine, model installer
  menu.rs                     Native menu, tray menu, and the popover panel
  store.rs                    SQLite schema and queries
  summary.rs                  Provider prompts, SSE streaming, JSON parsing
  semantic.rs                 Local embeddings, chunking, and the usearch index
  diarize.rs                  Per-source speaker clustering
  chat.rs                     Transcript and library context for questions
  acp.rs                      ACP agent client: models, effort, prompts
  detect.rs                   Window list and meeting classification
  commands.rs                 Tauri command surface
scripts/build-icons.sh        Rebuilds every icon from the layered bundle
docs/                         README banner
```

## ⚖️ Known limits

- System audio has a backend on every desktop: ScreenCaptureKit on macOS,
  the audio-session loopback on Windows, and a PulseAudio monitor source on
  Linux. PipeWire answers the same protocol through pipewire-pulse. Linux
  needs a running sound server; without one the microphone records alone.
- The Windows and Linux builds are type-checked for their targets, not run on
  hardware. Record a meeting on those platforms before you trust them.
- Diarization clusters the microphone and the system audio separately. Two people
  talking at once inside one source can share a label, and a line that mixes both
  takes the voice covering most of it.
- The live transcript is a preview with one window of slack. When the model falls
  behind, the preview skips ahead and marks the skipped seconds. The final
  transcript, produced after the meeting, stays the reference.
- The calendar reads 30 days, shows attendees, and creates, edits, and deletes
  events. Subscribed and birthday calendars report no identifier, so those rows
  stay read-only. Inviting people needs the system calendar, not this app.
- Tags nest to any depth and refuse a cycle. Deleting a tag keeps its meetings and
  lifts its children to the top level.
- Semantic search downloads the E5 embedding model, about 480 MB, on the first
  library question. Settings shows the download bytes, then per-meeting index
  progress; chat answers with keyword hits until the vectors are ready.
- Chat streams from every provider. An answer that arrives as one block is
  revealed in pieces, so it fills like a stream; the text itself is unchanged.
- Mermaid fences draw diagrams. Other languages, Graphviz included, render as a
  syntax-colored code block with a copy button. Only the bundled grammars get
  colors; anything else stays plain monospace.
- The share action copies Markdown, rich text, or an HTML file. No hosted link.
- No team space, cloud sync, or mobile app.

## 🤝 Contributing

Security reports go through [SECURITY.md](./SECURITY.md), not public issues.

Issues and pull requests are welcome. Run `bun run lint`, `bun run test`, and
`cargo test` before you open one.

## ⚖️ License

This project is released under the Apache-2.0 License, giving you the freedom to use, modify, and distribute the code with minimal restrictions.

For the full legal text, see the LICENSE file.

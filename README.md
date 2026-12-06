![Muesli](./docs/banner.png)

# 🥣 Muesli — Local Meeting Notes

[![macOS](https://shieldcn.dev/badge/macOS-13%2B-111111.svg?variant=branded&size=xs&logo=apple)](https://www.apple.com/macos)
[![Tauri](https://shieldcn.dev/badge/Tauri-2-24c8db.svg?variant=branded&size=xs&logo=tauri)](https://tauri.app)
[![Bun](https://shieldcn.dev/badge/Bun-1.2%2B-fbf0df.svg?variant=branded&size=xs&logo=bun)](https://bun.sh)
[![Apache-2.0](https://shieldcn.dev/badge/license-Apache--2.0-2563eb.svg?variant=branded&size=xs&logo=opensourceinitiative)](./LICENSE)

Records the microphone and the system audio, transcribes locally with
sherpa-onnx, and writes notes with Ollama. No bot joins the call, no audio
leaves the Mac, and nothing is uploaded unless you point it at a host.

## 🎯 What this is, and why you would use it

Meeting recorders usually ask you to invite a bot, upload the audio, or trust a
vendor's retention policy. Muesli does none of that:

- **No bot joins.** Audio comes from your own devices, so the app works with
  Zoom, Meet, Teams, Webex, Slack, Discord, FaceTime, and anything else that
  plays sound.
- **Nothing leaves the machine.** Speech models run in-process, the database is
  SQLite in your Application Support folder, and Ollama runs on localhost.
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
| 🧠 **Notes**         | Summary, action items, and decisions from Ollama, plus an Enhanced variant: the same meeting rewritten as a formatted document. Both variants stay side by side.                                                                                                              |
| ✍️ **Scratchpad**    | A full-width editor with a note dialog for search, pin, rename, tag, and delete.                                                                                                                                                                                              |
| ✍️ **Rich text**     | Notes render as a document, not markup. Bold, italic, lists, quotes, and links with ⌘B, ⌘I, ⌘U, and ⌘K.                                                                                                                                                                       |
| 🔍 **Library**       | SQLite storage, colored tags you can drag to reorder, search across titles and transcripts, rename, delete, and per-meeting notes.                                                                                                                                            |
| 📊 **Charts**        | Talk time per speaker, a clickable timeline that jumps to transcript text, speaking pace, and top words.                                                                                                                                                                      |
| 🕸️ **Flow**          | An interactive React Flow diagram of decisions and the actions that follow them.                                                                                                                                                                                              |
| 👥 **Speakers**      | Name the speakers once; transcript, charts, flow, and exports all use the names.                                                                                                                                                                                              |
| 💬 **Chat**          | A page of its own, with saved conversations in a dialog you can search, pin, rename, tag, or delete. Every turn has copy, edit, and retry, and a jump-to-latest control appears when you scroll up. Answers stream in, render tables, and draw diagrams that download as SVG. |
| 🤖 **Providers**     | Local Ollama or LM Studio, a custom OpenAI, Anthropic, or Gemini endpoint, or an ACP agent (OpenCode, Claude Code, Codex, omp, DeepSeek). One model popout everywhere.                                                                                                        |
| 📅 **Calendar**      | Upcoming events from macOS, and a recording started with the event title.                                                                                                                                                                                                     |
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
| OS       | macOS 13 (Ventura) or later. ScreenCaptureKit sets the floor.         |
| Rust     | 1.82 or later, through [rustup](https://rustup.rs).                   |
| Bun      | 1.2 or later, through [bun.sh](https://bun.sh).                       |
| Ollama   | Optional. Notes and chat need it; recording and transcription do not. |
| Xcode 26 | Optional. Only the macOS 26 Liquid Glass icon compile needs `actool`. |

Tauri starts its own Vite server through `beforeDevCommand`. Do not run
`bun run dev` at the same time, or the second server fails with `EADDRINUSE`.

## 🪄 First launch

A one second intro draws the mark and the name, then hands off to the app. Any
click or key skips it, and it never runs again in the same launch.

The setup wizard runs once:

1. **Welcome** explains what stays on this Mac, and asks for the interface
   language and the meeting language.
2. **Audio access** asks for Microphone and Screen Recording, one button each.
   System audio capture needs Screen Recording. The macOS prompt appears once;
   after that the button opens the right System Settings pane.
3. **Speech model** downloads the model for the meeting language and shows the
   size, the progress, and the disk usage. Settings installs the rest later.
4. **Notes** picks the provider — local Ollama or LM Studio, a custom endpoint,
   or an ACP agent — and the model, from the same popout the app uses
   everywhere. A Test button reports the answer through a toast.
5. **Calendar** turns upcoming meetings on or off and asks for access. Home
   shows an empty card with the reason when the calendar is off, so the column
   never reads as broken.
6. **Ready** repeats what the earlier steps found, and records consent.

In the sidebar, **New recording** starts a meeting, **Meetings** opens the
library, **Scratchpad** holds standalone notes, **Chat** answers across every
meeting, and **Settings** holds every remaining switch. `⌘K` opens the command
palette from anywhere.

## 🎨 Settings

Settings is a stack of cards behind a sticky category rail: General, Models,
Calendar, Templates, Backup, Appearance, and About.

- **Models** owns the speech models and every AI provider. Providers are grouped
  under Local, API, and Agent tabs; Local covers Ollama and LM Studio, API
  covers chat completions, responses, Anthropic, and Gemini, and Agent is ACP.
- Each provider keeps its own base URL, model, and API key. Ollama and LM
  Studio stay local, and an ACP agent reports its own model list.
- The model is chosen from one popout — the same one Chat and the Ask bar use —
  with a searchable list and a Thinking Effort slider. Catalogs cache for five minutes, so an agent is not relaunched on every open. There is no second picker
  inside the provider form.
- **Appearance** holds the accent palette (Sage is the default), text size, chat width (narrow by default),
  dyslexia font, high contrast, reduced motion, and the window surface: Glass
  uses the macOS material, Classic is opaque.
- **About** holds the version, an update check, the setup restart, and links to
  GitHub, LinkedIn, and Instagram.

Saves report through a toast. A failed save also keeps an inline message, so the
reason stays visible while you fix it.

## 🔐 Permissions and consent

| Permission       | Used for                                                                |
| ---------------- | ----------------------------------------------------------------------- |
| Microphone       | Your voice, labelled Speaker 1                                          |
| Screen Recording | System audio, labelled Speaker 2. Window-title detection also needs it. |

Recording laws differ by country and by app. Some regions require consent from
every participant. Muesli shows a consent reminder before the first recording
and keeps an indicator visible while it runs.

**Muesli never starts recording on its own.** Capture starts only after you
press Start. Window detection and the calendar only show suggestions, and both
need a click. Nothing is captured while the app sits idle.

If system audio still fails after granting Screen Recording, restart the app so
a new capture stream picks up the permission.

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

## 📅 Calendar

Settings > Calendar has a switch for the upcoming list on Home. Access is
read-only, and the app reads nothing before you answer the macOS prompt.

Google, Microsoft 365, Exchange, and iCloud calendars arrive through macOS
itself: add the account under System Settings > Internet Accounts and it appears
in the app. One permission, no cloud credentials in the app.

## ⌨️ Keyboard

| Keys               | Action                                              |
| ------------------ | --------------------------------------------------- |
| `⌘K`               | Command palette: sections, recent meetings, actions |
| `⌘1`               | Record                                              |
| `⌘2`               | Meetings                                            |
| `⌘3`               | Settings                                            |
| `⌘N`               | New recording                                       |
| `⌘.`               | Stop recording                                      |
| `⌘F`               | Focus the search field on Meetings                  |
| `⌘\`               | Collapse or expand the sidebar                      |
| `⌘/`               | Show the shortcut list                              |
| `J` / `K`          | Move through the list or transcript; `Enter` opens  |
| `⌘B` / `⌘I` / `⌘U` | Bold, italic, underline in a note or meeting note   |
| `⌘K` in a note     | Add a link                                          |

The sidebar, the palette, the native menu, and the tray panel all run the same
actions.

## 🖥️ Menu bar

The macOS menu bar carries App, File, Edit, View, Window, and Help. Every item
runs the same action as the palette and the keyboard.

A tray icon stays after the window closes:

- **Left click** opens the popover panel: live status and elapsed time, a start
  or stop button, the three most recent meetings, and the palette and settings
  commands.
- **Right click** opens the native menu: open the app, start or stop a recording,
  open Settings, quit.
- **Closing the window** hides it. The tray or the Dock brings it back.

The panel is a real window, so it carries state a native menu cannot: a running
timer, mic level, and recent meetings. It closes on Escape and when it loses
focus, and it clamps itself to the monitor work area, opening above the tray icon
when there is no room below.

Windows and Linux build from the same code. Tauri draws the menu inside the
window there, and the tray panel needs the `linux-ksni` feature on Linux for
click events. That port is not built or tested yet.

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

## 🎨 Icon

The icon is one layered document, `src-tauri/icons/AppIcon.icon`: a sage paper fill, a
bowl group, and an M group, both with specular on. The mark is a narrow capital
M over a bowl, so it reads as the first letter and as the object.

macOS 26 reads the layers and renders Liquid Glass with real depth. Tauri
compiles the bundle with `actool` at build time and falls back to `icon.icns` on
macOS 13 to 15.

```bash
./scripts/build-icons.sh
```

That rebuilds the bundle, the flattened PNG, `icon.icns`, `icon.ico`, the Windows
tiles, the Android mipmaps, and the menu bar template. Each layer stays an SVG,
so no size needs hand editing. Windows and Linux take the flattened artwork
because neither reads a `.icon` bundle.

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

## 🛠️ Troubleshooting

**`EADDRINUSE` on port 1420.** Another Vite server is running. Stop it, or use
`bun tauri dev` alone, which starts its own.

**System audio is silent.** Confirm Screen Recording is on for Muesli in System
Settings > Privacy & Security, then restart the app. The permission is read when
the capture stream is created.

**Notes are empty.** Confirm Ollama runs (`ollama serve`) and the model named in
Settings exists (`ollama list`). Transcription works without it, so a meeting can
be transcribed and not yet summarized.

**A recording ended badly.** The source audio stays on disk. Open the meeting and
choose Recover to rebuild it.

**The window will not close.** That is the tray. The red button hides the
window; right click the tray icon to quit.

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
  chat.rs                     Transcript and library context for questions
  acp.rs                      ACP agent client: models, effort, prompts
  detect.rs                   Window list and meeting classification
  commands.rs                 Tauri command surface
scripts/build-icons.sh        Rebuilds every icon from the layered bundle
docs/                         README banner
```

## ⚖️ Known limits

- macOS only. Audio code sits behind `src-tauri/src/audio` for later ports.
- Speaker labels follow the audio source: Speaker 1 is the microphone, Speaker 2
  is system audio. There is no diarization inside one source.
- Audio is transcribed in 30 second chunks, so a word split across a boundary can
  be lost. The live transcript repeats that window, so it lags and cuts words;
  the final transcript stays the reference.
- The summary prompt sends at most 48,000 characters of transcript.
- The calendar is read-only and lists the next two days. Creating events and
  attendee details are out of scope.
- Tags are local and single-level. Deleting a tag leaves its meetings in the
  library.
- Chat grounds answers on keyword matches over transcripts plus recent
  summaries, not a vector index.
- Chat streams fragments as they arrive from Ollama, LM Studio, an
  OpenAI-compatible endpoint, Anthropic, Gemini, and an ACP agent. The OpenAI
  Responses API arrives as one block. An agent that answers without chunking
  also sends one fragment.
- Mermaid diagrams render from a mermaid code fence. Other diagram languages
  fall back to a code block.
- The share action copies Markdown, rich text, or an HTML file. There is no
  hosted share link, because that needs a server.
- There is no team space, cloud sync, mobile app, or Windows or Linux build in
  version 1. Everything is local to one Mac.

## 🤝 Contributing

Issues and pull requests are welcome. Run `bun run lint`, `bun run test`, and
`cargo test` before you open one.

## ⚖️ License

Apache-2.0. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE).

Redistributions must keep the NOTICE file. Modified files must carry a notice
that you changed them, as section 4 of the license requires.

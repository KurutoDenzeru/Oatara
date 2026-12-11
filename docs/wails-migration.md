# Muesli on Wails (migration branch)

Root layout per https://wails.io/guides/dev/project-structure/ and https://wails.io/quick-start/first-app/:
`main.go`, `go.mod`, `build/`, and `Taskfile.yml` at the repo root beside the frontend.
Survey of 15 mature Wails v3 projects (Tetiva, WireGuide, CatDB, VidGlyph, Seven Player, kite-desktop, and others): thirteen keep the shell at root. Two nest under `desktop/` because they also ship mobile or server targets.
Deviations from the guide: `config.yml` lives at `build/config.yml` instead of the root (the scaffold default our taskfiles and dev command already use), and the frontend source sits at root `src/` instead of `frontend/src/` (VidGlyph keeps the same shape). Output still lands in `frontend/dist/`, which the embed reads.
Issue: https://github.com/KurutoDenzeru/Muesli/issues/16

## Status

- Branch: `wails-migration`
- Shell builds and launches. Frontend embed serves the React app.
- Phase 2 started. `settings.go` and `store.go` hold real services.
- Audio ported: `wav.go`, `resample.go`, `mix.go`, `recorder.go`, mic capture via miniaudio. macOS system audio pending.
- STT ported: `registry.go`, `install.go`, `engine.go`, `live.go` on sherpa-onnx-go. GGML, market, and diarization remain.
- Summary ported: `summary.go`, `providers.go`, `effective.go`. Ollama, OpenAI, Responses, Anthropic, and Gemini clients included.
- Semantic embedder ported: `embedder.go`, `tokenizer.go`, `semantic_service.go`. ONNX Runtime downloads into the data folder. Index persists as JSON vectors.
- ACP ported: `acp.go` runs agents over stdio JSON-RPC with streamed deltas, tool traces, model and effort options, and empty-answer retry.
- MCP ported: `mcp.go` serves tools over stdio with `--mcp`. Protocol 2024-11-05, four read tools.
- Backup ported: `backup.go`, `store_backup.go`. Zip archives, Argon2id plus ChaCha20-Poly1305 encryption, folder, WebDAV, S3, and GitHub uploads.
- OS integration ported: `permissions.go`, `notifications.go`, `calendar*.go`, `detect*.go`, `menu.go`. EventKit, screen recording, window list, tray, and panel run natively on macOS.
- Command flows ported: `store_full.go`, `analytics.go`, `diarize.go`, `recipes.go`, `chat.go`, `export.go`, `commands.go`, `flows.go`, `chat_flows.go`.
- ASR market ported: `market.go`, `market_commands.go`. Hub listing filters gated and closed licenses. Downloads pause and resume per repo.
- Frontend swap done: `src/lib/api.ts` calls generated Wails bindings. Events ride the Wails runtime. Tauri packages left package.json.
- Data migration verified: `migrate.go` moves the legacy meetscribe folder and recovers unfinished recordings at startup. Tests read a copy of the real Tauri library.
- Release ready: real app icon through icons.icns and icon.ico. CI runs Go vet and tests on macOS and Linux. Release builds all three platforms through Wails.
- Cutover audit done: all 96 Tauri commands map to Go bindings. Single-instance flock, tray tooltip and template icon, macOS close-to-hide, and CSP header now match the Rust shell. Launch screenshot confirms the frontend renders under the CSP.
- GGML transcription done: whisper.cpp v1.8.4 vendored as a submodule under `third_party/whisper.cpp`, static libraries built by `build-whisper.sh`. Market `.bin` models resolve and transcribe.
- Cutover done: the release workflow builds and packages macOS, Windows, and Linux. `src-tauri/` is deleted. Windows and Linux system-audio capture remains unverified on hardware.
- System audio verified on macOS: SCStream delivered 202 mono chunks (193,920 samples at 48 kHz) in 4 seconds. A system-only recorder pass wrote system.wav and mixed.wav with zero warnings.

## Run

```sh
# from repo root: build the React frontend first
bun run build

# copy the build into the embed path (Go embed rejects symlinks)
cp -R dist apps/Muesli/frontend/dist

# build whisper.cpp libraries once, then export link paths in this shell
source apps/Muesli/build-whisper.sh

# build and run the shell
go build -C apps/Muesli -o /tmp/muesli-wails .
/tmp/muesli-wails
```

Dev mode with hot reload uses the Wails dev server:

```sh
cd apps/Muesli
source ./build-whisper.sh
wails3 dev
```

## Phases

1. Shell spike — done. Window, embed, identity.
2. Core services in Go — done. Settings, store, audio, STT (sherpa and GGML), summary, semantic, ACP, MCP, backup, and market ported. macOS system audio (ScreenCaptureKit) done and live-tested.
3. OS integration — done. Menus, tray plus panel, calendar, permissions, detection, and notifications ported. Windows and Linux calendar stay unsupported, same as Rust.
4. Frontend parity — done. Store complete. Commands bound as services. Frontend calls Wails bindings and events.
5. Data migration — done. Legacy folder moves at startup. Unfinished recordings recover in the background. Real-library tests cover store, settings, models, backup, and MCP reads.
6. Release — done. Real icon packaged. CI covers frontend plus Go on macOS and Linux. Release workflow builds macOS, Windows, and Linux through Wails with an optional signing step.
7. Cutover — done. Command surface matches 96 of 96. Setup behaviors match (single instance, tray, close-to-hide, CSP). All three release platforms build and package in CI. `src-tauri/` is deleted.

See the issue body for the full module inventory.

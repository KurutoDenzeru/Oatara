# Releases

Push a version tag to publish macOS, Windows, and Linux builds to GitHub
Releases.

```bash
git tag v0.1.0
git push origin v0.1.0
```

CircleCI runs the `release` workflow for `v*` tags. It creates the GitHub
Release once, then builds Linux and Windows in parallel. macOS is built and
uploaded locally to avoid high m4pro runner credit use.

## Release guardrails

- Enable **Auto-cancel redundant workflows** in CircleCI Project Settings > Advanced.
- Push each release tag once. Do not move or delete and recreate tags.
- If a GitHub Release already exists, `release_init` stops the pipeline before
  any Linux or Windows build starts.
- Trigger a rebuild only with `force_release=true` after checking why the
  previous run failed.
- Use `run_release=true` previews only for test builds. Do not use them for
  production assets.
- Build macOS locally with `./scripts/release-macos.sh <tag>`.

```bash
./scripts/release-macos.sh v0.1.0
```

| Platform        | Builder   | Assets                                                                         |
| --------------- | --------- | ------------------------------------------------------------------------------ |
| macOS (arm64)   | Local Mac | `Oatara-<tag>-macos-arm64.dmg`, `Oatara-<tag>-macos-arm64.zip`                 |
| Windows (amd64) | CircleCI  | `Oatara-<tag>-windows-amd64.zip`, `Oatara-<tag>-windows-amd64-installer.exe`   |
| Linux (amd64)   | CircleCI  | `Oatara-<tag>-linux-amd64.AppImage`, `.deb`, `.rpm`, `.pkg.tar.zst`, `.tar.gz` |

## ARM64 builds

Linux and Windows ARM64 builds are available through the platform tasks:

```bash
wails3 task linux:build:arm64
wails3 task windows:build:arm64
```

Linux ARM64 cross-compilation uses the Docker cross toolchain
(`wails3 task setup:docker`). Windows ARM64 uses native Go cross-compilation,
or the Docker/Zig toolchain when CGO is enabled. CircleCI release jobs
currently publish amd64 assets only.

For a Nix development shell, run `nix develop`. On Wayland sessions Oatara
selects the Wayland GDK backend when `GDK_BACKEND` is unset. Homebrew cask and
AUR PKGBUILD templates live under `packaging/`.

The macOS job signs and notarizes `oatara.app` when the Apple secrets exist.
The Windows job signs `oatara.exe` and the NSIS installer when the Windows
signing secrets exist. Linux packages stay unsigned. A rerun replaces the
existing assets.

Add a `GH_TOKEN` environment variable in CircleCI project settings. Use a
fine-grained token with `Contents: write` access to this repository.

For a preview build without publishing, trigger a pipeline on `main` with
the `run_release` pipeline parameter set to `true`. The workflow builds Linux
and Windows and stores the artifacts without touching GitHub Releases.

The release jobs cache Bun packages, Go modules, Go build output, the Wails
CLI, the Go SDK, the whisper.cpp build directory, the transcribe.cpp build
directory, and the Windows toolchain and release tools. Cache keys follow
`bun.lock`, `go.sum`, `scripts/build-whisper.sh`, and
`scripts/build-transcribe.sh`.

See `docs/release-signing.md` for signing secrets.

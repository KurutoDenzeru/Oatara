# Releases

Push a version tag to publish macOS, Windows, and Linux builds to GitHub
Releases.

```bash
git tag v0.1.0
git push origin v0.1.0
```

CircleCI runs the `release` workflow for `v*` tags. It creates the GitHub
Release once, then builds each platform in parallel.

| Platform        | Assets                                                                         |
| --------------- | ------------------------------------------------------------------------------ |
| macOS (arm64)   | `Oatara-<tag>-macos-arm64.dmg`, `Oatara-<tag>-macos-arm64.zip`                 |
| Windows (amd64) | `Oatara-<tag>-windows-amd64.zip`, `Oatara-<tag>-windows-amd64-installer.exe`   |
| Linux (amd64)   | `Oatara-<tag>-linux-amd64.AppImage`, `.deb`, `.rpm`, `.pkg.tar.zst`, `.tar.gz` |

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
the `run_release` pipeline parameter set to `true`. The workflow builds all
three platforms and stores the artifacts without touching GitHub Releases.

The release jobs cache Bun packages, Go modules, Go build output, the Wails
CLI, the Go SDK, and the whisper.cpp build directory. Cache keys follow
`bun.lock`, `go.sum`, and the whisper build script and CMake files.

See `docs/release-signing.md` for signing secrets.

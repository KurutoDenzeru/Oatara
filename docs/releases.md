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
| macOS (arm64)   | `Oatara-<tag>-macos-arm64.zip`                                                 |
| Windows (amd64) | `Oatara-<tag>-windows-amd64.zip`, `Oatara-<tag>-windows-amd64-installer.exe`   |
| Linux (amd64)   | `Oatara-<tag>-linux-amd64.AppImage`, `.deb`, `.rpm`, `.pkg.tar.zst`, `.tar.gz` |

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

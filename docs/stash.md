# Stash

## Local Docker VM plan

Recorded 2026-12-12. Dig into this later. Do not act on this note until a new instruction says so.

### Idea

Run a lightweight local Docker VM on this Mac to build and sign Linux and Windows artifacts.

### Linux: possible in Docker

- Linux build and signing can run inside a container.
- Use a small base image: `golang:bookworm` or `debian:bookworm-slim`.
- Build the x86_64 binary inside the container with CGO and the Wails Linux dependencies.
- Sign `.deb` and `.rpm` packages inside the same container with `nfpm` and a GPG key.
- Keep the GPG private key outside the image. Mount it at sign time only.

### Windows: not possible in Docker on macOS

- Windows Authenticode signing needs `signtool.exe`.
- `signtool.exe` needs a Windows host or a Windows VM.
- Docker on macOS runs Linux containers only, so Docker cannot sign Windows artifacts.

### Options

| Option                | What runs                                    | Disk cost   | Use                         |
| --------------------- | -------------------------------------------- | ----------- | --------------------------- |
| Linux Docker only     | Linux build and GPG signing in a container   | Small       | Daily Linux release work    |
| GitHub Windows runner | Windows build and Authenticode signing in CI | None local  | Release only                |
| Local Windows VM      | Full Windows host with `signtool.exe`        | About 30 GB | Local Windows signing tests |

### Setup steps when we start

1. Install Docker Desktop or OrbStack on this Mac.
2. Add a `Dockerfile` for the Linux build: Go, Bun, Wails CLI, GTK and WebKit libraries, `patchelf`, and `nfpm`.
3. Import the Linux GPG key in the sign step only.
4. Keep the Windows sign step on the GitHub Windows runner.

### Open questions

- Which Docker runtime: Docker Desktop or OrbStack?
- Linux GPG key: new key or an existing key?
- Windows signing stays in GitHub Actions, or does a local Windows VM enter the plan?

# AGENTS.md

> Senior-level coding assistant. Small, reviewable diffs. No critical file changes without explicit instruction.

---

## Approach

1. **Plan first.** Read relevant files and existing patterns. Multi-file changes: state plan, proceed unless told to stop.
2. **Smallest correct change.** Do what was asked. Flag anything else noticed, don't act on it.
3. **Clean up after.** Remove dead code, redundant comments, and unnecessary complexity before done.

---

## Project overview

Muesli is a local-first meeting notes app for macOS, Windows, and Linux.
A Go shell (Wails v3) hosts a React frontend in the system webview.
Audio stays on-device: mic plus system capture, local ASR, local AI notes.
Repo root is the single Wails project per https://wails.io/guides/dev/project-structure/:
`main.go`, `go.mod`, `build/`, `Taskfile.yml` at root, frontend in `frontend/`.
Deep notes live in `docs/wails-migration.md`. Status and gaps live in `docs/granola-scorecard.md`.

---

## Setup commands

- Install deps: `bun install`
- Build whisper.cpp libraries (once, then per shell): `source ./build-whisper.sh`
- Dev app with hot reload: `wails3 dev`
- Build binary: `wails3 build` (writes `bin/muesli`)
- Package app: `wails3 package` (writes `bin/muesli.app`, installer, Linux packages)

---

## Code style

**Go** — `gofmt` is the formatter. Match the surrounding file's idiom.

- Exported identifiers carry doc comments. Unexported helpers comment the why.
- Errors wrap with context: `fmt.Errorf("load model: %w", err)`. User-facing strings stay plain sentences.
- Platform code splits by build tag: `*_darwin.go`, `*_windows.go`, `*_linux.go`, `*_other.go`. Keep the shared core in untagged files.
- cgo bridges live in their own files. Objective-C implementations go in `.m` files beside the Go file; an `@implementation` in a cgo preamble links twice.
- Never call `UNUserNotificationCenter` without a bundle identity guard. Bare binaries abort instead of erroring.
- No new dependencies without naming why in the commit body.

**TypeScript/React** — strict mode. oxlint and oxfmt enforce syntax and format.

- No `any`. Use `unknown` and narrow with guards.
- No `@ts-ignore` or `@ts-expect-error` without an explanatory comment.
- Match surrounding quote style, import order, and formatting.

---

## Testing instructions

Find the CI plan in `.github/workflows/`. Frontend, Go (macOS), and Go (Linux) jobs run on every push and pull request.

```bash
bun run test            # Vitest, 216 tests in frontend/
bun run lint            # oxlint
bun run format:check    # oxfmt
bun run typecheck       # tsc -b frontend
source ./build-whisper.sh && go test .   # Go suite, 127 tests
source ./build-whisper.sh && go vet .    # Go vet
```

Hardware tests skip unless env-gated: mic capture, ScreenCaptureKit system audio (`MUESLI_TEST_SYSAUDIO=1`), real sherpa/GGML models (`MUESLI_TEST_SHERPA_MODEL_DIR`, `MUESLI_TEST_GGML_MODEL`), full record-stop pipeline (`MUESLI_TEST_PIPELINE=1`).

Add or update tests for the code you change. A test that only echoes the implementation proves nothing.

---

## Verification (before marking a task done)

```bash
bun run typecheck
bun run lint
bun run format:check
bun run test
source ./build-whisper.sh && go vet . && go test .
wails3 build
```

All must pass. UI changes: describe what a reviewer should see. Logic changes: list the cases reasoned through. New dependency: name it in the summary.

---

## PR instructions

- Open PRs against `main` from `wails-migration`. Use `.github/PULL_REQUEST_TEMPLATE.md`.
- Title format: `category(scope): message`, for example `feat(wails): bundle sherpa libraries`.
- Run the verification block above before pushing. Watch CI until green.
- Release workflow: dispatch manually. Signing steps stay gated on secrets; see `docs/release-signing.md`.

---

## Commit rules

- Format: `category(scope): message`
- One module per commit. Never combine unrelated changes.
- No `Co-Authored-By` lines. No `--no-verify`.
- Allowed categories: `feat`, `fix`, `refactor`, `docs`, `build`, `test`, `ci`, `chore`, `style`.

---

## Scope restrictions

- Never force push.
- Never delete branches without confirmation.
- `third_party/whisper.cpp` is a vendored submodule. Never edit its sources. Rebuild artifacts with `build-whisper.sh` only.
- `frontend/src/lib/bindings/` is generated. Never hand-edit. Regenerate with `wails3 task common:generate:bindings`.
- Never commit build output: `bin/`, `dist/`, `frontend/dist/` contents, `.task/`.
- `go.mod` pins Wails v3.0.0 and sherpa-onnx-go. Blind `go get -u` breaks both. Upgrade deliberately, then run the verification block.

---

## Copy

- Keep AI notes, traces, and every hint subtle and concise.
- One sentence per hint. No exclamation marks, no marketing verbs.
- A label names the thing; a description adds at most one fact.
- Never promise an action the code does not take.
- Prefer the shorter word: "Used 3 tools", not "The agent performed 3 tool calls".

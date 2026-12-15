# Contributing

When contributing to this repository, please first discuss the change you
wish to make via issue, email, or any other method with the owners of this
repository before making a change.

Everyone taking part is expected to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Development

1. Fork this repository.

You can fork this repo by clicking the fork button in the top right corner
of this page.

2. Clone the repository.

```bash
git clone https://github.com/KurutoDenzeru/Oatara.git
cd Oatara
```

3. Install dependencies using Bun.

```bash
bun install
```

4. Build the whisper.cpp libraries, once per shell session.

```bash
source ./scripts/build-whisper.sh
```

5. Start the development app with hot reload.

```bash
wails3 dev
```

## Commit Convention

Before you create a Pull Request, please check whether your commits comply
with the commit conventions used in this repository.

When you create a commit we kindly ask you to follow the convention
`category(scope): message` in your commit message while using one of the
following categories:

- `feat`: all changes that introduce completely new code or new features
- `fix`: changes that fix a bug (ideally you will additionally reference an
  issue if present)
- `refactor`: any code related change that is not a fix nor a feature
- `docs`: changing existing or creating new documentation (i.e. README)
- `build`: all changes regarding the build of the software, changes to
  dependencies or the addition of new dependencies
- `test`: all changes regarding tests (adding new tests or changing existing
  ones)
- `ci`: all changes regarding the configuration of continuous integration
  (i.e. GitHub Actions, CI system)
- `chore`: all changes to the repository that do not fit into any of the
  above categories
- `style`: changes that do not affect the meaning of the code (formatting,
  UI polish)

  e.g. `feat(wails): bundle sherpa libraries`

Keep one module per commit. Never combine unrelated changes. Never add a
`Co-Authored-By` line. Never use `--no-verify`.

If you are interested in the detailed specification you can visit
https://www.conventionalcommits.org/ or check out the
[Angular Commit Message Guidelines](https://github.com/angular/angular/blob/22b96b9/CONTRIBUTING.md#-commit-message-guidelines).

## Pull Requests

- Open pull requests against `main` from the `wails-migration` branch.
- Use the pull request template in `.github/PULL_REQUEST_TEMPLATE.md`.
- Title format: `category(scope): message`.
- Small, reviewable diffs win over sweeping rewrites.
- Never force push. Never delete branches without confirmation.
- `frontend/src/lib/bindings/` is generated. Never hand-edit it.
- `third_party/whisper.cpp` is a vendored submodule. Never edit its sources.

## Testing

Run the full verification block before you push:

```bash
bun run typecheck
bun run lint
bun run format:check
bun run test
source ./scripts/build-whisper.sh && go vet . && go test .
wails3 build
```

Please ensure that the tests are passing when submitting a pull request.
If you're adding new components or features, creating tests would be
appreciated. Watch CI until the run turns green.

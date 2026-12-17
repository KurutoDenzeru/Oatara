# Releases

Push a version tag to publish a macOS build to GitHub Releases.

```bash
git tag v0.1.0
git push origin v0.1.0
```

CircleCI runs the `release` workflow for `v*` tags. It builds
`bin/oatara.app` and signs and notarizes the app when the Apple secrets
exist. It zips the app to `bin/Oatara-<tag>.zip` and creates a GitHub
Release with generated notes. A rerun replaces the existing asset.

Add a `GH_TOKEN` environment variable in CircleCI project settings. Use a
fine-grained token with `Contents: write` access to this repository.

For a preview build without publishing, trigger a pipeline on `main` with
the `run_release` pipeline parameter set to `true`.

See `docs/release-signing.md` for signing secrets.

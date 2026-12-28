# Release signing

Push a `v*` tag to run the release workflow. Signing runs when `sign` is true
and the environment variables below exist in CircleCI project settings.
`sign` defaults to true. Set it to false to publish unsigned artifacts.
Without the variables, jobs build and upload unsigned artifacts exactly as
before.

## CircleCI project setup

Connect the GitHub repository to the CircleCI project. Add the variables below
under **Project Settings → Environment Variables**. The workflow does not store
these values in the repository.

| Variable                      | Required             | Value                                                               |
| ----------------------------- | -------------------- | ------------------------------------------------------------------- |
| `GH_TOKEN`                    | Yes for tag releases | Fine-grained GitHub token with `Contents: write` on this repository |
| `GITHUB_TOKEN`                | Alternative          | Used when `GH_TOKEN` is not set                                     |
| `APPLE_CERTIFICATE_P12`       | Optional             | macOS Developer ID certificate, base64-encoded PKCS#12              |
| `APPLE_CERTIFICATE_PASSWORD`  | Optional             | Password for the macOS certificate                                  |
| `APPLE_ID`                    | Optional             | Apple ID email for notarization                                     |
| `APPLE_APP_SPECIFIC_PASSWORD` | Optional             | App-specific password for notarization                              |
| `APPLE_TEAM_ID`               | Optional             | Apple Developer team ID                                             |
| `WINDOWS_PFX_BASE64`          | Optional             | Windows code-signing certificate, base64-encoded                    |
| `WINDOWS_PFX_PASSWORD`        | Optional             | Password for the Windows certificate                                |

`GH_TOKEN` is used by `release_init` to create the GitHub Release and by each
platform job to upload its assets. Without it, tag releases stop before upload.

## Pipeline parameters

- `run_release=true` builds all platforms without publishing a GitHub Release.
- `sign=false` skips macOS notarization and Windows Authenticode signing.
- A `v*` tag runs the full release workflow and publishes assets.

## Current release targets

| Platform | Target |
| -------- | ------ |
| macOS    | arm64  |
| Windows  | amd64  |
| Linux    | amd64  |

Windows and Linux ARM64 build tasks exist locally, but CircleCI release jobs
currently publish amd64 assets only.

## Unsigned personal builds

For a personal project, set only `GH_TOKEN`. Leave all `APPLE_*` and
`WINDOWS_*` variables unset. The signing steps detect the missing variables
and skip themselves; CI still builds and uploads unsigned artifacts.

- **macOS:** users may need to right-click the app and choose **Open**, or run
  `xattr -dr com.apple.quarantine /Applications/Oatara.app` after moving it.
  No Apple Developer account or notarization is required.
- **Windows:** SmartScreen may show **Windows protected your PC**. Users choose
  **More info → Run anyway**. No code-signing certificate is required.
- **Linux:** no signing variables are needed. Packages are unsigned.

## Creating `GH_TOKEN`

1. Open GitHub → **Settings → Developer settings → Personal access tokens →
   Fine-grained tokens**.
2. Set **Resource owner** to the account that owns the Oatara repository.
3. Set **Repository access** to **Only select repositories** and choose
   `Oatara`.
4. Under **Permissions → Repository permissions**, set **Contents** to
   **Read and write**. Leave **Metadata** at **Read-only**.
5. Generate the token and copy it once.
6. In CircleCI, open the project → **Project Settings → Environment Variables**
   and add `GH_TOKEN` with that value.

A classic token with `repo` scope also works. `GH_TOKEN` is only needed for
tag releases; a `run_release=true` dry run without a tag skips GitHub uploads.

## macOS secrets

| Secret                        | Value                                                         |
| ----------------------------- | ------------------------------------------------------------- |
| `APPLE_CERTIFICATE_P12`       | Developer ID Application certificate, PKCS#12, base64-encoded |
| `APPLE_CERTIFICATE_PASSWORD`  | Password for that .p12 file                                   |
| `APPLE_ID`                    | Apple ID email for notarization                               |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password for `notarytool`                        |
| `APPLE_TEAM_ID`               | Apple Developer team ID (10 characters)                       |

Create the certificate: Xcode → Settings → Accounts → Manage
Certificates → + → Developer ID Application. Export it as .p12 from
Keychain Access, then encode: `base64 -i cert.p12 | pbcopy`.

The workflow imports the certificate into a temporary keychain, signs
`bin/oatara.app` with the hardened runtime, submits the zip to
`notarytool`, and staples the ticket. Without these variables, macOS builds
remain unsigned and Gatekeeper requires the manual approval above.

## Windows secrets

| Secret                 | Value                                           |
| ---------------------- | ----------------------------------------------- |
| `WINDOWS_PFX_BASE64`   | Code-signing certificate (.pfx), base64-encoded |
| `WINDOWS_PFX_PASSWORD` | Password for that .pfx file                     |

Add these environment variables in CircleCI project settings. The workflow
decodes the .pfx and runs `signtool` (SHA-256, DigiCert timestamp) over
`oatara.exe` and the NSIS installer. Without them, the build stays unsigned
and users may need to bypass SmartScreen.

Azure Trusted Signing works too, but needs a different step shape. Add it
when the account exists.

## Linux

Linux release builds target x86_64 Ubuntu only.

No signing variables are needed. `.deb` and `.rpm` packages ship unsigned. Add
GPG package signing only if distribution channels require it. Linux users need
GTK4 and WebKitGTK 6.0; the release assets include the AppImage, `.deb`, `.rpm`,
`.pkg.tar.zst`, and a `.tar.gz` with the app, `transcribe-cli`, and shared
libraries.

Windows and Linux signing needs a Windows or Linux runner.
macOS cannot run `signtool` for Authenticode, and macOS cannot
sign `.deb` or `.rpm` packages with the channels' expected keys.
Cross-compile from macOS for testing only.

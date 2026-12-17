# Release signing

Push a `v*` tag to run the release workflow. Signing runs when `sign` is true
and the environment variables below exist in CircleCI project settings.
`sign` defaults to true. Set it to false to publish unsigned artifacts.
Without the variables, jobs build and upload unsigned artifacts exactly as
before.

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
`notarytool`, and staples the ticket.

## Windows secrets

| Secret                 | Value                                           |
| ---------------------- | ----------------------------------------------- |
| `WINDOWS_PFX_BASE64`   | Code-signing certificate (.pfx), base64-encoded |
| `WINDOWS_PFX_PASSWORD` | Password for that .pfx file                     |

Add these environment variables in CircleCI project settings. The workflow
decodes the .pfx and runs `signtool` (SHA-256, DigiCert timestamp) over
`oatara.exe` and the NSIS installer.

Azure Trusted Signing works too, but needs a different step shape. Add it
when the account exists.

## Linux

Linux release builds target x86_64 Ubuntu only.

No signing step. `.deb` and `.rpm` packages ship unsigned. Add GPG
package signing only if distribution channels require it.

Windows and Linux signing needs a Windows or Linux runner.
macOS cannot run `signtool` for Authenticode, and macOS cannot
sign `.deb` or `.rpm` packages with the channels' expected keys.
Cross-compile from macOS for testing only.

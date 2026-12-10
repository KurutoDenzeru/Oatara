# Muesli vs Granola scorecard

Verdict: core parity is strong. Ecosystem parity lags.

| Section                | Score | Lacking                                   | Improve                                   |
| ---------------------- | ----- | ----------------------------------------- | ----------------------------------------- |
| Capture                | 8/10  | No phone capture for in-person talk       | Mobile companion client                   |
| Transcription          | 7/10  | No voice ID; hard-audio accuracy ceiling  | Voice ID with consent                     |
| Chat memory            | 8/10  | Single-device memory                      | Encrypted sync of chat index              |
| Library                | 8/10  | No shared folders or comments             | Shared folders with roles                 |
| Share/integrations     | 3/10  | No Slack, Notion, Linear, CRM pushes      | Native Slack, Notion, Linear connectors   |
| Sync/platforms         | 4/10  | No mobile, web, or cloud sync             | Optional encrypted sync; web library view |
| Language/accessibility | 10/10 | Native review pending for new locales     | Review per docs/locale-review.md          |
| Polish                 | 9/10  | Signing secrets absent                    | Add secrets; run signed build             |

- Core loop average: 8/10.
- Full average: 7.8/10. Granola = 10 baseline.
- Priority order: locale review first. Sync backend second. Voice ID third.

## What each section needs

- **Capture:** Audio capture already matches Granola on desktop.
  System audio runs on macOS today. Windows and Linux on-hardware checks pending.
  Gap: no phone app for in-person talk.
  Fix: mobile companion client with background audio limits per OS.
- **Transcription:** Local sherpa-onnx and GGML whisper.cpp models run fully offline.
  Gap: accuracy ceiling on hard audio; no voice identity across meetings.
  Fix: optional voice ID behind explicit consent.
- **Chat memory:** Ask across meetings works well on one device.
  Gap: memory stops at this Mac.
  Fix: encrypted sync of the chat index; server stores ciphertext only.
- **Library:** Folders, tags, search, and filters work well.
  Gap: no shared folders or comments for teams.
  Fix: shared folders with roles, built on the sync backend.
- **Share/integrations:** Export and backup exist. Pushes do not.
  Gap: no Slack, Notion, Linear, or CRM destination.
  Fix: native connectors with OAuth and local token storage.
- **Sync/platforms:** Desktop covers three operating systems.
  Gap: no mobile app, web app, or cloud sync exists.
  Fix: optional encrypted sync; web library view second.
- **Language/accessibility:** 22 UI languages with RTL support ship.
  Gap: native-speaker review pending for new locales. Structural audit passed 2026-12-11.
  Fix: native review pass per locale. Checklist: docs/locale-review.md.
- **Polish:** Release builds verified green on macOS, Windows, and Linux.
  Packages are self-contained: 63 MB macOS bundle, 53 MB Windows install, 62 MB Linux install.
  A signed release path exists behind repository secrets.
  Gap: certificate secrets absent in the repository.
  Fix: add secrets; run a signed build. See docs/release-signing.md.

## Difficulty ranking

Hardest work clusters around cloud services. Easiest work stays local.

- **1. Signing secrets — Easy.** Technical path shipped (gated workflow). Blocked on certificates, not code.
- **2. Windows/Linux on-hardware checks — Easy.** One recording per OS. Builds already pass in CI.
- **3. Native-speaker locale review — Easy-medium.** Twenty-two locales ship. Review pass per docs/locale-review.md.
- **4. Share links/integrations — Hard.** OAuth, token storage, and vendor API churn per connector.
- **5. Voice ID — Hard.** Needs research and consent design. Diarization labels speakers per meeting today.
- **6. Sync/platforms — Very hard.** Needs backend, auth, encryption, conflict rules, and mobile clients.
- **7. Shared folders — Very hard.** Depends on sync backend first, plus roles and comments.
- **8. Mobile capture — Hard.** Depends on sync; background audio rules differ per OS.

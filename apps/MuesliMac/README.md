# Muesli — the macOS shell

The macOS app is a `react-native-macos` shell. The native half lives in
`modules/muesli-core`, the screens in `src/screens`, and the typed wrappers
for every native module in `src/native`.

## Getting started

The sherpa-onnx build the shell links is vendored first, because CocoaPods
needs it when it resolves the pod:

```bash
cd ../..
bash scripts/fetch-sherpa.sh
cd apps/MuesliMac/macos && pod install && cd ../..
```

Then start Metro and run the app:

```bash
npm start          # Metro
npx react-native run-macos
```

The app reads the same database the old app wrote, so the meetings, notes, and
settings are already there.

## The native module

| File                    | What it does                                             |
| ----------------------- | -------------------------------------------------------- |
| `MuesliCore.swift`      | Permissions, input devices, capture, mixing              |
| `MuesliRecorder.swift`  | The microphone capture and the mix                       |
| `MuesliStore.swift`     | The SQLite store                                         |
| `MuesliSettings.swift`  | settings.json                                            |
| `MuesliTranscriber.mm`  | sherpa-onnx transcription, diarization, the live preview |
| `SpeakerTimeline.swift` | Which source carried the speech                          |
| `MuesliCalendar.swift`  | EventKit                                                 |
| `MuesliModels.swift`    | The speech model downloads                               |
| `MuesliBackup.swift`    | The backup archive and its uploads                       |
| `MuesliDetect.swift`    | The meeting detection                                    |
| `MuesliAudio.swift`     | The recording playback                                   |
| `MuesliApp.swift`       | The version, links, and the save panels                  |
| `MuesliLive`            | The live transcript loop, in `MuesliTranscriber.mm`      |

The checks under `modules/muesli-core/tests` run on the command line through
`bash scripts/check-native.sh`.

## The screens

`App.tsx` holds the sidebar and the six screens: home, record, meetings,
notes, chat, and settings.

#!/bin/bash
# Runs the native checks of the macOS shell: the audio mixer and the speaker
# diarization. Both need the vendored sherpa-onnx build, so run
# scripts/fetch-sherpa.sh first.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODULE="$ROOT/apps/MuesliMac/modules/muesli-core"
MODELS="$HOME/Library/Application Support/com.muesli.app/models/diarization"
BUILD="$(mktemp -d)"
trap 'rm -rf "$BUILD"' EXIT

echo "Checking the audio mixer"
swiftc -o "$BUILD/mixer" \
  "$MODULE/macos/WavWriter.swift" \
  "$MODULE/macos/MuesliRecorder.swift" \
  "$MODULE/tests/main.swift"
"$BUILD/mixer"

echo "Checking the speaker diarization"
if [ ! -f "$MODELS/segmentation.onnx" ] || [ ! -f "$MODELS/embedding.onnx" ]; then
  echo "The speaker models are missing. Install them from the app first." >&2
  exit 1
fi
clang -o "$BUILD/diarize" \
  "$MODULE/tests/diarize_check.c" \
  -I"$MODULE/third_party/include" \
  "$MODULE"/third_party/lib/*.a \
  -lc++ -framework CoreFoundation -framework Foundation
SAMPLE="$BUILD/two-speakers.wav"
curl -sL -o "$SAMPLE" \
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/2-two-speakers-en.wav"
"$BUILD/diarize" "$SAMPLE" "$MODELS/segmentation.onnx" "$MODELS/embedding.onnx"

echo "Checking the backup archive"
swiftc -o "$BUILD/backup" "$MODULE/tests/backup_check.swift"
"$BUILD/backup"

echo "Checking the audio playback"
swiftc -o "$BUILD/audio" "$MODULE/tests/audio_check.swift"
"$BUILD/audio"

echo "Checking the transcript search"
if [ -f "$HOME/Library/Application Support/com.muesli.app/muesli.db" ]; then
  swiftc -o "$BUILD/search" "$MODULE/tests/search_check.swift"
  "$BUILD/search"
else
  echo "No library yet, so the search check is skipped."
fi

echo "Checking the live preview"
MODELS_DIR="$HOME/Library/Application Support/com.muesli.app/models/whisper-small"
if [ ! -f "$MODELS_DIR/small-encoder.int8.onnx" ]; then
  echo "The speech model is missing. Install it from the app first." >&2
  exit 1
fi
clang -o "$BUILD/live" \
  "$MODULE/tests/live_check.c" \
  -I"$MODULE/third_party/include" \
  "$MODULE"/third_party/lib/*.a \
  -lc++ -framework CoreFoundation -framework Foundation
"$BUILD/live" "$SAMPLE" \
  "$MODELS_DIR/small-encoder.int8.onnx" \
  "$MODELS_DIR/small-decoder.int8.onnx" \
  "$MODELS_DIR/small-tokens.txt"

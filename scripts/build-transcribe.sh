#!/usr/bin/env bash
# Builds the native transcribe-cli used by GGUF models so GGUF no longer
# needs Python. Reuses an existing build unless OATARA_REBUILD_TRANSCRIBE=1.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="${TRANSCRIBE_CPP_DIR:-$ROOT/third_party/transcribe.cpp}"
BUILD="$SRC/build"
EXE="transcribe-cli"
if [[ "${OS:-}" == "Windows_NT" || "$(uname -s 2>/dev/null || true)" == MINGW* || "$(uname -s 2>/dev/null || true)" == MSYS* ]]; then
  EXE="transcribe-cli.exe"
fi
BIN="$BUILD/bin/$EXE"
DEST="$ROOT/bin/$EXE"

if [[ ! -d "$SRC/.git" ]]; then
  mkdir -p "$(dirname "$SRC")"
  git clone --depth 1 https://github.com/anomalyco/transcribe.cpp "$SRC"
fi

if [[ ! -x "$BIN" || "${OATARA_REBUILD_TRANSCRIBE:-0}" == "1" ]]; then
  cmake -S "$SRC" -B "$BUILD" \
    -DTRANSCRIBE_BUILD_TESTS=OFF \
    -DTRANSCRIBE_BUILD_EXAMPLES=ON \
    -DCMAKE_BUILD_TYPE=Release
  cmake --build "$BUILD" --target transcribe-cli -j "${JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)}"
fi

mkdir -p "$ROOT/bin"
cp -f "$BIN" "$DEST"
chmod +x "$DEST"
echo "transcribe-cli ready: $DEST"

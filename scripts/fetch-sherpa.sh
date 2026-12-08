#!/bin/bash
# Vendors sherpa-onnx headers and static libraries into the RN macOS module.
# The build output is large, so it stays out of git and this script recreates it.
# Run it before `pod install` in apps/MuesliMac/macos.
set -euo pipefail

VERSION="${SHERPA_VERSION:-2.0.3}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="$ROOT/apps/MuesliMac/modules/muesli-core/third_party"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [ -f "$TARGET/lib/libsherpa-onnx-c-api.a" ] && [ -f "$TARGET/include/sherpa-onnx/c-api/c-api.h" ]; then
  echo "sherpa-onnx $VERSION already vendored in $TARGET"
  exit 0
fi

BASE="https://github.com/k2-fsa/sherpa-onnx/releases/download/v$VERSION"
# The universal build covers both architectures, so a Release build links on
# Intel Macs as well as Apple Silicon.
echo "Downloading sherpa-onnx $VERSION"
curl -fL --progress-bar -o "$TMP/shared.tar.bz2" \
  "$BASE/sherpa-onnx-v$VERSION-osx-universal2-shared.tar.bz2"
curl -fL --progress-bar -o "$TMP/static.tar.bz2" \
  "$BASE/sherpa-onnx-v$VERSION-osx-universal2-static-no-tts-lib.tar.bz2"

mkdir -p "$TMP/shared" "$TMP/static" "$TARGET/lib" "$TARGET/include"
tar -xjf "$TMP/shared.tar.bz2" -C "$TMP/shared"
tar -xjf "$TMP/static.tar.bz2" -C "$TMP/static"

cp -R "$TMP/shared/sherpa-onnx-v$VERSION-osx-universal2-shared/include/sherpa-onnx" \
  "$TARGET/include/"
cp "$TMP/static/sherpa-onnx-v$VERSION-osx-universal2-static-no-tts-lib/lib/"*.a \
  "$TARGET/lib/"

du -sh "$TARGET"

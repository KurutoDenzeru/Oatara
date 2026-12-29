#!/usr/bin/env bash
# Builds and uploads the macOS release assets locally. CircleCI skips macOS
# by default because m4pro runners consume the most credits.
set -euo pipefail

TAG="${1:-}"
if [[ ! "$TAG" =~ ^v ]]; then
  echo "Usage: scripts/release-macos.sh <vX.Y.Z>"
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

wails3 task darwin:package

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp -R bin/oatara.app "$STAGE/Oatara.app"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "Oatara" -srcfolder "$STAGE" -ov -format UDZO \
  "bin/Oatara-${TAG}-macos-arm64.dmg"
ditto -c -k --keepParent bin/oatara.app \
  "bin/Oatara-${TAG}-macos-arm64.zip"

gh release view "$TAG" --repo KurutoDenzeru/Oatara >/dev/null 2>&1 ||
  gh release create "$TAG" --repo KurutoDenzeru/Oatara \
    --title "Oatara $TAG" --generate-notes

gh release upload "$TAG" \
  "bin/Oatara-${TAG}-macos-arm64.dmg" \
  "bin/Oatara-${TAG}-macos-arm64.zip" \
  --repo KurutoDenzeru/Oatara \
  --clobber

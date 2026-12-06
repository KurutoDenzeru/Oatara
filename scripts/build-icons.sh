#!/usr/bin/env bash
# Rebuild every app icon from the three SVG layers in AppIcon.icon/Assets.
#
# macOS 26 reads the layered AppIcon.icon bundle directly, so Liquid Glass gets
# real layers and specular highlights. Every other target gets one flattened
# 1024 px PNG exported through actool, which keeps all platforms on one artwork.
#
# Needs Xcode 26 or later for actool. Run from the repo root.
set -euo pipefail

cd "$(dirname "$0")/.."
root="src-tauri/icons"
bundle="$root/AppIcon.icon"

command -v xcrun >/dev/null || { echo "xcrun not found; install Xcode" >&2; exit 1; }

# SVG layers to PNG, because actool only reads raster artwork in a bundle that
# is not authored in Icon Composer itself.
for svg in "$bundle"/Assets/*.svg; do
  sips -s format png -Z 1024 "$svg" --out "${svg%.svg}.png" >/dev/null
done

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
xcrun actool \
  --compile "$out" \
  --platform macosx \
  --minimum-deployment-target 26.0 \
  --app-icon AppIcon \
  --output-partial-info-plist "$out/partial.plist" \
  "$PWD/$bundle" >/dev/null

# Flattened artwork for Windows, Linux, and the web favicon.
sips -s format png -Z 1024 "$out/AppIcon.icns" --out "$root/icon.png" >/dev/null
flat="$(mktemp -t muesli-icon).png"
cp "$root/icon.png" "$flat"
cp "$out/AppIcon.icns" "$root/icon.icns"

# One command fills in every Windows size, including icon.ico and the tiles.
bunx tauri icon "$flat" -o "$root" >/dev/null
rm -f "$flat"

# The menu bar mark is a template: solid black, alpha only. macOS tints it, so
# it stays legible in light, dark, and tinted menu bars. 44 px is one square of
# a Retina menu bar; the system draws it at half that, so 22 pt of ink.
sips -s format png -Z 44 "$root/tray-template.svg" --out "$root/tray-template.png" >/dev/null

echo "icons rebuilt from $bundle"

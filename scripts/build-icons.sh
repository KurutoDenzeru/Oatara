#!/usr/bin/env bash
# Rebuild every app icon from the layered AppIcon.icon bundle in build/darwin.
#
# macOS 26 reads the layered bundle directly, so Liquid Glass gets real
# layers and specular highlights. Every other target gets one flattened
# 1024 px PNG exported through actool, which keeps all platforms on one
# artwork. The DMG file icon rebuilds from its transparent master PNG.
#
# Needs Xcode 26 or later for actool. Run from the repo root.
set -euo pipefail

cd "$(dirname "$0")/.."
bundle="build/darwin/AppIcon.icon"

command -v xcrun >/dev/null || { echo "xcrun not found; install Xcode" >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# SVG layers to PNG, because actool only reads raster artwork in a bundle
# that is not authored in Icon Composer itself.
cp -R "$bundle" "$work/AppIcon.icon"
for svg in "$work/AppIcon.icon"/Assets/*.svg; do
  sips -s format png -Z 1024 "$svg" --out "${svg%.svg}.png" >/dev/null
done

mkdir -p "$work/out"
xcrun actool \
  --compile "$work/out" \
  --platform macosx \
  --minimum-deployment-target 26.0 \
  --app-icon AppIcon \
  --output-partial-info-plist "$work/out/partial.plist" \
  "$work/AppIcon.icon"

cp "$work/out/AppIcon.icns" build/darwin/icons.icns
cp "$work/out/Assets.car" build/darwin/Assets.car

# Flattened artwork: the one master every other platform derives from.
sips -s format png -Z 1024 build/darwin/icons.icns --out build/appicon.png >/dev/null

# Windows: PNG-packed .ico at standard sizes, embedded by generate:syso.
for size in 256 128 64 48 32 24 16; do
  sips -s format png -Z "$size" build/appicon.png --out "$work/win-$size.png" >/dev/null
done
python3 - "$work" <<'PYEOF'
import struct
import sys
from pathlib import Path

work = Path(sys.argv[1])
sizes = [256, 128, 64, 48, 32, 24, 16]
images = [(work / f"win-{size}.png").read_bytes() for size in sizes]
header = struct.pack("<HHH", 0, 1, len(sizes))
entries = b""
data = b""
offset = 6 + 16 * len(sizes)
for size, image in zip(sizes, images):
    width = 0 if size == 256 else size
    entries += struct.pack("<BBBBHHII", width, width, 0, 0, 1, 32, len(image), offset)
    offset += len(image)
    data += image
Path("build/windows/icon.ico").write_bytes(header + entries + data)
PYEOF

# Linux: hicolor sizes referenced by nfpm and the AppImage generator.
sips -s format png -Z 512 build/appicon.png --out build/linux/oatara-512.png >/dev/null
sips -s format png -Z 128 build/appicon.png --out build/linux/oatara-128.png >/dev/null

# DMG file icon from its transparent master.
mkdir -p "$work/dmg.iconset"
sips -s format png -Z 16 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_16x16.png" >/dev/null
sips -s format png -Z 32 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_16x16@2x.png" >/dev/null
sips -s format png -Z 32 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_32x32.png" >/dev/null
sips -s format png -Z 64 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_32x32@2x.png" >/dev/null
sips -s format png -Z 128 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_128x128.png" >/dev/null
sips -s format png -Z 256 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_128x128@2x.png" >/dev/null
sips -s format png -Z 256 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_256x256.png" >/dev/null
sips -s format png -Z 512 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_256x256@2x.png" >/dev/null
sips -s format png -Z 512 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_512x512.png" >/dev/null
sips -s format png -Z 1024 build/darwin/dmg-file-icon.png --out "$work/dmg.iconset/icon_512x512@2x.png" >/dev/null
iconutil -c icns -o build/darwin/dmg-file-icon.icns "$work/dmg.iconset"

echo "icons rebuilt from $bundle"

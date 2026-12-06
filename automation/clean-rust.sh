#!/bin/sh
# Clean the Rust build output for Muesli.
# Runs inside the n8n container against the mounted src-tauri directory.
set -eu

ROOT="${1:-/host/src-tauri}"
case "$ROOT" in
  */src-tauri) ;;
  *)
    echo "refusing to clean $ROOT"
    exit 2
    ;;
esac

TARGET="$ROOT/target"
SIZE="absent"
if [ -d "$TARGET" ]; then
  SIZE=$(du -sh "$TARGET" | cut -f1)
fi

rm -rf "$TARGET"

printf 'target before: %s\n' "$SIZE"
printf 'target after: absent\n'
printf 'cleaned at: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')"

#!/bin/bash
# Keep Rust build output small without throwing away work needlessly.
#
# Order of attack, cheapest first:
#   1. Drop incremental caches idle for a week (regenerated on the next build).
#   2. Prune crate downloads older than a month (cargo re-fetches on demand).
#   3. Clean a project's target only when it is over the cap and cargo is idle.
#
# Usage: cargo-sweep.sh [--dry-run] [cap-gb]
set -uo pipefail

DRY=0
CAP_GB="${1:-6}"
case "${1:-}" in
  --dry-run) DRY=1; CAP_GB="${2:-6}" ;;
esac

say() { printf '%s\n' "$*"; }
run() {
  if [ "$DRY" -eq 1 ]; then
    say "  would: $*"
  else
    "$@" 2>/dev/null || true
  fi
}

size_kb() {
  du -sk "$1" 2>/dev/null | awk '{print $1}'
}

human() {
  awk -v kb="$1" 'BEGIN {
    if (kb >= 1048576) printf "%.1f GB", kb / 1048576;
    else printf "%.0f MB", kb / 1024;
  }'
}

# A build in progress must never lose its target directory.
if pgrep -x cargo >/dev/null || pgrep -x rustc >/dev/null; then
  say "cargo or rustc is running; skipping this pass"
  exit 0
fi

# df is instant; walking the home directory for du is not.
free_kb() { df -k "$HOME" | tail -1 | awk '{print $4}'; }
START_FREE=$(free_kb)

say "Rust build cache sweep$([ "$DRY" -eq 1 ] && printf ' (dry run)')"
say ""

# 1. Incremental caches beyond a week. They only speed up repeated edits.
for target in "$HOME"/Documents/Projects/*/target "$HOME"/Documents/Projects/*/src-tauri/target; do
  [ -d "$target/debug/incremental" ] || continue
  before=$(size_kb "$target/debug/incremental")
  [ "$before" -lt 262144 ] && continue
  say "$(printf '%s' "${target/#$HOME/~}") incremental: $(human "$before")"
  run find "$target/debug/incremental" -mindepth 1 -maxdepth 1 -mtime +7 -exec rm -rf {} +
done

# 2. Crate downloads. The registry index stays; tarballs are re-fetched.
for cache in "$HOME/.cargo/registry/cache" "$HOME/.cargo/registry/src"; do
  [ -d "$cache" ] || continue
  before=$(size_kb "$cache")
  [ "$before" -lt 1048576 ] && continue
  say "$(printf '%s' "${cache/#$HOME/~}"): $(human "$before")"
  if [ "${cache##*/}" = "cache" ]; then
    # Only the .crate archives are disposable.
    run find "$cache" -name '*.crate' -mtime +30 -delete
  else
    # Extracted sources older than a month; cargo unpacks them again.
    run find "$cache" -mindepth 2 -maxdepth 2 -type d -mtime +30 -exec rm -rf {} +
  fi
done

# 3. Whole targets over the cap, oldest first.
while IFS= read -r target; do
  kb=$(size_kb "$target")
  gb=$((kb / 1048576))
  [ "$gb" -lt "$CAP_GB" ] && continue
  say "$(printf '%s' "${target/#$HOME/~}"): $(human "$kb") is over ${CAP_GB} GB"
  if [ "$DRY" -eq 1 ]; then
    say "  would: rm -rf $target"
  else
    rm -rf "$target"
  fi
done <<EOF
$(for t in "$HOME"/Documents/Projects/*/target "$HOME"/Documents/Projects/*/src-tauri/target; do
  [ -d "$t" ] && printf '%s\n' "$t"
done | while read -r t; do printf '%s %s\n' "$(size_kb "$t")" "$t"; done | sort -rn | cut -d' ' -f2-)
EOF

FREED=$(( $(free_kb) - START_FREE ))
[ "$FREED" -lt 0 ] && FREED=0

say ""
say "Freed $(human "$FREED")$([ "$DRY" -eq 1 ] && printf ' (estimated)')"
say "Free space: $(df -h "$HOME" | tail -1 | awk '{print $4}')"

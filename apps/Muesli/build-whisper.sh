#!/usr/bin/env bash
# Build the whisper.cpp static libraries ggml.go links against, then export
# the paths the upstream Go bindings need. Source this file before any
# `go build`, `go test`, or `wails3 build` inside apps/Muesli:
#
#   source apps/Muesli/build-whisper.sh
#
# Safe to source repeatedly; the cmake build is incremental.
set -euo pipefail

_whisper_root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/third_party/whisper.cpp"

if [ ! -f "$_whisper_root/build_go/src/libwhisper.a" ]; then
	cmake -S "$_whisper_root" -B "$_whisper_root/build_go" \
		-DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF >/dev/null
	cmake --build "$_whisper_root/build_go" --target whisper -j >/dev/null
fi

export C_INCLUDE_PATH="$_whisper_root/include:$_whisper_root/ggml/include${C_INCLUDE_PATH:+:$C_INCLUDE_PATH}"
if [ "$(uname -s)" = "Darwin" ]; then
	export GGML_METAL_PATH_RESOURCES="${GGML_METAL_PATH_RESOURCES:-$_whisper_root}"
fi

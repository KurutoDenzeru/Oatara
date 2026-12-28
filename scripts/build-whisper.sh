#!/usr/bin/env bash
# Build the whisper.cpp static libraries ggml.go links against, then export
# the paths the upstream Go bindings need. Source this file before any
# `go build`, `go test`, or `wails3 build` from the repo root:
#
#   source ./scripts/build-whisper.sh
#
# Safe to source repeatedly; the cmake build is incremental. Under CI the
# include flags also land in `go env -w` because the wails3 Taskfile does
# not pass C_INCLUDE_PATH through to the compiler.
set -euo pipefail

# Works under bash (BASH_SOURCE) and zsh (${(%):-%x}); both safe under
# set -u, unlike a bare ${BASH_SOURCE[0]} in zsh where it aborts sourcing.
# shellcheck disable=SC2296 # zsh parameter expansion; this file is sourced under zsh too.
_script="${BASH_SOURCE:-${(%):-%x}}"
_repo_root="$(cd "$(dirname "$_script")/.." && pwd)"
_whisper_root="$_repo_root/third_party/whisper.cpp"
FIND_BIN="find"
if [ -x /usr/bin/find ]; then
	FIND_BIN="/usr/bin/find"
fi

if [ ! -f "$_whisper_root/build_go/src/libwhisper.a" ]; then
	case "$(uname -s)" in
	MINGW*|MSYS*)
		# Ninja avoids the Visual Studio generator and MinGW make package.
		cmake -S "$_whisper_root" -B "$_whisper_root/build_go" \
			-G Ninja -DGGML_OPENMP=OFF -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_EXAMPLES=OFF -DWHISPER_BUILD_TESTS=OFF >/dev/null
		;;
	*)
		cmake -S "$_whisper_root" -B "$_whisper_root/build_go" \
			-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0 -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_EXAMPLES=OFF -DWHISPER_BUILD_TESTS=OFF >/dev/null
		;;
	esac
	cmake --build "$_whisper_root/build_go" --target whisper -j >/dev/null
	# Platform generators scatter the ggml libraries (Windows puts them in
	# per-backend subdirs and drops the lib prefix, emitting ggml.a where
	# the linker wants libggml.a). Collect every archive beside libggml.a
	# under the name -lggml expects.
	"$FIND_BIN" "$_whisper_root/build_go" \( -name "libggml*.a" -o -name "ggml*.a" \) -print0 | while IFS= read -r -d '' _f; do
		_base="$(basename "$_f")"
		case "$_base" in
		lib*) _dest="$_base" ;;
		*) _dest="lib$_base" ;;
		esac
		_destpath="$_whisper_root/build_go/ggml/src/$_dest"
		if [ "$_f" != "$_destpath" ]; then
			cp -n "$_f" "$_destpath"
		fi
	done
	"$FIND_BIN" "$_whisper_root/build_go" -name "libwhisper.a" -exec cp -n {} "$_whisper_root/build_go/src/" \;
	ls "$_whisper_root/build_go/src" "$_whisper_root/build_go/ggml/src" | head -n 30
fi

case "$(uname -s)" in
MINGW*|MSYS*)
	_wroot="$(cygpath -m "$_whisper_root")"
	export C_INCLUDE_PATH="${_wroot}/include;${_wroot}/ggml/include"
	export CGO_CFLAGS="-I${_wroot}/include -I${_wroot}/ggml/include${CGO_CFLAGS:+ $CGO_CFLAGS}"
	# Task parents drop the sourced env, so persist the flags for go build.
	if command -v go >/dev/null 2>&1; then
		(unset CGO_CFLAGS; go env -w "CGO_CFLAGS=-I${_wroot}/include -I${_wroot}/ggml/include")
	fi
	;;
*)
	export C_INCLUDE_PATH="$_whisper_root/include:$_whisper_root/ggml/include${C_INCLUDE_PATH:+:$C_INCLUDE_PATH}"
	export CGO_CFLAGS="-I$_whisper_root/include -I$_whisper_root/ggml/include${CGO_CFLAGS:+ $CGO_CFLAGS}"
	# Task parents drop the sourced env, so persist the flags for go build.
	if command -v go >/dev/null 2>&1; then
		(unset CGO_CFLAGS; go env -w "CGO_CFLAGS=-I$_whisper_root/include -I$_whisper_root/ggml/include")
	fi
	;;
esac

if [ "$(uname -s)" = "Darwin" ]; then
	export GGML_METAL_PATH_RESOURCES="${GGML_METAL_PATH_RESOURCES:-$_whisper_root}"
fi

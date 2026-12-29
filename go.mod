module com.oatara.app

go 1.27.5

require (
	github.com/gen2brain/malgo v0.11.28
	github.com/gen2brain/webp v0.6.4
	github.com/ggerganov/whisper.cpp/bindings/go v0.0.0-20261211114348-c331e9ca30b5
	github.com/hajimehoshi/go-mp3 v0.3.4
	github.com/k2-fsa/sherpa-onnx-go/v2 v2.0.4
	github.com/mewkiz/flac v1.0.14
	github.com/wailsapp/wails/v3 v3.2.0
	github.com/yalue/onnxruntime_go v1.38.1
	github.com/zalando/go-keyring v0.2.9
	golang.org/x/crypto v0.62.0
	golang.org/x/sys v0.51.0
	modernc.org/sqlite v1.64.0
)

require (
	github.com/coder/websocket v1.8.17 // indirect
	github.com/danieljoos/wincred v1.2.3 // indirect
	github.com/dustin/go-humanize v1.1.0 // indirect
	github.com/ebitengine/purego v0.11.3 // indirect
	github.com/go-ole/go-ole v1.3.0 // indirect
	github.com/godbus/dbus/v5 v5.2.4 // indirect
	github.com/google/uuid v1.6.0 // indirect
	github.com/icza/bitio v1.1.0 // indirect
	github.com/k2-fsa/sherpa-onnx-go-linux/v2 v2.0.4 // indirect
	github.com/k2-fsa/sherpa-onnx-go-macos/v2 v2.0.4 // indirect
	github.com/k2-fsa/sherpa-onnx-go-windows/v2 v2.0.4 // indirect
	github.com/mattn/go-isatty v0.0.24 // indirect
	github.com/mewkiz/pkg v0.0.0-20261125230257-7bcffafe131e // indirect
	github.com/mewpkg/term v0.0.0-20241026122259-37a80af23985 // indirect
	github.com/ncruces/go-strftime v1.2.2 // indirect
	github.com/remyoudompheng/bigfft v0.0.0-20230129092748-24d4a6f8daec // indirect
	golang.org/x/term v0.49.0 // indirect
	golang.org/x/tools v0.53.0 // indirect
	modernc.org/libc v1.83.5 // indirect
	modernc.org/mathutil v1.7.1 // indirect
	modernc.org/memory v1.13.2 // indirect
)

replace github.com/ggerganov/whisper.cpp/bindings/go => ./third_party/whisper.cpp/bindings/go

replace github.com/k2-fsa/sherpa-onnx-go-macos/v2 => ./third_party/sherpa-patched/macos

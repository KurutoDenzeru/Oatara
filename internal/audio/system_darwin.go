//go:build darwin

package audio

// System audio capture on macOS through ScreenCaptureKit. Port of
// src-tauri/src/audio/system.rs: audio-only SCStream, 48 kHz stereo,
// downmixed to mono in the output handler. Screen Recording permission
// covers the capture.

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework ScreenCaptureKit -framework CoreMedia -framework CoreAudio -framework Foundation
#include <stdlib.h>

// Implemented in sysaudio_darwin.m. The handler class lives there because
// an @implementation in this preamble links twice under cgo.
const char *muesliStartCapture(void);
void muesliStopCapture(void);
*/
import "C"

import (
	"fmt"
	"sync"
	"unsafe"
)

// systemCaptureSampleRate matches the SCStreamConfiguration rate. The
// recorder resamples each stream to wavRate on the way to disk.
const systemCaptureSampleRate = 48000

var (
	sysAudioMu     sync.RWMutex
	sysAudioTx     chan<- Chunk
	sysAudioLevels *Levels
)

// goAudioCallback receives downmixed mono float32 from the SCStream output
// queue. It copies the samples and frees the C buffer.
//
//export goAudioCallback
func goAudioCallback(mono *C.float, count C.int) {
	if mono == nil || count <= 0 {
		return
	}
	samples := make([]float32, int(count))
	copy(samples, unsafe.Slice((*float32)(unsafe.Pointer(mono)), int(count)))
	C.free(unsafe.Pointer(mono))

	sysAudioMu.RLock()
	tx, levels := sysAudioTx, sysAudioLevels
	sysAudioMu.RUnlock()
	if tx == nil {
		return
	}
	if levels != nil {
		levels.Set(systemSource, RMSLevel(samples))
	}
	TrySendChunk(tx, Chunk{Source: systemSource, SampleRate: systemCaptureSampleRate, Samples: samples})
}

func startSystemCapture(tx chan<- Chunk, levels *Levels) (func(), error) {
	sysAudioMu.Lock()
	sysAudioTx = tx
	sysAudioLevels = levels
	sysAudioMu.Unlock()

	if errMsg := C.muesliStartCapture(); errMsg != nil {
		errStr := C.GoString(errMsg)
		C.free(unsafe.Pointer(errMsg))
		sysAudioMu.Lock()
		sysAudioTx = nil
		sysAudioLevels = nil
		sysAudioMu.Unlock()
		return nil, fmt.Errorf("%s", errStr)
	}

	stopped := false
	return func() {
		if stopped {
			return
		}
		stopped = true
		C.muesliStopCapture()
		sysAudioMu.Lock()
		sysAudioTx = nil
		sysAudioLevels = nil
		sysAudioMu.Unlock()
	}, nil
}

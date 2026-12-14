//go:build darwin

package audio

// System audio capture on macOS through ScreenCaptureKit: audio-only
// SCStream, 48 kHz stereo, downmixed to mono in the output handler.
// Screen Recording permission covers the capture.

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework ScreenCaptureKit -framework CoreMedia -framework CoreAudio -framework Foundation
#include <stdlib.h>

// Implemented in sysaudio_darwin.m. The handler class lives there because
// an @implementation in this preamble links twice under cgo.
const char *oataraStartCapture(void);
void oataraStopCapture(void);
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
	sysAudioLost   func(string)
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

// goSystemStreamStopped runs when ScreenCaptureKit stops the stream under
// us. The level drops to zero and the recorder hears about the loss.

//export goSystemStreamStopped
func goSystemStreamStopped(msg *C.char) {
	text := C.GoString(msg)
	C.free(unsafe.Pointer(msg))
	sysAudioMu.RLock()
	levels, lost := sysAudioLevels, sysAudioLost
	sysAudioMu.RUnlock()
	if levels != nil {
		levels.Set(systemSource, 0)
	}
	if lost != nil {
		lost(text)
	}
}

func startSystemCapture(tx chan<- Chunk, levels *Levels, lost func(string)) (func(), error) {
	sysAudioMu.Lock()
	sysAudioTx = tx
	sysAudioLevels = levels
	sysAudioLost = lost
	sysAudioMu.Unlock()

	if errMsg := C.oataraStartCapture(); errMsg != nil {
		errStr := C.GoString(errMsg)
		C.free(unsafe.Pointer(errMsg))
		sysAudioMu.Lock()
		sysAudioTx = nil
		sysAudioLevels = nil
		sysAudioLost = nil
		sysAudioMu.Unlock()
		return nil, fmt.Errorf("%s", errStr)
	}

	stopped := false
	return func() {
		if stopped {
			return
		}
		stopped = true
		C.oataraStopCapture()
		sysAudioMu.Lock()
		sysAudioTx = nil
		sysAudioLevels = nil
		sysAudioLost = nil
		sysAudioMu.Unlock()
	}, nil
}

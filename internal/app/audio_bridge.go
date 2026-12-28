package app

// Audio recorder and live-decoder types used by the app command layer.
// The implementation lives in internal/audio.

import (
	"fmt"
	"strings"
	"sync"

	"com.oatara.app/internal/audio"
)

type Recorder = audio.Recorder
type Recording = audio.Recording
type RecordingOptions = audio.RecordingOptions
type LiveSegment = audio.LiveSegment

const TargetRate = audio.TargetRateConst

// liveDecoder is the engine-neutral speech decoder used by dictation and
// live meeting preview. Each implementation owns one loaded model.
type liveDecoder interface {
	Decode(samples []float32) (string, error)
	Close()
}

type sherpaLiveDecoder struct {
	live *LiveSession
}

func (d *sherpaLiveDecoder) Decode(samples []float32) (string, error) {
	text := d.live.Decode(samples)
	if text == nil {
		return "", nil
	}
	return *text, nil
}

func (d *sherpaLiveDecoder) Close() {
	if d.live != nil {
		d.live.Close()
	}
}

// openLiveDecoder resolves either sherpa ONNX or GGML Whisper through one
// path. Dictation and live preview both use this factory.
func openLiveDecoder(resolved resolvedEngine, language string, vocabulary ...string) (liveDecoder, error) {
	if resolved.gguf != "" {
		return nil, fmt.Errorf("Live transcription is unavailable for custom GGUF models.")
	}
	if resolved.ggml != "" {
		decoder, err := openGgmlDictationDecoder(resolved.ggml, language, vocabulary...)
		if err != nil {
			return nil, err
		}
		return decoder, nil
	}
	if resolved.files == nil {
		return nil, fmt.Errorf("No speech model installed. Install one in Settings.")
	}
	if resolved.files.Engine == "nemo" {
		return newNemoLiveDecoder(resolved.files.Dir, language)
	}
	if isSidecarEngine(resolved.files.Engine) {
		return nil, fmt.Errorf("Live transcription is unavailable for this model engine. Install an ONNX or GGML model for live transcription.")
	}
	live, err := OpenLiveSession(*resolved.files, resolved.family, language)
	if err != nil {
		return nil, err
	}
	return &sherpaLiveDecoder{live: live}, nil
}

// newLiveDecode builds an engine-neutral live decoder that prewarms in the
// background. The model opens off the recording-start path and the live
// goroutine reuses it.
func newLiveDecode(resolved resolvedEngine, language string, vocabulary ...string) (func([]float32) *string, func()) {
	var mu sync.Mutex
	var decoder liveDecoder
	opened := false
	get := func() liveDecoder {
		mu.Lock()
		defer mu.Unlock()
		if !opened {
			opened = true
			decoder, _ = openLiveDecoder(resolved, language, vocabulary...)
		}
		return decoder
	}
	go get()
	decode := func(samples []float32) *string {
		current := get()
		if current == nil {
			return nil
		}
		text, err := current.Decode(samples)
		if err != nil {
			return nil
		}
		text = strings.TrimSpace(text)
		if text == "" {
			return nil
		}
		return &text
	}
	closeFn := func() {
		mu.Lock()
		current := decoder
		decoder = nil
		opened = true
		mu.Unlock()
		if current != nil {
			current.Close()
		}
	}
	return decode, closeFn
}

// readMonoAudio reads a mono source at the target rate for the pipeline.
func readMonoAudio(path string) (uint32, []float32, error) {
	return audio.ReadMono(path)
}

func resampleAudio(samples []float32, from, to uint32) []float32 {
	return audio.Resample(samples, from, to)
}

func liveSkipTarget(next, available, window uint64) (uint64, bool) {
	return audio.LiveSkipTarget(next, available, window)
}

func WriteMono(path string, sampleRate uint32, samples []float32) error {
	return audio.WriteMono(path, sampleRate, samples)
}

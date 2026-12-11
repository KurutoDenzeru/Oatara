package main

// Bridge types for the audio package. Recorder stays binder-facing while
// the live decoder runs inside internal/audio.

import "com.muesli.app/internal/audio"

type Recorder = audio.Recorder
type Recording = audio.Recording
type RecordingOptions = audio.RecordingOptions
type LiveSegment = audio.LiveSegment

const TargetRate = audio.TargetRateConst

// liveDecode builds the decoder the recorder feeds while recording.
// It opens one sherpa session and reuses it for every window.
func newLiveDecode(files *ModelFiles, family Family, language string) (func([]float32) *string, func(), error) {
	session, err := OpenLiveSession(*files, family, language)
	if err != nil {
		return nil, nil, err
	}
	return session.Decode, session.Close, nil
}

// readMonoAudio reads a mono WAV at the target rate for the pipeline.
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

func pcmLength(path string) (uint64, error) { return audio.PcmLength(path) }

func readLiveWindow(path *string, start uint64, length int) ([]float32, error) {
	return audio.ReadLiveWindow(path, start, length)
}

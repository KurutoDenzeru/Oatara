package audio

// One recording session: start capture streams, stream to disk, then mix
// the result into a single 16 kHz file, live hook included.

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
)

const mixGain = 0.8

const (
	targetPeak    = 0.89
	micMaxGain    = 8.0
	systemMaxGain = 4.0
)

// RecordingOptions mirrors the Rust options struct.
type RecordingOptions struct {
	Dir       string
	Mic       bool
	System    bool
	MicDevice *string
	// Live is present when the live panel can run: the model is installed
	// and the setting is on.
	LiveDecode func([]float32) *string
	OnLive     func(LiveSegment)
	// LiveClose releases the live decoder after the preview goroutine exits.
	LiveClose func()
	// OnSystemLost fires when the system capture stream dies mid-session.
	OnSystemLost func(string)
	// OnMicLost fires when the microphone disconnects or reconnects.
	OnMicLost func(string)
}

// Recording is the outcome of a finished session.
type Recording struct {
	DurationMs uint64
	Warnings   []string
}

type recorderResult struct {
	rec Recording
	err error
}

// Recorder is the live recording handle.
type Recorder struct {
	stopFlag      atomic.Bool
	levels        *Levels
	done          chan recorderResult
	started       time.Time
	stopped       atomic.Bool
	micOn         atomic.Bool
	systemOn      atomic.Bool
	micStarted    atomic.Bool
	systemStarted atomic.Bool
	paused        atomic.Bool
	pausedSince   atomic.Int64
	pausedTotal   atomic.Int64
	switchMic     chan *string
}

func StartRecorder(options RecordingOptions) (*Recorder, error) {
	if !options.Mic && !options.System {
		return nil, fmt.Errorf("Enable a microphone or system audio")
	}
	if err := os.MkdirAll(options.Dir, 0o755); err != nil {
		return nil, err
	}
	r := &Recorder{
		levels:    &Levels{},
		done:      make(chan recorderResult, 1),
		started:   time.Now(),
		switchMic: make(chan *string, 1),
	}
	r.micOn.Store(options.Mic)
	r.systemOn.Store(options.System)
	go func() {
		rec, err := runRecorder(options, r)
		r.done <- recorderResult{rec: rec, err: err}
	}()
	return r, nil
}

func (r *Recorder) ElapsedMs() uint64 {
	paused := r.pausedTotal.Load()
	if since := r.pausedSince.Load(); since != 0 {
		paused += time.Now().UnixNano() - since
	}
	elapsed := time.Since(r.started).Milliseconds() - paused/1e6
	if elapsed < 0 {
		return 0
	}
	return uint64(elapsed)
}

// SetPaused silences capture while keeping streams open. Paused spans
// stay in the WAV timeline as silence and leave the elapsed clock.
func (r *Recorder) SetPaused(paused bool) error {
	if r.stopped.Load() {
		return fmt.Errorf("Recording already stopped")
	}
	if !paused {
		if since := r.pausedSince.Swap(0); since != 0 {
			r.pausedTotal.Add(time.Now().UnixNano() - since)
		}
		r.paused.Store(false)
		return nil
	}
	if r.paused.CompareAndSwap(false, true) {
		r.pausedSince.Store(time.Now().UnixNano())
	}
	return nil
}

// Paused reports whether capture is currently paused.
func (r *Recorder) Paused() bool {
	return r.paused.Load()
}

// SetSources gates live capture per source. A source that never started
// stays silent until the next recording.
func (r *Recorder) SetSources(mic, system bool) error {
	if !mic && !system {
		return fmt.Errorf("Enable a microphone or system audio")
	}
	r.micOn.Store(mic)
	r.systemOn.Store(system)
	return nil
}

// Sources reports per-source start and gate state for the status poll.
func (r *Recorder) Sources() (micStarted, micOn, systemStarted, systemOn bool) {
	return r.micStarted.Load(), r.micOn.Load(), r.systemStarted.Load(), r.systemOn.Load()
}

// SwitchMicDevice swaps the live microphone source mid-session.
func (r *Recorder) SwitchMicDevice(device *string) error {
	if r.stopped.Load() {
		return fmt.Errorf("Recording already stopped")
	}
	select {
	case r.switchMic <- device:
		return nil
	default:
		return fmt.Errorf("Microphone switch already in progress")
	}
}

func (r *Recorder) Levels() (float32, float32) {
	return r.levels.Get()
}

// Stop signals the capture loop and waits for the mix to finish.
func (r *Recorder) Stop() (Recording, error) {
	if !r.stopped.CompareAndSwap(false, true) {
		return Recording{}, fmt.Errorf("Recording already stopped")
	}
	r.stopFlag.Store(true)
	res := <-r.done
	return res.rec, res.err
}

func runRecorder(options RecordingOptions, r *Recorder) (Recording, error) {
	if options.LiveClose != nil {
		defer options.LiveClose()
	}
	micPathFull := filepath.Join(options.Dir, "mic.flac")
	systemPathFull := filepath.Join(options.Dir, "system.flac")
	mixedPath := filepath.Join(options.Dir, "mixed.flac")

	tx := make(chan Chunk, 128)
	var warnings []string

	var stopMic func()
	micStarted := false
	if options.Mic {
		stopFn, err := startMicCapture(tx, r.levels, options.MicDevice, options.OnMicLost)
		if err != nil {
			if !options.System {
				return Recording{}, err
			}
			warnings = append(warnings, err.Error())
		} else {
			stopMic = stopFn
			micStarted = true
			r.micStarted.Store(true)
		}
	}
	var micPath *string
	if micStarted {
		micPath = &micPathFull
	}

	var stopSystem func()
	systemStarted := false
	if options.System {
		stopFn, err := startSystemCapture(tx, r.levels, options.OnSystemLost)
		if err != nil {
			if !options.Mic || !micStarted {
				return Recording{}, err
			}
			warnings = append(warnings, err.Error())
		} else {
			stopSystem = stopFn
			systemStarted = true
			r.systemStarted.Store(true)
		}
	}
	var systemPath *string
	if systemStarted {
		systemPath = &systemPathFull
	}

	if !micStarted && !systemStarted {
		stopCaptures(stopMic, stopSystem)
		if len(warnings) == 0 {
			return Recording{}, fmt.Errorf("No audio Source could start")
		}
		return Recording{}, fmt.Errorf("%s", strings.Join(warnings, ". "))
	}

	rec := &recorderSession{micPath: micPath, systemPath: systemPath}
	sink, err := newSink(micPath, systemPath)
	if err != nil {
		stopCaptures(stopMic, stopSystem)
		return Recording{}, err
	}

	liveStop := &atomic.Bool{}
	liveDone := make(chan error, 1)
	hasLive := false
	if options.LiveDecode != nil && options.OnLive != nil {
		hasLive = true
		decode := options.LiveDecode
		emit := options.OnLive
		go func() {
			liveDone <- RunLive(sink.mic.live, sink.system.live, decode, mixGain, liveStop, emit)
		}()
	}
	liveStopped := false
	stopLive := func() {
		if !hasLive || liveStopped {
			return
		}
		liveStopped = true
		liveStop.Store(true)
		<-liveDone
	}
	defer stopLive()

	silence := func(chunk Chunk) Chunk {
		if r.paused.Load() ||
			(chunk.Source == micSource && !r.micOn.Load()) ||
			(chunk.Source == systemSource && !r.systemOn.Load()) {
			chunk.Samples = make([]float32, len(chunk.Samples))
			r.levels.Set(chunk.Source, 0)
		}
		return chunk
	}
	currentMicDevice := options.MicDevice

	for {
		if r.stopFlag.Load() {
			break
		}
		select {
		case device := <-r.switchMic:
			if stopMic != nil {
				stopMic()
				stopMic = nil
			}
			stopFn, err := startMicCapture(tx, r.levels, device, options.OnMicLost)
			if err != nil {
				warnings = append(warnings, err.Error())
				if currentMicDevice != nil {
					if fallback, fallbackErr := startMicCapture(tx, r.levels, currentMicDevice, options.OnMicLost); fallbackErr == nil {
						stopMic = fallback
					}
				}
			} else {
				stopMic = stopFn
				currentMicDevice = device
				micStarted = true
				r.micStarted.Store(true)
			}
		case chunk := <-tx:
			if err := sink.push(silence(chunk)); err != nil {
				stopLive()
				stopCaptures(stopMic, stopSystem)
				sink.finish()
				return Recording{}, err
			}
		case <-time.After(100 * time.Millisecond):
		}
	}
	// Drain whatever the callbacks queued after the stop flag landed.
drain:
	for {
		select {
		case chunk := <-tx:
			if err := sink.push(silence(chunk)); err != nil {
				stopLive()
				stopCaptures(stopMic, stopSystem)
				sink.finish()
				return Recording{}, err
			}
		default:
			break drain
		}
	}

	// Stop the preview before the writers flush their last block.
	stopLive()

	stopCaptures(stopMic, stopSystem)
	if err := sink.finish(); err != nil {
		return Recording{}, err
	}

	micSamples := sink.mic.samples
	systemSamples := sink.system.samples
	if micSamples == 0 {
		dropSource(&rec.micPath)
	}
	if systemSamples == 0 {
		dropSource(&rec.systemPath)
	}
	duration := micSamples
	if systemSamples > duration {
		duration = systemSamples
	}
	durationMs := duration * 1000 / wavRate

	warnings = append(warnings, normalizeSources(rec.micPath, rec.systemPath)...)
	if rec.micPath != nil && rec.systemPath != nil {
		if _, err := CancelEchoFile(*rec.micPath, *rec.systemPath); err != nil {
			warnings = append(warnings, fmt.Sprintf("Echo cancellation: %s", err))
		}
	}

	if _, err := MixFiles(rec.micPath, rec.systemPath, mixedPath, mixGain); err != nil {
		return Recording{}, err
	}
	return Recording{DurationMs: durationMs, Warnings: warnings}, nil
}

func stopCaptures(stops ...func()) {
	for _, stop := range stops {
		if stop != nil {
			stop()
		}
	}
}

type recorderSession struct {
	micPath    *string
	systemPath *string
}

func dropSource(path **string) {
	if *path != nil {
		os.Remove(**path)
		*path = nil
	}
}

func normalizeSources(mic, system *string) []string {
	var warnings []string
	if mic != nil {
		if _, err := NormalizePeak(*mic, targetPeak, micMaxGain); err != nil {
			warnings = append(warnings, fmt.Sprintf("Microphone level: %s", err))
		}
	}
	if system != nil {
		if _, err := NormalizePeak(*system, targetPeak, systemMaxGain); err != nil {
			warnings = append(warnings, fmt.Sprintf("System level: %s", err))
		}
	}
	return warnings
}

// RecoverRecording mixes a recording the app never finished, for example
// after a crash. Returns the number of samples written to mixed.flac.

func fileExists(path string) bool {
	if _, err := os.Stat(path); err == nil {
		return true
	}
	return false
}

func RecoverRecording(dir string) (uint64, error) {
	// Convert legacy WAV stems first so recovery produces only FLAC.
	ConvertMeetingAudio(dir)
	mixed := filepath.Join(dir, "mixed.flac")
	if fileExists(mixed) {
		if samples, err := finalizeFlac(mixed); err == nil && samples > 0 {
			return samples, nil
		}
		_ = os.Remove(mixed)
	}

	micFull := filepath.Join(dir, "mic.flac")
	systemFull := filepath.Join(dir, "system.flac")
	var mic, system *string
	if fileExists(micFull) {
		if samples, err := finalizeFlac(micFull); err == nil && samples > 0 {
			mic = &micFull
		} else {
			_ = os.Remove(micFull)
		}
	}
	if fileExists(systemFull) {
		if samples, err := finalizeFlac(systemFull); err == nil && samples > 0 {
			system = &systemFull
		} else {
			_ = os.Remove(systemFull)
		}
	}
	if mic == nil && system == nil {
		return 0, fmt.Errorf("No Source audio to recover")
	}
	normalizeSources(mic, system)
	return MixFiles(mic, system, mixed, mixGain)
}

// sink writes each Source as it arrives, resampling to the target rate.
type sink struct {
	mic    *sourceSink
	system *sourceSink
}

func newSink(micPath, systemPath *string) (*sink, error) {
	mic, err := newSourceSink(micPath)
	if err != nil {
		return nil, err
	}
	system, err := newSourceSink(systemPath)
	if err != nil {
		return nil, err
	}
	return &sink{mic: mic, system: system}, nil
}

func (s *sink) push(chunk Chunk) error {
	if chunk.Source == micSource {
		return s.mic.push(chunk)
	}
	return s.system.push(chunk)
}

func (s *sink) finish() error {
	if err := s.mic.finish(); err != nil {
		return err
	}
	return s.system.finish()
}

type sourceSink struct {
	writer    *flacWriter
	live      *liveBuffer
	resampler *resampler
	out       []float32
	samples   uint64
}

func newSourceSink(path *string) (*sourceSink, error) {
	var writer *flacWriter
	var err error
	if path != nil {
		writer, err = newFlacWriter(*path, wavRate)
		if err != nil {
			return nil, err
		}
	}
	return &sourceSink{writer: writer, live: newLiveBuffer(), out: make([]float32, 0, 8192)}, nil
}

func (s *sourceSink) push(chunk Chunk) error {
	if s.writer == nil {
		return nil
	}
	if s.resampler == nil {
		s.resampler = newResampler(chunk.SampleRate, wavRate)
	}
	s.out = s.out[:0]
	s.resampler.process(chunk.Samples, &s.out)
	if err := s.writer.write(s.out); err != nil {
		return err
	}
	s.live.append(s.out)
	s.samples += uint64(len(s.out))
	return nil
}

func (s *sourceSink) finish() error {
	if s.writer == nil {
		return nil
	}
	if s.resampler != nil {
		s.out = s.out[:0]
		s.resampler.flush(&s.out)
		if err := s.writer.write(s.out); err != nil {
			return err
		}
		s.live.append(s.out)
		s.samples += uint64(len(s.out))
	}
	writer := s.writer
	s.writer = nil
	return writer.finish()
}

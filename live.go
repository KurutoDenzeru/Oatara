package main

// Live transcript: read the growing source files in windows, mix them, and
// decode each window while the meeting still runs. Port of
// src-tauri/src/audio/live.rs.

import (
	"encoding/binary"
	"os"
	"strings"
	"sync/atomic"
	"time"
)

const (
	liveWindowSeconds  = 8
	liveOverlapSeconds = 2
	liveMinTailSeconds = 2
	// A slow model must not fall minutes behind the room. One window of
	// slack keeps the preview near live; older audio is skipped and marked.
	liveMaxBacklogWindows = 1
	livePollInterval      = 500 * time.Millisecond
)

type LiveOptions struct {
	Files    ModelFiles
	Family   Family
	Language string
}

type LiveSegment struct {
	StartMs   uint64 `json:"startMs"`
	EndMs     uint64 `json:"endMs"`
	Text      string `json:"text"`
	SkippedMs uint64 `json:"skippedMs"`
}

// RunLive runs on its own goroutine. Emit receives finished windows in order.
func RunLive(mic, system *string, options LiveOptions, gain float32, stop *atomic.Bool, emit func(LiveSegment)) error {
	window := uint64(liveWindowSeconds * TargetRate)
	step := window - uint64(liveOverlapSeconds*TargetRate)
	minimum := uint64(liveMinTailSeconds * TargetRate)
	var next uint64
	previous := ""
	var session *LiveSession
	failures := 0
	var skippedMs uint64
	defer func() {
		if session != nil {
			session.Close()
		}
	}()

	for {
		// The writer buffers its header, so the first probes can fail while
		// the file is still being created.
		micLen, systemLen, probeErr := probeLengths(mic, system)
		if probeErr != nil {
			failures++
			if stop.Load() || failures > 10 {
				return probeErr
			}
			time.Sleep(livePollInterval)
			continue
		}
		failures = 0
		available := micLen
		if systemLen > available {
			available = systemLen
		}
		stopping := stop.Load()
		remaining := uint64(0)
		if available > next {
			remaining = available - next
		}

		if remaining >= window || (stopping && remaining >= minimum) {
			// A slow model falls behind; keep the newest windows.
			take := remaining
			if take > window {
				take = window
			}
			micWindow, err := readLiveWindow(mic, next, int(take))
			if err != nil {
				return err
			}
			systemWindow, err := readLiveWindow(system, next, int(take))
			if err != nil {
				return err
			}
			mixed := mixWindows(micWindow, systemWindow, gain)

			if session == nil {
				opened, err := OpenLiveSession(options.Files, options.Family, options.Language)
				if err != nil {
					return err
				}
				session = opened
			}
			if textPtr := session.Decode(mixed); textPtr != nil {
				text := TrimLeadingOverlap(previous, *textPtr)
				if strings.TrimSpace(text) != "" {
					previous = text
					emit(LiveSegment{
						StartMs:   next * 1000 / TargetRate,
						EndMs:     (next + take) * 1000 / TargetRate,
						Text:      text,
						SkippedMs: skippedMs,
					})
					skippedMs = 0
				}
			}
			if take >= window {
				next += step
			} else {
				next += take
			}

			if target, ok := liveSkipTarget(next, available, window); ok {
				// The final transcript still covers this audio; the preview
				// records the gap instead of riding the backlog forever.
				skippedMs += (target - next) * 1000 / TargetRate
				next = target
				previous = ""
			}
			continue
		}

		if stopping {
			break
		}
		time.Sleep(livePollInterval)
	}
	return nil
}

// liveSkipTarget is where the preview resumes when the model fell behind.
func liveSkipTarget(next, available, window uint64) (uint64, bool) {
	var backlog uint64
	if available > next {
		backlog = available - next
	}
	if backlog <= liveMaxBacklogWindows*window {
		return 0, false
	}
	var target uint64
	if available > window {
		target = available - window
	}
	if target > next {
		return target, true
	}
	return 0, false
}

func probeLengths(mic, system *string) (uint64, uint64, error) {
	var micLen, systemLen uint64
	var err error
	if mic != nil {
		micLen, err = pcmLength(*mic)
		if err != nil {
			return 0, 0, err
		}
	}
	if system != nil {
		systemLen, err = pcmLength(*system)
		if err != nil {
			return 0, 0, err
		}
	}
	return micLen, systemLen, nil
}

// pcmLength counts samples in a WAV being written. The header size field is
// only patched on finish, so length comes from file size minus data offset.
func pcmLength(path string) (uint64, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	offset, err := DataOffset(f)
	if err != nil {
		return 0, err
	}
	info, err := f.Stat()
	if err != nil {
		return 0, err
	}
	if info.Size() <= offset {
		return 0, nil
	}
	return uint64(info.Size()-offset) / 2, nil
}

func readLiveWindow(path *string, start uint64, length int) ([]float32, error) {
	samples := make([]float32, length)
	if path == nil {
		return samples, nil
	}
	f, err := os.Open(*path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	offset, err := DataOffset(f)
	if err != nil {
		return nil, err
	}
	if _, err := f.Seek(offset+int64(start)*2, 0); err != nil {
		return nil, err
	}
	buf := make([]byte, length*2)
	filled := 0
	for filled < len(buf) {
		n, readErr := f.Read(buf[filled:])
		filled += n
		if readErr != nil {
			break
		}
		if n == 0 {
			break
		}
	}
	buf = buf[:filled-filled%2]
	for i := 0; i+2 <= len(buf); i += 2 {
		v := int16(binary.LittleEndian.Uint16(buf[i:]))
		samples[i/2] = float32(v) / 32768.0
	}
	return samples, nil
}

func mixWindows(first, second []float32, gain float32) []float32 {
	length := len(first)
	if len(second) > length {
		length = len(second)
	}
	out := make([]float32, length)
	for i := 0; i < length; i++ {
		var a, b float32
		if i < len(first) {
			a = first[i] * gain
		}
		if i < len(second) {
			b = second[i] * gain
		}
		out[i] = clampSample(a + b)
	}
	return out
}

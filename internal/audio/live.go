package audio

// Live transcript: read the growing Source files in windows, mix them, and
// decode each window while the meeting still runs. Port of
// src-tauri/src/audio/live.rs.

import (
	"encoding/binary"
	"os"
	"strings"
	"sync/atomic"
	"unicode"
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

type LiveSegment struct {
	StartMs   uint64 `json:"startMs"`
	EndMs     uint64 `json:"endMs"`
	Text      string `json:"text"`
	SkippedMs uint64 `json:"skippedMs"`
}

// RunLive runs on its own goroutine. Emit receives finished windows in order.
func RunLive(mic, system *string, decode func([]float32) *string, gain float32, stop *atomic.Bool, emit func(LiveSegment)) error {
	window := uint64(liveWindowSeconds * wavRate)
	step := window - uint64(liveOverlapSeconds*wavRate)
	minimum := uint64(liveMinTailSeconds * wavRate)
	var next uint64
	previous := ""
		failures := 0
	var skippedMs uint64
	
	for {
		// The writer buffers its header, so the first probes can fail while
		// the file is still being created.
		micLen, systemLen, probeErr := ProbeLengths(mic, system)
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
			micWindow, err := ReadLiveWindow(mic, next, int(take))
			if err != nil {
				return err
			}
			systemWindow, err := ReadLiveWindow(system, next, int(take))
			if err != nil {
				return err
			}
			mixed := MixWindows(micWindow, systemWindow, gain)

			if textPtr := decode(mixed); textPtr != nil {
				text := TrimLeadingOverlap(previous, *textPtr)
				if strings.TrimSpace(text) != "" {
					previous = text
					emit(LiveSegment{
						StartMs:   next * 1000 / wavRate,
						EndMs:     (next + take) * 1000 / wavRate,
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

			if target, ok := LiveSkipTarget(next, available, window); ok {
				// The final transcript still covers this audio; the preview
				// records the gap instead of riding the backlog forever.
				skippedMs += (target - next) * 1000 / wavRate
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
func LiveSkipTarget(next, available, window uint64) (uint64, bool) {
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

func ProbeLengths(mic, system *string) (uint64, uint64, error) {
	var micLen, systemLen uint64
	var err error
	if mic != nil {
		micLen, err = PcmLength(*mic)
		if err != nil {
			return 0, 0, err
		}
	}
	if system != nil {
		systemLen, err = PcmLength(*system)
		if err != nil {
			return 0, 0, err
		}
	}
	return micLen, systemLen, nil
}

// pcmLength counts samples in a WAV being written. The header size field is
// only patched on finish, so length comes from file size minus data offset.
func PcmLength(path string) (uint64, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	offset, err := dataOffset(f)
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

func ReadLiveWindow(path *string, start uint64, length int) ([]float32, error) {
	samples := make([]float32, length)
	if path == nil {
		return samples, nil
	}
	f, err := os.Open(*path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	offset, err := dataOffset(f)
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

func MixWindows(first, second []float32, gain float32) []float32 {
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

// TrimLeadingOverlap drops the duplicated words and keeps the punctuation
// of the original text.
func TrimLeadingOverlap(previous, next string) string {
	overlap := leadingOverlap(previous, next)
	if overlap == 0 {
		return strings.TrimSpace(next)
	}
	var kept []string
	skipped := 0
	for _, raw := range strings.Fields(next) {
		if skipped < overlap && normalizeWord(raw) != "" {
			skipped++
			continue
		}
		kept = append(kept, raw)
	}
	return strings.Join(kept, " ")
}


func normalizeWord(word string) string {
	var b strings.Builder
	for _, r := range word {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(unicode.ToLower(r))
		}
	}
	return b.String()
}


func normalizedWords(text string) []string {
	out := []string{}
	for _, raw := range strings.Fields(text) {
		if word := normalizeWord(raw); word != "" {
			out = append(out, word)
		}
	}
	return out
}


func leadingOverlap(previous, next string) int {
	prev := normalizedWords(previous)
	nextWords := normalizedWords(next)
	limit := len(prev)
	if len(nextWords) < limit {
		limit = len(nextWords)
	}
	if limit > 12 {
		limit = 12
	}
	overlap := 0
	for count := 1; count <= limit; count++ {
		match := true
		for i := 0; i < count; i++ {
			if prev[len(prev)-count+i] != nextWords[i] {
				match = false
				break
			}
		}
		if match {
			overlap = count
		}
	}
	return overlap
}


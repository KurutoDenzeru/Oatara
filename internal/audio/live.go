package audio

// Live transcript: read growing in-memory source buffers in windows, mix
// them, and decode each window while the meeting still runs.

import (
	"math"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
)

func liveFrameHasSpeech(samples []float32) bool {
	if len(samples) == 0 {
		return false
	}
	var sum float64
	for _, sample := range samples {
		sum += float64(sample) * float64(sample)
	}
	return math.Sqrt(sum/float64(len(samples))) >= liveMinSpeechRms
}

const (
	liveWindowSeconds  = 1.2
	liveOverlapMs      = 250
	liveMinTailSeconds = 0.4
	// A slow model must not fall minutes behind the room. One window of
	// slack keeps the preview near live; older audio is skipped and marked.
	liveMaxBacklogWindows = 1
	livePollInterval      = 50 * time.Millisecond
	// Quiet frames skip decode so the live loop keeps up on CPU.
	liveMinSpeechRms = 0.0025
)

type LiveSegment struct {
	StartMs   uint64 `json:"startMs"`
	EndMs     uint64 `json:"endMs"`
	Text      string `json:"text"`
	SkippedMs uint64 `json:"skippedMs"`
}

// RunLive runs on its own goroutine. Emit receives finished windows in order.
func RunLive(mic, system *liveBuffer, decode func([]float32) *string, gain float32, stop *atomic.Bool, emit func(LiveSegment)) error {
	window := uint64(liveWindowSeconds * wavRate)
	overlap := uint64(liveOverlapMs * wavRate / 1000)
	step := window - overlap
	minimum := uint64(liveMinTailSeconds * wavRate)
	var next uint64
	previous := ""
	var skippedMs uint64
	micWindow := make([]float32, window)
	systemWindow := make([]float32, window)
	mixed := make([]float32, window)
	ticker := time.NewTicker(livePollInterval)
	defer ticker.Stop()

	for {
		micBase, micLen := mic.bounds()
		systemBase, systemLen := system.bounds()
		skipTo := next
		if micLen > next && micBase > skipTo {
			skipTo = micBase
		}
		if systemLen > next && systemBase > skipTo {
			skipTo = systemBase
		}
		if skipTo > next {
			skippedMs += (skipTo - next) * 1000 / wavRate
			next = skipTo
			previous = ""
		}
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
			micFrame := micWindow[:take]
			if !mic.windowInto(next, micFrame) {
				continue
			}
			systemFrame := systemWindow[:take]
			if !system.windowInto(next, systemFrame) {
				continue
			}
			mixedFrame := mixed[:take]
			MixInto(mixedFrame, micFrame, systemFrame, gain)

			if liveFrameHasSpeech(mixedFrame) {
				if textPtr := decode(mixedFrame); textPtr != nil {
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
		select {
		case <-mic.notify:
		case <-system.notify:
		case <-ticker.C:
		}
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

// liveBuffer keeps the newest capture samples in memory for the preview.
// Retention covers one full window plus the skip backlog with margin.
type liveBuffer struct {
	mu      sync.Mutex
	samples []float32
	base    uint64
	total   uint64
	keep    uint64
	notify  chan struct{}
}

func newLiveBuffer() *liveBuffer {
	return &liveBuffer{
		keep:   uint64(liveWindowSeconds * 3 * wavRate),
		notify: make(chan struct{}, 1),
	}
}

func (b *liveBuffer) append(samples []float32) {
	if len(samples) == 0 {
		return
	}
	b.mu.Lock()
	b.samples = append(b.samples, samples...)
	b.total += uint64(len(samples))
	// Compact in batches instead of shifting the retained window on every
	// chunk; the preview only needs the newest keep samples.
	if uint64(len(b.samples)) > b.keep*2 {
		drop := uint64(len(b.samples)) - b.keep
		n := copy(b.samples, b.samples[drop:])
		b.samples = b.samples[:n]
		b.base += drop
	}
	b.mu.Unlock()
	select {
	case b.notify <- struct{}{}:
	default:
	}
}

func (b *liveBuffer) bounds() (uint64, uint64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.base, b.total
}

// window returns length samples starting at start, zero-padding past the
// newest sample. ok is false when retention already dropped start.
func (b *liveBuffer) window(start uint64, length int) ([]float32, bool) {
	out := make([]float32, length)
	if !b.windowInto(start, out) {
		return nil, false
	}
	return out, true
}

// windowInto fills out from start, zero-padding past the newest sample.
func (b *liveBuffer) windowInto(start uint64, out []float32) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if start < b.base {
		return false
	}
	clear(out)
	if start < b.total {
		copy(out, b.samples[start-b.base:])
	}
	return true
}

func MixInto(out, first, second []float32, gain float32) {
	for i := range out {
		var a, b float32
		if i < len(first) {
			a = first[i] * gain
		}
		if i < len(second) {
			b = second[i] * gain
		}
		out[i] = clampSample(a + b)
	}
}

func MixWindows(first, second []float32, gain float32) []float32 {
	length := len(first)
	if len(second) > length {
		length = len(second)
	}
	out := make([]float32, length)
	MixInto(out, first, second, gain)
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

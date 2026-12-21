package audio

// Stream helpers for dictation: one live microphone stream and a chunked
// resampler into the 16 kHz STT rate.

import "sync"

// StreamResampler converts mono f32 audio in blocks. Chunk boundaries do not
// change the result.
type StreamResampler struct {
	r   *resampler
	out []float32
}

// NewStreamResampler builds a resampler from one rate to another.
func NewStreamResampler(from, to uint32) *StreamResampler {
	return &StreamResampler{r: newResampler(from, to)}
}

// Process converts one block and returns the new output samples.
func (s *StreamResampler) Process(input []float32) []float32 {
	if s == nil || len(input) == 0 {
		return nil
	}
	s.out = s.out[:0]
	s.r.process(input, &s.out)
	if len(s.out) == 0 {
		return nil
	}
	out := make([]float32, len(s.out))
	copy(out, s.out)
	return out
}

// Flush emits the samples still inside the filter window.
func (s *StreamResampler) Flush() []float32 {
	if s == nil {
		return nil
	}
	s.out = s.out[:0]
	s.r.flush(&s.out)
	if len(s.out) == 0 {
		return nil
	}
	out := make([]float32, len(s.out))
	copy(out, s.out)
	return out
}

// MicStream is one open microphone capture. Chunks arrive at the device rate
// (48 kHz mono f32) and the buffer never stalls the audio callback.
type MicStream struct {
	chunks  chan Chunk
	stop    func()
	once    sync.Once
	levels  *Levels
	notices chan string
}

// OpenMicStream opens the preferred input device, or the system default.
func OpenMicStream(device *string) (*MicStream, error) {
	tx := make(chan Chunk, 512)
	levels := &Levels{}
	notices := make(chan string, 8)
	stop, err := startMicCapture(tx, levels, device, func(message string) {
		select {
		case notices <- message:
		default:
		}
	})
	if err != nil {
		return nil, err
	}
	return &MicStream{chunks: tx, stop: stop, levels: levels, notices: notices}, nil
}

// Chunks returns the capture blocks.
func (m *MicStream) Chunks() <-chan Chunk {
	return m.chunks
}

// Notices receives microphone connection warnings.
func (m *MicStream) Notices() <-chan string {
	return m.notices
}

// Level returns the latest microphone RMS level.
func (m *MicStream) Level() float32 {
	if m == nil {
		return 0
	}
	mic, _ := m.levels.Get()
	return mic
}

// Close stops capture and frees the device.
func (m *MicStream) Close() {
	if m == nil {
		return
	}
	m.once.Do(func() {
		if m.stop != nil {
			m.stop()
		}
	})
}

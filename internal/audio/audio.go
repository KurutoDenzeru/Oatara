package audio

// Audio capture core types. Port of src-tauri/src/audio/mod.rs.

import (
	"math"
	"sync/atomic"
)

// wavRate is the rate everything downstream works at, including STT.
const TargetRateConst = 16000
const wavRate = TargetRateConst

// captureRate is the rate capture devices open at. The recorder resamples
// each stream to wavRate on the way to disk.
const captureRate = 48000

type Source int

const (
	micSource Source = iota
	systemSource
)

// chunk is one block from a capture stream, already mono, device rate.
type Chunk struct {
	Source     Source
	SampleRate uint32
	Samples    []float32
}

// levels holds the latest energy per Source for the recording indicator.
type Levels struct {
	mic    atomic.Uint32
	system atomic.Uint32
}

func (l *Levels) Set(source Source, value float32) {
	bits := math.Float32bits(value)
	if source == micSource {
		l.mic.Store(bits)
	} else {
		l.system.Store(bits)
	}
}

func (l *Levels) Get() (float32, float32) {
	return math.Float32frombits(l.mic.Load()), math.Float32frombits(l.system.Load())
}

func RMSLevel(samples []float32) float32 {
	if len(samples) == 0 {
		return 0
	}
	var sum float32
	for _, s := range samples {
		sum += s * s
	}
	return float32(math.Sqrt(float64(sum / float32(len(samples)))))
}

// trySendchunk drops a block when the writer queue is full. Stalling the
// audio callback thread costs more than a dropped block.
func TrySendChunk(tx chan<- Chunk, chunk Chunk) {
	select {
	case tx <- chunk:
	default:
	}
}

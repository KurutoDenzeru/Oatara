package main

// Audio capture core types. Port of src-tauri/src/audio/mod.rs.

import (
	"math"
	"sync/atomic"
)

// TargetRate is the rate everything downstream works at, including STT.
const TargetRate = 16000

// CaptureRate is the rate capture devices open at. The recorder resamples
// each stream to TargetRate on the way to disk.
const CaptureRate = 48000

type Source int

const (
	SourceMic Source = iota
	SourceSystem
)

// Chunk is one block from a capture stream, already mono, device rate.
type Chunk struct {
	Source     Source
	SampleRate uint32
	Samples    []float32
}

// Levels holds the latest energy per source for the recording indicator.
type Levels struct {
	mic    atomic.Uint32
	system atomic.Uint32
}

func (l *Levels) Set(source Source, value float32) {
	bits := math.Float32bits(value)
	if source == SourceMic {
		l.mic.Store(bits)
	} else {
		l.system.Store(bits)
	}
}

func (l *Levels) Get() (float32, float32) {
	return math.Float32frombits(l.mic.Load()), math.Float32frombits(l.system.Load())
}

func RMS(samples []float32) float32 {
	if len(samples) == 0 {
		return 0
	}
	var sum float32
	for _, s := range samples {
		sum += s * s
	}
	return float32(math.Sqrt(float64(sum / float32(len(samples)))))
}

// trySendChunk drops a block when the writer queue is full. Stalling the
// audio callback thread costs more than a dropped block.
func trySendChunk(tx chan<- Chunk, chunk Chunk) {
	select {
	case tx <- chunk:
	default:
	}
}

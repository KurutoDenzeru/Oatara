package audio

// Streaming sample-rate conversion. Port of src-tauri/src/audio/resample.rs.
// Chunking never changes the result. The Rust tests pin that invariant.

import "math"

const resampleTaps = 63

// resampler converts mono f32 audio in blocks.
type resampler struct {
	taps     []float32
	half     int
	buf      []float32
	pos      float64
	step     float64
	ratio    float64
	inTotal  uint64
	outCount uint64
}

func newResampler(from, to uint32) *resampler {
	half := resampleTaps / 2
	minRate := float64(from)
	if to < from {
		minRate = float64(to)
	}
	cutoff := 0.45 * minRate / float64(from)
	return &resampler{
		taps:  lowPassTaps(cutoff),
		half:  half,
		buf:   make([]float32, 0, 4096),
		pos:   float64(half),
		step:  float64(from) / float64(to),
		ratio: float64(to) / float64(from),
	}
}

// Process consumes input and appends converted samples to out.
func (r *resampler) process(input []float32, out *[]float32) {
	if len(input) == 0 {
		return
	}
	r.inTotal += uint64(len(input))
	r.buf = append(r.buf, input...)
	r.drain(out)
}

// Flush emits the samples still inside the filter window. Call once at the end.
func (r *resampler) flush(out *[]float32) {
	pad := 2*r.half + 2
	r.buf = append(r.buf, make([]float32, pad)...)
	maxOut := r.maxOut()
	last := float64(len(r.buf) - 1)
	for r.pos+float64(r.half)+1.0 <= last && r.outCount < maxOut {
		*out = append(*out, r.sampleAt(r.pos))
		r.pos += r.step
		r.outCount++
	}
	r.buf = r.buf[:0]
	r.pos = float64(r.half)
}

func (r *resampler) maxOut() uint64 {
	return uint64(math.Round(float64(r.inTotal) * r.ratio))
}

func (r *resampler) drain(out *[]float32) {
	maxOut := r.maxOut()
	last := float64(len(r.buf) - 1)
	for r.pos+float64(r.half)+1.0 <= last && r.outCount < maxOut {
		*out = append(*out, r.sampleAt(r.pos))
		r.pos += r.step
		r.outCount++
	}
	if r.pos > float64(r.half) {
		consumed := uint64(math.Floor(r.pos - float64(r.half)))
		drainTo := int(consumed)
		if drainTo >= len(r.buf) {
			drainTo = len(r.buf) - r.half - 1
		}
		if drainTo > 0 {
			copy(r.buf, r.buf[drainTo:])
			r.buf = r.buf[:len(r.buf)-drainTo]
			r.pos -= float64(drainTo)
		}
	}
}

func (r *resampler) sampleAt(pos float64) float32 {
	index := int(math.Floor(pos))
	frac := float32(pos - float64(index))
	a := r.filteredAt(index)
	b := r.filteredAt(index + 1)
	return a + (b-a)*frac
}

func (r *resampler) filteredAt(index int) float32 {
	start := index - r.half
	var acc float32
	for k, tap := range r.taps {
		i := start + k
		if i < 0 || i >= len(r.buf) {
			continue
		}
		acc += r.buf[i] * tap
	}
	return acc
}

// Resample is the one-shot form, used for post-processing and tests.
func Resample(input []float32, from, to uint32) []float32 {
	if from == to {
		out := make([]float32, len(input))
		copy(out, input)
		return out
	}
	capacity := len(input)*int(to)/int(from) + 8
	out := make([]float32, 0, capacity)
	rs := newResampler(from, to)
	rs.process(input, &out)
	rs.flush(&out)
	return out
}

func lowPassTaps(cutoff float64) []float32 {
	half := resampleTaps / 2
	taps := make([]float32, resampleTaps)
	var sum float32
	for k := range resampleTaps {
		m := float64(k - half)
		var sinc float64
		if m == 0 {
			sinc = 2.0 * cutoff
		} else {
			sinc = math.Sin(2*math.Pi*cutoff*m) / (math.Pi * m)
		}
		// Blackman window.
		w := 0.42 - 0.5*math.Cos(2*math.Pi*float64(k)/float64(resampleTaps-1)) +
			0.08*math.Cos(2*math.Pi*2*float64(k)/float64(resampleTaps-1))
		taps[k] = float32(sinc * w)
		sum += taps[k]
	}
	for i := range taps {
		taps[i] /= sum
	}
	return taps
}

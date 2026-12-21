package audio

// Adaptive echo cancellation for recordings that capture both microphone and
// system audio. A frequency-domain adaptive filter removes speaker playback
// from the microphone stream before mixing and diarization.

import (
	"math"
	"math/cmplx"
	"os"
	"path/filepath"
)

const (
	aecBlock      = 1024 // 64 ms at 16 kHz
	aecFFTSize    = 2 * aecBlock
	aecStep       = 1.0
	aecDenomScale = 8.0
	aecEpsilon    = 1e-4
)

type echoCanceller struct {
	block int
	size  int
	mu    float64
	prev  []float32
	W     []complex128
	x     []complex128
	y     []complex128
	e     []complex128
	g     []complex128
	out   []float32
}

func newEchoCanceller(block int, mu float64) *echoCanceller {
	size := 2 * block
	return &echoCanceller{
		block: block,
		size:  size,
		mu:    mu,
		prev:  make([]float32, block),
		W:     make([]complex128, size),
		x:     make([]complex128, size),
		y:     make([]complex128, size),
		e:     make([]complex128, size),
		g:     make([]complex128, size),
		out:   make([]float32, block),
	}
}

// Process removes the reference echo from one block of microphone samples.
// Both slices must have length block.
func (a *echoCanceller) Process(mic, ref []float32) []float32 {
	block, size := a.block, a.size
	for i := range size {
		a.x[i] = 0
	}
	for i := range block {
		a.x[i] = complex(float64(a.prev[i]), 0)
		a.x[block+i] = complex(float64(ref[i]), 0)
		a.prev[i] = ref[i]
	}
	fftComplex(a.x, false)
	for k := range size {
		a.y[k] = a.x[k] * a.W[k]
	}
	fftComplex(a.y, true)
	for i := range block {
		a.out[i] = mic[i] - float32(real(a.y[block+i]))
	}
	for k := range size {
		a.e[k] = 0
	}
	for i := range block {
		a.e[block+i] = complex(float64(a.out[i]), 0)
	}
	fftComplex(a.e, false)
	for k := range size {
		a.g[k] = cmplx.Conj(a.x[k]) * a.e[k]
	}
	fftComplex(a.g, true)
	for i := block; i < size; i++ {
		a.g[i] = 0
	}
	fftComplex(a.g, false)
	sumP := 0.0
	for k := range size {
		sumP += real(a.x[k])*real(a.x[k]) + imag(a.x[k])*imag(a.x[k])
	}
	if sumP <= 1e-12 {
		return a.out
	}
	den := aecDenomScale*sumP/float64(size) + aecEpsilon
	step := complex(a.mu/den, 0)
	for k := range size {
		a.W[k] += step * a.g[k]
	}
	return a.out
}

// CancelEchoFile removes system-audio echo from one FLAC microphone stem.
// It leaves the file untouched when either stem is missing or too short.
func CancelEchoFile(micPath, refPath string) (bool, error) {
	if filepath.Ext(micPath) != ".flac" || filepath.Ext(refPath) != ".flac" {
		return false, nil
	}
	micInfo, err := os.Stat(micPath)
	if err != nil || micInfo.Size() <= 44 {
		return false, nil
	}
	refInfo, err := os.Stat(refPath)
	if err != nil || refInfo.Size() <= 44 {
		return false, nil
	}
	micStream, err := openMonoStream(micPath)
	if err != nil {
		return false, err
	}
	defer micStream.close()
	refStream, err := openMonoStream(refPath)
	if err != nil {
		return false, err
	}
	defer refStream.close()

	tmp := micPath + ".aec.tmp"
	_ = os.Remove(tmp)
	writer, err := newFlacWriter(tmp, wavRate)
	if err != nil {
		return false, err
	}
	aec := newEchoCanceller(aecBlock, aecStep)
	micBlock := make([]float32, aecBlock)
	refBlock := make([]float32, aecBlock)
	for {
		mn, err := micStream.next(micBlock)
		if err != nil {
			writer.abort()
			return false, err
		}
		if mn == 0 {
			break
		}
		rn, err := refStream.next(refBlock)
		if err != nil {
			writer.abort()
			return false, err
		}
		for i := mn; i < aecBlock; i++ {
			micBlock[i] = 0
		}
		for i := rn; i < aecBlock; i++ {
			refBlock[i] = 0
		}
		out := aec.Process(micBlock, refBlock)
		if err := writer.write(out[:mn]); err != nil {
			writer.abort()
			return false, err
		}
		if mn < aecBlock {
			break
		}
	}
	if err := writer.finish(); err != nil {
		_ = os.Remove(tmp)
		return false, err
	}
	backup := micPath + ".aec.orig"
	_ = os.Remove(backup)
	if err := os.Rename(micPath, backup); err != nil {
		_ = os.Remove(tmp)
		return false, err
	}
	if err := os.Rename(tmp, micPath); err != nil {
		_ = os.Rename(backup, micPath)
		_ = os.Remove(tmp)
		return false, err
	}
	_ = os.Remove(backup)
	return true, nil
}

func fftComplex(a []complex128, inverse bool) {
	n := len(a)
	for i, j := 1, 0; i < n; i++ {
		bit := n >> 1
		for ; j&bit != 0; bit >>= 1 {
			j ^= bit
		}
		j ^= bit
		if i < j {
			a[i], a[j] = a[j], a[i]
		}
	}
	for length := 2; length <= n; length <<= 1 {
		angle := 2 * math.Pi / float64(length)
		if !inverse {
			angle = -angle
		}
		root := cmplx.Rect(1, angle)
		for start := 0; start < n; start += length {
			w := 1 + 0i
			for offset := range length / 2 {
				u := a[start+offset]
				v := a[start+offset+length/2] * w
				a[start+offset] = u + v
				a[start+offset+length/2] = u - v
				w *= root
			}
		}
	}
	if inverse {
		scale := complex(1/float64(n), 0)
		for i := range a {
			a[i] *= scale
		}
	}
}

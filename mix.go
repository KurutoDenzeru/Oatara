package main

// Mixing the two capture streams into one file for transcription.
// Port of src-tauri/src/audio/mix.rs. Both inputs are mono 16-bit PCM at
// the target rate. The mix streams in blocks.

import (
	"bufio"
	"encoding/binary"
	"fmt"
	"math"
	"os"
	"path/filepath"
)

const mixBlock = 8192

// mono16Stream reads one mono 16-bit WAV in blocks.
type mono16Stream struct {
	f      *os.File
	r      *bufio.Reader
	left   int64
	frames int64
}

func openMono16(path string) (*mono16Stream, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	spec, err := parseWavHeader(f)
	if err != nil {
		f.Close()
		return nil, err
	}
	if spec.channels != 1 || spec.bits != 16 || spec.format != 1 {
		f.Close()
		return nil, fmt.Errorf("%s is not a mono 16-bit recording", path)
	}
	left := spec.dataLen
	if left <= 0 {
		left = (1 << 62)
	}
	return &mono16Stream{f: f, r: bufio.NewReaderSize(f, 64*1024), left: left, frames: left / 2}, nil
}

// Next fills out with up to len(out) samples. Returns the count read.
func (s *mono16Stream) Next(out []float32) (int, error) {
	n := 0
	buf := make([]byte, 2)
	for n < len(out) && s.left >= 2 {
		if _, err := s.r.Read(buf); err != nil {
			return n, err
		}
		v := int16(binary.LittleEndian.Uint16(buf))
		out[n] = float32(v) / 32768.0
		n++
		s.left -= 2
	}
	return n, nil
}

func (s *mono16Stream) Close() error {
	return s.f.Close()
}

func clampSample(v float32) float32 {
	if v > 1 {
		return 1
	}
	if v < -1 {
		return -1
	}
	return v
}

// MixFiles sums two recordings into out with equal gain, clamped.
// Either input may be missing. Returns the number of samples written.
func MixFiles(first, second *string, out string, gain float32) (uint64, error) {
	var firstStream, secondStream *mono16Stream
	var err error
	if first != nil {
		firstStream, err = openMono16(*first)
		if err != nil {
			return 0, err
		}
		defer firstStream.Close()
	}
	if second != nil {
		secondStream, err = openMono16(*second)
		if err != nil {
			return 0, err
		}
		defer secondStream.Close()
	}
	writer, err := NewMonoWriter(out, TargetRate)
	if err != nil {
		return 0, err
	}
	firstBlock := make([]float32, mixBlock)
	secondBlock := make([]float32, mixBlock)
	mixed := make([]float32, 0, mixBlock)
	var written uint64
	for {
		fn, err := readMixBlock(firstStream, firstBlock)
		if err != nil {
			writer.Finish()
			return written, err
		}
		sn, err := readMixBlock(secondStream, secondBlock)
		if err != nil {
			writer.Finish()
			return written, err
		}
		if fn == 0 && sn == 0 {
			break
		}
		length := fn
		if sn > length {
			length = sn
		}
		mixed = mixed[:0]
		for i := 0; i < length; i++ {
			var a, b float32
			if i < fn {
				a = firstBlock[i] * gain
			}
			if i < sn {
				b = secondBlock[i] * gain
			}
			mixed = append(mixed, clampSample(a+b))
		}
		if err := writer.Write(mixed); err != nil {
			writer.Finish()
			return written, err
		}
		written += uint64(length)
	}
	if err := writer.Finish(); err != nil {
		return written, err
	}
	return written, nil
}

func readMixBlock(s *mono16Stream, out []float32) (int, error) {
	if s == nil {
		return 0, nil
	}
	return s.Next(out)
}

// NormalizePeak raises one source so its peak reaches target, capped at
// maxGain. Returns the gain applied, or 1 when no lift applies.
func NormalizePeak(path string, target, maxGain float32) (float32, error) {
	stream, err := openMono16(path)
	if err != nil {
		return 1, err
	}
	peak, err := streamPeak(stream)
	stream.Close()
	if err != nil {
		return 1, err
	}
	if peak <= math.SmallestNonzeroFloat32 {
		return 1, nil
	}
	gain := target / peak
	if gain > maxGain {
		gain = maxGain
	}
	if gain < 1 {
		gain = 1
	}
	if gain <= 1.01 {
		return 1, nil
	}
	buffer := gainPath(path)
	if err := applyGain(path, buffer, gain); err != nil {
		return 1, err
	}
	if err := os.Rename(buffer, path); err != nil {
		os.Remove(buffer)
		return 1, err
	}
	return gain, nil
}

func streamPeak(s *mono16Stream) (float32, error) {
	var peak float32
	block := make([]float32, mixBlock)
	for {
		n, err := s.Next(block)
		if err != nil {
			return peak, err
		}
		if n == 0 {
			return peak, nil
		}
		for _, v := range block[:n] {
			if av := absf(v); av > peak {
				peak = av
			}
		}
	}
}

func absf(v float32) float32 {
	if v < 0 {
		return -v
	}
	return v
}

func gainPath(path string) string {
	ext := filepath.Ext(path)
	return path[:len(path)-len(ext)] + ".gain.wav"
}

func applyGain(src, dst string, gain float32) error {
	stream, err := openMono16(src)
	if err != nil {
		return err
	}
	defer stream.Close()
	writer, err := NewMonoWriter(dst, TargetRate)
	if err != nil {
		return err
	}
	block := make([]float32, mixBlock)
	for {
		n, err := stream.Next(block)
		if err != nil {
			writer.Finish()
			return err
		}
		if n == 0 {
			break
		}
		for i := 0; i < n; i++ {
			block[i] = clampSample(block[i] * gain)
		}
		if err := writer.Write(block[:n]); err != nil {
			writer.Finish()
			return err
		}
	}
	return writer.Finish()
}

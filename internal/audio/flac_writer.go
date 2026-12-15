package audio

// Streaming FLAC archive writer and mono FLAC reader. Capture writes FLAC
// frames directly so one format covers the whole lifecycle; crash recovery
// rebuilds the stream when the process dies mid-frame.

import (
	"fmt"
	"io"
	"os"

	"github.com/mewkiz/flac"
	"github.com/mewkiz/flac/frame"
)

type flacWriter struct {
	f       *os.File
	enc     *flac.Encoder
	path    string
	pending []int32
	samples uint64
	done    bool
}

func newFlacWriter(path string, sampleRate uint32) (*flacWriter, error) {
	f, err := os.Create(path)
	if err != nil {
		return nil, err
	}
	enc, err := newMonoEncoder(f, sampleRate)
	if err != nil {
		f.Close()
		os.Remove(path)
		return nil, err
	}
	return &flacWriter{f: f, enc: enc, path: path, pending: make([]int32, 0, flacBlock+16)}, nil
}

// write encodes float samples clamped to 16-bit PCM.
func (w *flacWriter) write(samples []float32) error {
	for _, sample := range samples {
		if err := w.push(int32(toI16(sample))); err != nil {
			return err
		}
	}
	return nil
}

// writePCM encodes already-quantized samples without a float round trip.
func (w *flacWriter) writePCM(pcm []int32) error {
	for _, sample := range pcm {
		if err := w.push(sample); err != nil {
			return err
		}
	}
	return nil
}

// push holds one extra 16-sample block back so the final frame can be split
// into valid FLAC frames, each at least 16 samples, without padding.
func (w *flacWriter) push(sample int32) error {
	w.pending = append(w.pending, sample)
	if len(w.pending) < flacBlock+16 {
		return nil
	}
	if err := w.emit(w.pending[:flacBlock]); err != nil {
		return err
	}
	n := copy(w.pending, w.pending[flacBlock:])
	w.pending = w.pending[:n]
	return nil
}

func (w *flacWriter) emit(samples []int32) error {
	if err := writeFlacFrame(w.enc, samples); err != nil {
		return err
	}
	w.samples += uint64(len(samples))
	return nil
}

func (w *flacWriter) finish() error {
	if w.done {
		return nil
	}
	w.done = true
	if len(w.pending) > 0 {
		total := len(w.pending)
		if total < 16 {
			for len(w.pending) < 16 {
				w.pending = append(w.pending, 0)
			}
			if err := w.emit(w.pending); err != nil {
				w.f.Close()
				return err
			}
		} else {
			for _, size := range flacFrameSizes(total) {
				if err := w.emit(w.pending[:size]); err != nil {
					w.f.Close()
					return err
				}
				w.pending = w.pending[size:]
			}
		}
	}
	return w.enc.Close()
}

func (w *flacWriter) abort() {
	w.done = true
	_ = w.f.Close()
	os.Remove(w.path)
}

// WriteMonoFlac writes one finished archive file from memory.
func WriteMonoFlac(path string, sampleRate uint32, samples []float32) error {
	writer, err := newFlacWriter(path, sampleRate)
	if err != nil {
		return err
	}
	if err := writer.write(samples); err != nil {
		writer.abort()
		return err
	}
	return writer.finish()
}

// monoStream reads one mono source in blocks.
type monoStream interface {
	next(out []float32) (int, error)
	close() error
}

// openMonoStream reads FLAC archives and legacy WAV files.
func openMonoStream(path string) (monoStream, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	magic := make([]byte, 4)
	_, readErr := io.ReadFull(f, magic)
	if readErr == nil && string(magic) == "fLaC" {
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			f.Close()
			return nil, err
		}
		stream, err := flac.New(f)
		if err != nil {
			f.Close()
			return nil, err
		}
		scale := float64(int64(1) << (stream.Info.BitsPerSample - 1))
		return &flacMonoStream{f: f, stream: stream, scale: scale}, nil
	}
	f.Close()
	return openMono16(path)
}

type flacMonoStream struct {
	f      *os.File
	stream *flac.Stream
	frame  *frame.Frame
	pos    int
	scale  float64
	eof    bool
}

func (s *flacMonoStream) next(out []float32) (int, error) {
	n := 0
	for n < len(out) {
		if s.eof {
			return n, nil
		}
		if s.frame == nil || s.pos >= s.frame.Subframes[0].NSamples {
			fr, err := s.stream.ParseNext()
			if err == io.EOF {
				s.eof = true
				return n, nil
			}
			if err != nil {
				return n, err
			}
			if len(fr.Subframes) == 0 {
				continue
			}
			s.frame = fr
			s.pos = 0
			continue
		}
		length := s.frame.Subframes[0].NSamples
		avail := length - s.pos
		take := avail
		if take > len(out)-n {
			take = len(out) - n
		}
		channels := float64(len(s.frame.Subframes))
		for i := range take {
			var acc float64
			idx := s.pos + i
			for _, sub := range s.frame.Subframes {
				if idx < len(sub.Samples) {
					acc += float64(sub.Samples[idx]) / s.scale
				}
			}
			out[n+i] = float32(acc / channels)
		}
		n += take
		s.pos += take
	}
	return n, nil
}

func (s *flacMonoStream) close() error {
	return s.f.Close()
}

// completeFlacSamples returns the stream length when the file already
// decodes cleanly end to end.
func completeFlacSamples(path string) (uint64, bool) {
	f, err := os.Open(path)
	if err != nil {
		return 0, false
	}
	stream, err := flac.New(f)
	if err != nil {
		f.Close()
		return 0, false
	}
	total := stream.Info.NSamples
	f.Close()
	if total == 0 {
		return 0, false
	}
	if err := verifyFlacFile(path, int(total)); err != nil {
		return 0, false
	}
	return total, true
}

// finalizeFlac checks an archive and rebuilds it from the valid leading
// frames when a crash cut a frame, zeroed the header, or left a partial tail.
func finalizeFlac(path string) (uint64, error) {
	if total, ok := completeFlacSamples(path); ok {
		return total, nil
	}
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	stream, err := flac.New(f)
	if err != nil {
		f.Close()
		return 0, err
	}
	tmp := path + ".recover.tmp"
	os.Remove(tmp)
	writer, err := newFlacWriter(tmp, stream.Info.SampleRate)
	if err != nil {
		f.Close()
		return 0, err
	}
	var count uint64
	for {
		fr, err := stream.ParseNext()
		if err != nil {
			break
		}
		if len(fr.Subframes) == 0 {
			continue
		}
		sub := fr.Subframes[0]
		n := sub.NSamples
		if n > len(sub.Samples) {
			n = len(sub.Samples)
		}
		if n == 0 {
			continue
		}
		if err := writer.writePCM(sub.Samples[:n]); err != nil {
			writer.abort()
			f.Close()
			return 0, err
		}
		count += uint64(n)
	}
	f.Close()
	if count == 0 {
		writer.abort()
		return 0, fmt.Errorf("no audio frames in %s", path)
	}
	if err := writer.finish(); err != nil {
		writer.abort()
		return 0, err
	}
	if err := verifyFlacFile(tmp, int(count)); err != nil {
		os.Remove(tmp)
		return 0, err
	}
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return 0, err
	}
	return count, nil
}

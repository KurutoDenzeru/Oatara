package audio

// FLAC is the on-disk archive format for finished meetings. Capture still
// streams WAV to disk so a crash mid-meeting leaves a repairable file; the
// trio converts to FLAC when the session ends. Readers go through ReadMono
// or SourcePath, so either format works everywhere.

import (
	"bytes"
	"crypto/md5"
	"encoding/binary"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"

	"github.com/mewkiz/flac"
	"github.com/mewkiz/flac/frame"
	"github.com/mewkiz/flac/meta"
)

const flacBlock = 4096

// SourcePath returns the stored file for one stem ("mic", "system", or
// "mixed") in a meeting folder: the FLAC archive when present, else the
// WAV working file (also the default when neither exists yet).
func SourcePath(dir, stem string) string {
	flacPath := filepath.Join(dir, stem+".flac")
	if f, err := os.Open(flacPath); err == nil {
		magic := make([]byte, 4)
		_, readErr := io.ReadFull(f, magic)
		f.Close()
		if readErr == nil && string(magic) == "fLaC" {
			return flacPath
		}
	}
	return filepath.Join(dir, stem+".wav")
}

// ConvertMeetingAudio encodes each WAV stem in dir to FLAC and removes the
// WAV after a successful encode. Failures keep the WAV and return warnings.
func ConvertMeetingAudio(dir string) []string {
	var warnings []string
	for _, stem := range []string{"mic", "system", "mixed"} {
		_ = os.Remove(filepath.Join(dir, stem+".flac.tmp"))
		wavPath := filepath.Join(dir, stem+".wav")
		if !fileExists(wavPath) {
			continue
		}
		flacPath := filepath.Join(dir, stem+".flac")
		if fileExists(flacPath) {
			if err := verifyFlacFile(flacPath, 0); err == nil {
				_ = os.Remove(wavPath)
				continue
			}
			_ = os.Remove(flacPath)
		}
		converted, err := ConvertWavToFlac(wavPath)
		if err != nil {
			warnings = append(warnings, fmt.Sprintf("Audio archive for %s audio: %s", stem, err))
			continue
		}
		if converted {
			_ = os.Remove(wavPath)
		}
	}
	return warnings
}

// ConvertWavToFlac encodes one WAV file to a sibling .flac file. The WAV
// stays in place; the caller removes it after success. Files under 16
// samples cannot form a valid FLAC frame, so they report converted=false
// and keep the WAV.
func ConvertWavToFlac(wavPath string) (bool, error) {
	src, err := openMono16(wavPath)
	if err != nil {
		return false, err
	}
	defer src.close()
	total, err := wavSampleCount(wavPath)
	if err != nil {
		return false, err
	}
	sizes := flacFrameSizes(total)
	if sizes == nil {
		return false, nil
	}
	flacPath := wavPath[:len(wavPath)-len(".wav")] + ".flac"
	tmpPath := flacPath + ".tmp"
	out, err := os.Create(tmpPath)
	if err != nil {
		return false, err
	}
	enc, encErr := newMonoEncoder(out, wavRate)
	if encErr != nil {
		out.Close()
		os.Remove(tmpPath)
		return false, encErr
	}
	fail := func(err error) (bool, error) {
		out.Close()
		os.Remove(tmpPath)
		return false, err
	}
	var pending []int32
	buf := make([]float32, mixBlock)
	fill := func(want int) error {
		for len(pending) < want {
			n, readErr := src.next(buf)
			for _, v := range buf[:n] {
				pending = append(pending, int32(toI16(v)))
			}
			if readErr == io.EOF || (n == 0 && readErr == nil) {
				break
			}
			if readErr != nil {
				return readErr
			}
		}
		return nil
	}
	for _, size := range sizes {
		if err := fill(size); err != nil {
			return fail(err)
		}
		if len(pending) < size {
			return fail(fmt.Errorf("unexpected end of %s", wavPath))
		}
		if err := writeFlacFrame(enc, pending[:size]); err != nil {
			return fail(err)
		}
		pending = pending[size:]
	}
	if err := enc.Close(); err != nil {
		out.Close()
		os.Remove(tmpPath)
		return false, err
	}
	if err := verifyFlacFile(tmpPath, total); err != nil {
		os.Remove(tmpPath)
		return false, err
	}
	if err := os.Rename(tmpPath, flacPath); err != nil {
		return false, err
	}
	return true, nil
}

// flacFrameSizes splits total samples into frames of at most flacBlock,
// each at least 16 samples. Nil means total cannot form a valid frame.
func flacFrameSizes(total int) []int {
	if total < 16 {
		return nil
	}
	var sizes []int
	for remaining := total; remaining > 0; {
		size := flacBlock
		if remaining <= flacBlock {
			size = remaining
		} else if remaining-size < 16 {
			size = remaining - 16
		}
		sizes = append(sizes, size)
		remaining -= size
	}
	return sizes
}

// wavSampleCount counts mono 16-bit samples from the physical file size,
// so an unfinalized header can never inflate the frame plan.
func wavSampleCount(path string) (int, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, err
	}
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	offset, err := dataOffset(f)
	if err != nil {
		return 0, err
	}
	if info.Size() <= offset {
		return 0, nil
	}
	return int((info.Size() - offset) / 2), nil
}

// verifyFlacFile decodes a FLAC file end to end and checks frame count
// and checksum. A want of 0 skips the count check.
func verifyFlacFile(path string, want int) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	stream, err := flac.New(f)
	if err != nil {
		return err
	}
	defer stream.Close()
	sum := md5.New()
	var count int
	for {
		fr, err := stream.ParseNext()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		fr.Hash(sum)
		if len(fr.Subframes) > 0 {
			count += fr.Subframes[0].NSamples
		}
	}
	if count == 0 {
		return fmt.Errorf("no audio frames in %s", path)
	}
	if want > 0 && count != want {
		return fmt.Errorf("sample count mismatch in %s: got %d want %d", path, count, want)
	}
	var zero [16]byte
	if !bytes.Equal(stream.Info.MD5sum[:], zero[:]) && !bytes.Equal(stream.Info.MD5sum[:], sum.Sum(nil)) {
		return fmt.Errorf("checksum mismatch in %s", path)
	}
	return nil
}

func newMonoEncoder(w io.Writer, sampleRate uint32) (*flac.Encoder, error) {
	info := &meta.StreamInfo{
		BlockSizeMin:  16,
		BlockSizeMax:  flacBlock,
		SampleRate:    sampleRate,
		NChannels:     1,
		BitsPerSample: 16,
	}
	enc, err := flac.NewEncoder(w, info)
	if err != nil {
		return nil, err
	}
	enc.EnablePredictionAnalysis(true)
	return enc, nil
}

func writeFlacFrame(enc *flac.Encoder, samples []int32) error {
	f := &frame.Frame{
		Header: frame.Header{
			BlockSize:     uint16(len(samples)),
			BitsPerSample: 16,
			Channels:      frame.ChannelsMono,
		},
		Subframes: []*frame.Subframe{{
			SubHeader: frame.SubHeader{Pred: frame.PredVerbatim},
			Samples:   samples,
			NSamples:  len(samples),
		}},
	}
	return enc.WriteFrame(f)
}

// decodeFlacReader decodes a FLAC stream as mono float samples. Multi-channel
// input is averaged, same as the WAV reader.
func decodeFlacReader(r io.Reader) (uint32, []float32, error) {
	stream, err := flac.New(r)
	if err != nil {
		return 0, nil, err
	}
	rate := stream.Info.SampleRate
	scale := float64(int64(1) << (stream.Info.BitsPerSample - 1))
	var out []float32
	if stream.Info.NSamples > 0 {
		out = make([]float32, 0, stream.Info.NSamples)
	}
	for {
		f, err := stream.ParseNext()
		if err == io.EOF {
			break
		}
		if err != nil {
			return 0, nil, err
		}
		if len(f.Subframes) == 0 {
			continue
		}
		n := f.Subframes[0].NSamples
		ch := float64(len(f.Subframes))
		for i := range n {
			var acc float64
			for _, sub := range f.Subframes {
				if i < len(sub.Samples) {
					acc += float64(sub.Samples[i]) / scale
				}
			}
			out = append(out, float32(acc/ch))
		}
	}
	return rate, out, nil
}

// TranscodeFlacToWav streams a FLAC file to a PCM16 mono WAV file.
// Memory stays frame-sized regardless of meeting length.
func TranscodeFlacToWav(srcPath, dstPath string) error {
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer src.Close()
	stream, err := flac.New(src)
	if err != nil {
		return err
	}
	rate := stream.Info.SampleRate
	dst, err := os.Create(dstPath)
	if err != nil {
		return err
	}
	defer dst.Close()
	scale := float64(int64(1) << (stream.Info.BitsPerSample - 1))
	var written int64
	writeFrame := func(f *frame.Frame) error {
		if len(f.Subframes) == 0 {
			return nil
		}
		n := f.Subframes[0].NSamples
		ch := float64(len(f.Subframes))
		buf := make([]byte, 0, n*2)
		var scratch [2]byte
		for i := range n {
			var acc float64
			for _, sub := range f.Subframes {
				if i < len(sub.Samples) {
					acc += float64(sub.Samples[i]) / scale
				}
			}
			v := int16(math.Round((acc / ch) * 32767))
			binary.LittleEndian.PutUint16(scratch[:], uint16(v))
			buf = append(buf, scratch[:]...)
		}
		if _, err := dst.Write(buf); err != nil {
			return err
		}
		written += int64(len(buf))
		return nil
	}
	// Placeholder header; sizes are rewritten after streaming.
	if _, err := dst.Write(make([]byte, 44)); err != nil {
		return err
	}
	for {
		f, err := stream.ParseNext()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if err := writeFrame(f); err != nil {
			return err
		}
	}
	header := make([]byte, 44)
	copy(header[0:4], "RIFF")
	binary.LittleEndian.PutUint32(header[4:8], uint32(36+written))
	copy(header[8:12], "WAVE")
	copy(header[12:16], "fmt ")
	binary.LittleEndian.PutUint32(header[16:20], 16)
	binary.LittleEndian.PutUint16(header[20:22], 1)
	binary.LittleEndian.PutUint16(header[22:24], 1)
	binary.LittleEndian.PutUint32(header[24:28], rate)
	binary.LittleEndian.PutUint32(header[28:32], rate*2)
	binary.LittleEndian.PutUint16(header[32:34], 2)
	binary.LittleEndian.PutUint16(header[34:36], 16)
	copy(header[36:40], "data")
	binary.LittleEndian.PutUint32(header[40:44], uint32(written))
	if _, err := dst.Seek(0, io.SeekStart); err != nil {
		return err
	}
	if _, err := dst.Write(header); err != nil {
		return err
	}
	return dst.Close()
}

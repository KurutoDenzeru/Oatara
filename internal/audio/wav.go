package audio

// Mono 16-bit WAV read and write.
// Recording streams straight to disk so a long meeting never sits in memory.
// The header keeps zero sizes until Finish, so a killed writer leaves a
// repairable file, same as the Rust writer.

import (
	"bufio"
	"encoding/binary"
	"fmt"
	"io"
	"math"
	"os"
)

func toI16(sample float32) int16 {
	if sample > 1 {
		sample = 1
	} else if sample < -1 {
		sample = -1
	}
	v := sample * 32767
	if v >= 0 {
		v += 0.5
	} else {
		v -= 0.5
	}
	return int16(v)
}

// monoWriter streams one capture Source to disk.
type monoWriter struct {
	f         *os.File
	w         *bufio.Writer
	dataBytes uint64
	rate      uint32
	done      bool
}

func newMonoWriter(path string, sampleRate uint32) (*monoWriter, error) {
	f, err := os.Create(path)
	if err != nil {
		return nil, err
	}
	mw := &monoWriter{f: f, w: bufio.NewWriterSize(f, 64*1024), rate: sampleRate}
	if err := mw.writeHeader(); err != nil {
		f.Close()
		return nil, err
	}
	return mw, nil
}

func (mw *monoWriter) writeHeader() error {
	hdr := make([]byte, 44)
	copy(hdr[0:4], "RIFF")
	// riff size at 4 stays 0 until Finish.
	copy(hdr[8:12], "WAVE")
	copy(hdr[12:16], "fmt ")
	binary.LittleEndian.PutUint32(hdr[16:20], 16)
	binary.LittleEndian.PutUint16(hdr[20:22], 1) // PCM
	binary.LittleEndian.PutUint16(hdr[22:24], 1) // mono
	binary.LittleEndian.PutUint32(hdr[24:28], mw.rate)
	binary.LittleEndian.PutUint32(hdr[28:32], mw.rate*2)
	binary.LittleEndian.PutUint16(hdr[32:34], 2)
	binary.LittleEndian.PutUint16(hdr[34:36], 16)
	copy(hdr[36:40], "data")
	// data size at 40 stays 0 until Finish.
	_, err := mw.w.Write(hdr)
	return err
}

func (mw *monoWriter) write(samples []float32) error {
	buf := make([]byte, 0, len(samples)*2)
	var b [2]byte
	for _, s := range samples {
		binary.LittleEndian.PutUint16(b[:], uint16(toI16(s)))
		buf = append(buf, b[0], b[1])
	}
	if _, err := mw.w.Write(buf); err != nil {
		return err
	}
	mw.dataBytes += uint64(len(samples) * 2)
	return nil
}

func (mw *monoWriter) finish() error {
	if mw.done {
		return nil
	}
	mw.done = true
	if err := mw.w.Flush(); err != nil {
		mw.f.Close()
		return err
	}
	var b [4]byte
	binary.LittleEndian.PutUint32(b[:], uint32(36+mw.dataBytes))
	if _, err := mw.f.WriteAt(b[:], 4); err != nil {
		mw.f.Close()
		return err
	}
	binary.LittleEndian.PutUint32(b[:], uint32(mw.dataBytes))
	if _, err := mw.f.WriteAt(b[:], 40); err != nil {
		mw.f.Close()
		return err
	}
	return mw.f.Close()
}

// WriteMono is the batch form used by tests and one-shot tooling.
func WriteMono(path string, sampleRate uint32, samples []float32) error {
	mw, err := newMonoWriter(path, sampleRate)
	if err != nil {
		return err
	}
	if err := mw.write(samples); err != nil {
		return err
	}
	return mw.finish()
}

// WAVWriter streams mono PCM to disk as samples arrive. Every Write flushes
// so a crash leaves a repairable file with at most one chunk missing.
type WAVWriter struct {
	mw *monoWriter
}

// NewWAVWriter creates a WAV file and writes its header immediately.
func NewWAVWriter(path string, sampleRate uint32) (*WAVWriter, error) {
	mw, err := newMonoWriter(path, sampleRate)
	if err != nil {
		return nil, err
	}
	if err := os.Chmod(path, 0o600); err != nil {
		_ = mw.f.Close()
		return nil, err
	}
	if err := mw.w.Flush(); err != nil {
		_ = mw.f.Close()
		return nil, err
	}
	return &WAVWriter{mw: mw}, nil
}

// Write appends one block of mono samples and flushes it to disk.
func (w *WAVWriter) Write(samples []float32) error {
	if w == nil || len(samples) == 0 {
		return nil
	}
	if err := w.mw.write(samples); err != nil {
		return err
	}
	return w.mw.w.Flush()
}

// Close patches the RIFF sizes and closes the file.
func (w *WAVWriter) Close() error {
	if w == nil {
		return nil
	}
	return w.mw.finish()
}

type wavSpec struct {
	format   uint16 // 1 PCM int, 3 float
	channels int
	rate     uint32
	bits     int
	dataOff  int64
	dataLen  int64
}

func parseWavHeader(f *os.File) (wavSpec, error) {
	var spec wavSpec
	hdr := make([]byte, 12)
	if _, err := io.ReadFull(f, hdr); err != nil {
		return spec, err
	}
	if string(hdr[0:4]) != "RIFF" || string(hdr[8:12]) != "WAVE" {
		return spec, fmt.Errorf("not a WAV file")
	}
	for {
		var chunk [8]byte
		if _, err := io.ReadFull(f, chunk[:]); err != nil {
			return spec, err
		}
		size := int64(binary.LittleEndian.Uint32(chunk[4:8]))
		switch string(chunk[0:4]) {
		case "fmt ":
			body := make([]byte, size)
			if _, err := io.ReadFull(f, body); err != nil {
				return spec, err
			}
			if len(body) >= 16 {
				spec.format = binary.LittleEndian.Uint16(body[0:2])
				spec.channels = int(binary.LittleEndian.Uint16(body[2:4]))
				spec.rate = binary.LittleEndian.Uint32(body[4:8])
				spec.bits = int(binary.LittleEndian.Uint16(body[14:16]))
			}
			if size%2 == 1 {
				if _, err := f.Seek(1, io.SeekCurrent); err != nil {
					return spec, err
				}
			}
		case "data":
			pos, err := f.Seek(0, io.SeekCurrent)
			if err != nil {
				return spec, err
			}
			spec.dataOff = pos
			spec.dataLen = size
			return spec, nil
		default:
			skip := size + size%2
			if _, err := f.Seek(skip, io.SeekCurrent); err != nil {
				return spec, err
			}
		}
	}
}

// ReadMono reads any WAV as mono f32. Multi-channel input is averaged.
// A trailing partial frame is dropped, same as the Rust reader.
// A FLAC stream (detected by magic bytes) decodes through the FLAC reader.
func ReadMono(path string) (uint32, []float32, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, nil, err
	}
	defer f.Close()
	magic := make([]byte, 4)
	if _, err := io.ReadFull(f, magic); err == nil && string(magic) == "fLaC" {
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return 0, nil, err
		}
		return decodeFlacReader(f)
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, nil, err
	}
	spec, err := parseWavHeader(f)
	if err != nil {
		return 0, nil, err
	}
	if spec.channels < 1 {
		spec.channels = 1
	}
	raw, err := io.ReadAll(f)
	if err != nil {
		return 0, nil, err
	}
	if spec.dataLen > 0 && int64(len(raw)) > spec.dataLen {
		raw = raw[:spec.dataLen]
	}
	mono := decodeMono(raw, spec)
	return spec.rate, mono, nil
}

func decodeMono(raw []byte, spec wavSpec) []float32 {
	ch := spec.channels
	mono := []float32{}
	var acc float64
	count := 0
	push := func(v float64) {
		acc += v
		count++
		if count == ch {
			mono = append(mono, float32(acc/float64(ch)))
			acc = 0
			count = 0
		}
	}
	if spec.format == 3 {
		// float32 samples
		for i := 0; i+4 <= len(raw); i += 4 {
			bits := binary.LittleEndian.Uint32(raw[i:])
			push(float64(float32FromBits(bits)))
		}
		return mono
	}
	bytesPer := spec.bits / 8
	if bytesPer < 1 {
		bytesPer = 2
	}
	scale := float64(int64(1) << (spec.bits - 1))
	for i := 0; i+bytesPer <= len(raw); i += bytesPer {
		var v int64
		switch spec.bits {
		case 8:
			v = int64(raw[i]) - 128
		case 16:
			v = int64(int16(binary.LittleEndian.Uint16(raw[i:])))
		case 24:
			v = int64(raw[i]) | int64(raw[i+1])<<8 | int64(raw[i+2])<<16
			if v&0x800000 != 0 {
				v -= 1 << 24
			}
		default:
			v = int64(int32(binary.LittleEndian.Uint32(raw[i:])))
		}
		push(float64(v) / scale)
	}
	return mono
}

func float32FromBits(b uint32) float32 {
	return math.Float32frombits(b)
}

// DataOffset returns the byte offset of the first sample. It walks the RIFF
// chunks, so it works on a file whose writer never patched the sizes.
func dataOffset(f *os.File) (int64, error) {
	header := make([]byte, 12)
	if _, err := io.ReadFull(f, header); err != nil {
		return 0, err
	}
	if string(header[0:4]) != "RIFF" || string(header[8:12]) != "WAVE" {
		return 0, fmt.Errorf("not a WAV file")
	}
	position := int64(12)
	for {
		var chunk [8]byte
		if _, err := io.ReadFull(f, chunk[:]); err != nil {
			return 0, err
		}
		size := int64(binary.LittleEndian.Uint32(chunk[4:8]))
		if string(chunk[0:4]) == "data" {
			return position + 8, nil
		}
		position += 8 + size + (size & 1)
		if _, err := f.Seek(position, io.SeekStart); err != nil {
			return 0, err
		}
	}
}

// DeclaredDataBytes returns data bytes claimed by the header. Zero means the
// writer never finalized the file.
func DeclaredDataBytes(path string) (uint64, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	offset, err := dataOffset(f)
	if err != nil {
		return 0, err
	}
	if _, err := f.Seek(offset-4, io.SeekStart); err != nil {
		return 0, err
	}
	var b [4]byte
	if _, err := io.ReadFull(f, b[:]); err != nil {
		return 0, err
	}
	return uint64(binary.LittleEndian.Uint32(b[:])), nil
}

// RepairHeader fixes the sizes of a WAV whose writer died before its final
// flush. Returns the number of data bytes after the repair.
func RepairHeader(path string) (uint64, error) {
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return 0, err
	}
	total := info.Size()
	offset, err := dataOffset(f)
	if err != nil {
		return 0, err
	}
	if total < offset {
		return 0, fmt.Errorf("WAV file is shorter than its header")
	}
	dataBytes := uint32((total - offset) &^ 1)
	finalSize := offset + int64(dataBytes)
	var b [4]byte
	binary.LittleEndian.PutUint32(b[:], uint32(finalSize-8))
	if _, err := f.WriteAt(b[:], 4); err != nil {
		return 0, err
	}
	binary.LittleEndian.PutUint32(b[:], dataBytes)
	if _, err := f.WriteAt(b[:], offset-4); err != nil {
		return 0, err
	}
	if total > finalSize {
		if err := f.Truncate(finalSize); err != nil {
			return 0, err
		}
	}
	return uint64(dataBytes), nil
}

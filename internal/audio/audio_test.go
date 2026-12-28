package audio

import (
	"math"
	"os"
	"path/filepath"
	"testing"
)

func sine(freq float64, rate uint32, ms uint32) []float32 {
	n := int(float64(rate) * float64(ms) / 1000.0)
	out := make([]float32, n)
	for i := 0; i < n; i++ {
		out[i] = float32(math.Sin(2 * math.Pi * freq * float64(i) / float64(rate)))
	}
	return out
}

func TestResampleOutputLengthTracksRatio(t *testing.T) {
	out := Resample(sine(440, 48000, 1000), 48000, 16000)
	if math.Abs(float64(len(out))-16000) >= 40 {
		t.Fatalf("got %d samples, want about 16000", len(out))
	}
}

func TestResampleChunkedMatchesSinglePass(t *testing.T) {
	input := sine(1000, 48000, 300)
	oneShot := Resample(input, 48000, 16000)
	rs := newResampler(48000, 16000)
	chunked := []float32{}
	for i := 0; i < len(input); i += 97 {
		end := i + 97
		if end > len(input) {
			end = len(input)
		}
		rs.process(input[i:end], &chunked)
	}
	rs.flush(&chunked)
	if len(oneShot) != len(chunked) {
		t.Fatalf("lengths differ: %d vs %d", len(oneShot), len(chunked))
	}
	for i := range oneShot {
		if math.Abs(float64(oneShot[i]-chunked[i])) >= 1e-6 {
			t.Fatalf("sample %d differs: %v vs %v", i, oneShot[i], chunked[i])
		}
	}
}

func TestResamplePassbandKeepsAmplitude(t *testing.T) {
	input := sine(1000, 48000, 500)
	out := Resample(input, 48000, 16000)
	ratio := RMSLevel(out[700:]) / RMSLevel(input[2000:])
	if math.Abs(float64(ratio)-1.0) >= 0.05 {
		t.Fatalf("rms ratio %v", ratio)
	}
}

func TestResampleAttenuatesAboveNyquist(t *testing.T) {
	out := Resample(sine(10000, 48000, 500), 48000, 16000)
	if got := RMSLevel(out[700:]); got >= 0.05 {
		t.Fatalf("leaked energy %v", got)
	}
}

func TestResampleUpsamplingKeepsSignal(t *testing.T) {
	input := sine(500, 16000, 200)
	out := Resample(input, 16000, 48000)
	if math.Abs(float64(len(out)-9600)) >= 60 {
		t.Fatalf("got %d samples, want about 9600", len(out))
	}
	if diff := math.Abs(float64(RMSLevel(out[1000:]) - RMSLevel(input[200:]))); diff >= 0.02 {
		t.Fatalf("rms diff %v", diff)
	}
}

func TestResampleSameRateIsIdentity(t *testing.T) {
	input := sine(440, 16000, 50)
	out := Resample(input, 16000, 16000)
	if len(out) != len(input) {
		t.Fatalf("length changed")
	}
	for i := range input {
		if out[i] != input[i] {
			t.Fatalf("sample %d changed", i)
		}
	}
}

func writeSource(t *testing.T, dir, name string, samples []float32) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := WriteMono(path, wavRate, samples); err != nil {
		t.Fatal(err)
	}
	return path
}

func readSource(t *testing.T, path string) []float32 {
	t.Helper()
	_, samples, err := ReadMono(path)
	if err != nil {
		t.Fatal(err)
	}
	return samples
}

func approx(t *testing.T, got, want float32) {
	t.Helper()
	if math.Abs(float64(got-want)) >= 1e-3 {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestMixSumsBothSources(t *testing.T) {
	dir := t.TempDir()
	a := writeSource(t, dir, "a.wav", []float32{0.25, 0.5, -0.5})
	b := writeSource(t, dir, "b.wav", []float32{0.25, -0.25, 0})
	out := filepath.Join(dir, "out.wav")
	count, err := MixFiles(&a, &b, out, 1.0)
	if err != nil {
		t.Fatal(err)
	}
	if count != 3 {
		t.Fatalf("count = %d, want 3", count)
	}
	samples := readSource(t, out)
	approx(t, samples[0], 0.5)
	approx(t, samples[1], 0.25)
	approx(t, samples[2], -0.5)
}

func TestMixClamps(t *testing.T) {
	dir := t.TempDir()
	a := writeSource(t, dir, "a.wav", []float32{0.9, -0.9})
	out := filepath.Join(dir, "out.wav")
	if _, err := MixFiles(&a, &a, out, 1.0); err != nil {
		t.Fatal(err)
	}
	samples := readSource(t, out)
	approx(t, samples[0], 1.0)
	approx(t, samples[1], -1.0)
}

func TestMixPadsShorterSource(t *testing.T) {
	dir := t.TempDir()
	a := writeSource(t, dir, "a.wav", []float32{0.2})
	b := writeSource(t, dir, "b.wav", []float32{0.1, 0.1, 0.1})
	out := filepath.Join(dir, "out.wav")
	count, err := MixFiles(&a, &b, out, 1.0)
	if err != nil {
		t.Fatal(err)
	}
	if count != 3 {
		t.Fatalf("count = %d, want 3", count)
	}
	samples := readSource(t, out)
	approx(t, samples[0], 0.3)
	approx(t, samples[2], 0.1)
}

func TestMixHandlesMissingSource(t *testing.T) {
	dir := t.TempDir()
	a := writeSource(t, dir, "a.wav", []float32{0.4, -0.4})
	out := filepath.Join(dir, "out.wav")
	count, err := MixFiles(&a, nil, out, 0.5)
	if err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("count = %d, want 2", count)
	}
	approx(t, readSource(t, out)[0], 0.2)
}

func TestNormalizePeak(t *testing.T) {
	dir := t.TempDir()
	quiet := writeSource(t, dir, "quiet.wav", []float32{0.02, -0.04, 0.03})
	gain, err := NormalizePeak(quiet, 0.89, 8.0)
	if err != nil {
		t.Fatal(err)
	}
	if gain != 8.0 {
		t.Fatalf("gain = %v, want cap 8", gain)
	}
	peak := float32(0)
	for _, s := range readSource(t, quiet) {
		if a := absf(s); a > peak {
			peak = a
		}
	}
	if math.Abs(float64(peak-0.32)) >= 0.02 {
		t.Fatalf("peak was %v", peak)
	}

	loud := writeSource(t, dir, "loud.wav", []float32{0.5, -0.95})
	gain, err = NormalizePeak(loud, 0.89, 8.0)
	if err != nil {
		t.Fatal(err)
	}
	if gain != 1.0 {
		t.Fatalf("loud gain = %v, want 1", gain)
	}

	silent := writeSource(t, dir, "silent.wav", []float32{0, 0})
	gain, err = NormalizePeak(silent, 0.89, 8.0)
	if err != nil {
		t.Fatal(err)
	}
	if gain != 1.0 {
		t.Fatalf("silent gain = %v, want 1", gain)
	}
}

func TestWavRoundTripAndRepair(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "tone.wav")
	in := []float32{0, 0.5, -0.5, 0.25}
	if err := WriteMono(path, wavRate, in); err != nil {
		t.Fatal(err)
	}
	rate, out := func() (uint32, []float32) {
		r, s, err := ReadMono(path)
		if err != nil {
			t.Fatal(err)
		}
		return r, s
	}()
	if rate != wavRate {
		t.Fatalf("rate = %d", rate)
	}
	if len(out) != len(in) {
		t.Fatalf("samples = %d, want %d", len(out), len(in))
	}
	for i := range in {
		approx(t, out[i], in[i])
	}

	// Simulate a killed writer: zero both size fields, then repair.
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		t.Fatal(err)
	}
	zeros := []byte{0, 0, 0, 0}
	if _, err := f.WriteAt(zeros, 4); err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteAt(zeros, 40); err != nil {
		t.Fatal(err)
	}
	f.Close()
	declared, err := DeclaredDataBytes(path)
	if err != nil {
		t.Fatal(err)
	}
	if declared != 0 {
		t.Fatalf("declared = %d, want 0", declared)
	}
	bytes, err := RepairHeader(path)
	if err != nil {
		t.Fatal(err)
	}
	if bytes != 8 {
		t.Fatalf("repaired bytes = %d, want 8", bytes)
	}
	if got := readSource(t, path); len(got) != 4 {
		t.Fatalf("after repair samples = %d, want 4", len(got))
	}
}

func TestWAVWriterStreamsAndRepairs(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "stream.wav")
	w, err := NewWAVWriter(path, wavRate)
	if err != nil {
		t.Fatal(err)
	}
	in := []float32{0, 0.5, -0.5, 0.25}
	if err := w.Write(in[:2]); err != nil {
		t.Fatal(err)
	}
	if err := w.Write(in[2:]); err != nil {
		t.Fatal(err)
	}
	// Header sizes stay zero while the writer is open, so repair can recover it.
	if declared, err := DeclaredDataBytes(path); err != nil || declared != 0 {
		t.Fatalf("declared = %d, err = %v; want 0", declared, err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o, want 600", info.Mode().Perm())
	}
	rate, out, err := ReadMono(path)
	if err != nil {
		t.Fatal(err)
	}
	if rate != wavRate || len(out) != len(in) {
		t.Fatalf("rate = %d, samples = %d; want %d, %d", rate, len(out), wavRate, len(in))
	}
	for i := range in {
		approx(t, out[i], in[i])
	}
}

func TestSinkWritesResampledAudio(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "mic.flac")
	s, err := newSourceSink(&path)
	if err != nil {
		t.Fatal(err)
	}
	samples := make([]float32, 4800)
	for i := range samples {
		samples[i] = float32(math.Sin(float64(i)*0.001)) * 0.5
	}
	if err := s.push(Chunk{Source: micSource, SampleRate: 48000, Samples: samples}); err != nil {
		t.Fatal(err)
	}
	if err := s.finish(); err != nil {
		t.Fatal(err)
	}
	rate, written, err := ReadMono(path)
	if err != nil {
		t.Fatal(err)
	}
	if rate != wavRate {
		t.Fatalf("rate = %d", rate)
	}
	if math.Abs(float64(len(written)-1600)) >= 20 {
		t.Fatalf("written = %d, want about 1600", len(written))
	}
}

func TestSinkIgnoresDisabledSource(t *testing.T) {
	s, err := newSourceSink(nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.push(Chunk{Source: micSource, SampleRate: 48000, Samples: []float32{0.1}}); err != nil {
		t.Fatal(err)
	}
	if err := s.finish(); err != nil {
		t.Fatal(err)
	}
	if s.samples != 0 {
		t.Fatalf("samples = %d, want 0", s.samples)
	}
}

func TestRecoverRecordingNeverMixed(t *testing.T) {
	dir := t.TempDir()
	samples := make([]float32, 32)
	for i := range samples {
		samples[i] = 0.01
	}
	writeSource(t, dir, "mic.wav", samples)
	writeSource(t, dir, "system.wav", samples)
	count, err := RecoverRecording(dir)
	if err != nil {
		t.Fatal(err)
	}
	if count != 32 {
		t.Fatalf("count = %d, want 32", count)
	}
	mixed := readSource(t, SourcePath(dir, "mixed"))
	if len(mixed) != 32 {
		t.Fatalf("mixed samples = %d, want 32", len(mixed))
	}
	// Recovery lifts quiet sources before the mix. Mic gain caps at 8, system at 4.
	approx(t, mixed[0], 0.0961)
	if got := SourcePath(dir, "mixed"); filepath.Ext(got) != ".flac" {
		t.Fatalf("mixed source = %q, want FLAC", got)
	}
}

func TestLiveBufferWindow(t *testing.T) {
	buf := newLiveBuffer()
	buf.append([]float32{0.1, -0.2, 0.3})
	buf.append([]float32{0.4})
	base, total := buf.bounds()
	if base != 0 || total != 4 {
		t.Fatalf("bounds = %d, %d; want 0, 4", base, total)
	}
	window, ok := buf.window(1, 4)
	if !ok {
		t.Fatal("window dropped")
	}
	if len(window) != 4 {
		t.Fatalf("window len = %d", len(window))
	}
	approx(t, window[0], -0.2)
	approx(t, window[2], 0.4)
	approx(t, window[3], 0)
	big := make([]float32, 3*buf.keep)
	buf.append(big)
	base, _ = buf.bounds()
	if base == 0 {
		t.Fatal("expected retention to advance base")
	}
	if _, ok := buf.window(0, 1); ok {
		t.Fatal("window before base should be rejected")
	}
}

func TestLiveFrameHasSpeech(t *testing.T) {
	if liveFrameHasSpeech(nil) {
		t.Fatal("empty frame reported speech")
	}
	if liveFrameHasSpeech(make([]float32, 1600)) {
		t.Fatal("silent frame reported speech")
	}
	loud := make([]float32, 1600)
	for i := range loud {
		loud[i] = 0.2
	}
	if !liveFrameHasSpeech(loud) {
		t.Fatal("loud frame missed speech")
	}
}

func TestInputDevicesSortedNoPanic(t *testing.T) {
	names := InputDevices()
	if len(names) >= 64 {
		t.Fatalf("unexpected device count: %d", len(names))
	}
	for i := 1; i < len(names); i++ {
		if names[i] < names[i-1] {
			t.Fatalf("names not sorted: %v", names)
		}
	}
}

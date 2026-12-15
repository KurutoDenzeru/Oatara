package audio

import (
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestFlacRoundTrip(t *testing.T) {
	dir := t.TempDir()
	samples := make([]float32, 0, 32000)
	for i := range 32000 {
		samples = append(samples, float32(0.5*math.Sin(2*math.Pi*440*float64(i)/16000)))
	}
	wavPath := filepath.Join(dir, "mixed.wav")
	if err := WriteMono(wavPath, wavRate, samples); err != nil {
		t.Fatal(err)
	}
	flacPath := filepath.Join(dir, "mixed.flac")
	if converted, err := ConvertWavToFlac(wavPath); err != nil || !converted {
		t.Fatalf("convert = %v, %v", converted, err)
	}
	_, got, err := ReadMono(flacPath)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != len(samples) {
		t.Fatalf("len = %d, want %d", len(got), len(samples))
	}
	for i := range samples {
		if math.Abs(float64(got[i]-samples[i])) > 1.0/32768 {
			t.Fatalf("sample %d = %v, want %v", i, got[i], samples[i])
		}
	}
	wavInfo, _ := os.Stat(wavPath)
	flacInfo, _ := os.Stat(flacPath)
	if flacInfo.Size() >= wavInfo.Size() {
		t.Fatalf("flac size %d not smaller than wav size %d", flacInfo.Size(), wavInfo.Size())
	}
	if got := SourcePath(dir, "mixed"); got != flacPath {
		t.Fatalf("SourcePath = %q, want %q", got, flacPath)
	}
	if ffmpeg, err := exec.LookPath("ffmpeg"); err == nil {
		out := filepath.Join(dir, "ffmpeg-out.wav")
		cmd := exec.Command(ffmpeg, "-v", "error", "-i", flacPath, "-y", out)
		if stdout, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("ffmpeg decode: %v %s", err, stdout)
		}
		if info, err := os.Stat(out); err != nil || info.Size() == 0 {
			t.Fatalf("ffmpeg output missing: %v", err)
		}
	}
}

func TestTranscodeFlacToWav(t *testing.T) {
	dir := t.TempDir()
	samples := make([]float32, 0, 16000)
	for i := range 16000 {
		samples = append(samples, float32(0.25*math.Sin(2*math.Pi*220*float64(i)/16000)))
	}
	wavPath := filepath.Join(dir, "mixed.wav")
	if err := WriteMono(wavPath, wavRate, samples); err != nil {
		t.Fatal(err)
	}
	flacPath := filepath.Join(dir, "mixed.flac")
	if converted, err := ConvertWavToFlac(wavPath); err != nil || !converted {
		t.Fatalf("convert = %v, %v", converted, err)
	}
	backPath := filepath.Join(dir, "mixed.playback.wav")
	if err := TranscodeFlacToWav(flacPath, backPath); err != nil {
		t.Fatal(err)
	}
	rate, got, err := ReadMono(backPath)
	if err != nil {
		t.Fatal(err)
	}
	if rate != wavRate {
		t.Fatalf("rate = %d, want %d", rate, wavRate)
	}
	if len(got) != len(samples) {
		t.Fatalf("len = %d, want %d", len(got), len(samples))
	}
	for i := range samples {
		if math.Abs(float64(got[i]-samples[i])) > 0.01 {
			t.Fatalf("sample %d = %f, want %f", i, got[i], samples[i])
		}
	}
}

func TestConvertMeetingAudio(t *testing.T) {
	dir := t.TempDir()
	samples := make([]float32, 0, 64)
	for i := range 64 {
		samples = append(samples, float32(0.25*math.Sin(float64(i))))
	}
	for _, stem := range []string{"mic", "mixed"} {
		if err := WriteMono(filepath.Join(dir, stem+".wav"), wavRate, samples); err != nil {
			t.Fatal(err)
		}
	}
	warnings := ConvertMeetingAudio(dir)
	if len(warnings) != 0 {
		t.Fatalf("warnings = %v", warnings)
	}
	for _, stem := range []string{"mic", "mixed"} {
		if _, err := os.Stat(filepath.Join(dir, stem+".wav")); !os.IsNotExist(err) {
			t.Fatalf("%s.wav still present", stem)
		}
		if _, err := os.Stat(filepath.Join(dir, stem+".flac")); err != nil {
			t.Fatalf("%s.flac missing: %v", stem, err)
		}
	}
	if got := SourcePath(dir, "system"); got != filepath.Join(dir, "system.flac") {
		t.Fatalf("SourcePath fallback = %q, want .flac", got)
	}
}

func TestFlacFrameSizes(t *testing.T) {
	if got := flacFrameSizes(15); got != nil {
		t.Fatalf("15 samples = %v, want nil", got)
	}
	cases := map[int][]int{
		16:   {16},
		4097: {4081, 16},
		8200: {4096, 4088, 16},
	}
	for total, want := range cases {
		got := flacFrameSizes(total)
		if len(got) != len(want) {
			t.Fatalf("%d samples = %v, want %v", total, got, want)
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatalf("%d samples = %v, want %v", total, got, want)
			}
		}
	}
	sum := 0
	for _, size := range flacFrameSizes(100000) {
		if size < 16 || size > flacBlock {
			t.Fatalf("frame size %d out of range", size)
		}
		sum += size
	}
	if sum != 100000 {
		t.Fatalf("sum = %d, want 100000", sum)
	}
}

func TestConvertKeepsTinyWav(t *testing.T) {
	dir := t.TempDir()
	if err := WriteMono(filepath.Join(dir, "mic.wav"), wavRate, []float32{0.5, -0.5}); err != nil {
		t.Fatal(err)
	}
	if warnings := ConvertMeetingAudio(dir); len(warnings) != 0 {
		t.Fatalf("warnings = %v", warnings)
	}
	if _, err := os.Stat(filepath.Join(dir, "mic.wav")); err != nil {
		t.Fatalf("tiny wav removed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "mic.flac")); !os.IsNotExist(err) {
		t.Fatalf("tiny flac created: %v", err)
	}
}

func TestVerifyFlacRejectsCorrupt(t *testing.T) {
	dir := t.TempDir()
	samples := make([]float32, 0, 1000)
	for i := range 1000 {
		samples = append(samples, float32(0.25*math.Sin(float64(i)/10)))
	}
	wavPath := filepath.Join(dir, "tone.wav")
	if err := WriteMono(wavPath, wavRate, samples); err != nil {
		t.Fatal(err)
	}
	flacPath := filepath.Join(dir, "tone.flac")
	if converted, err := ConvertWavToFlac(wavPath); err != nil || !converted {
		t.Fatalf("convert = %v, %v", converted, err)
	}
	if err := verifyFlacFile(flacPath, len(samples)); err != nil {
		t.Fatalf("valid flac rejected: %v", err)
	}
	raw, err := os.ReadFile(flacPath)
	if err != nil {
		t.Fatal(err)
	}
	raw[len(raw)/2] ^= 0xff
	if err := os.WriteFile(flacPath, raw, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := verifyFlacFile(flacPath, len(samples)); err == nil {
		t.Fatal("corrupt flac accepted")
	}
	if got := SourcePath(dir, "tone"); got != flacPath {
		t.Fatalf("SourcePath = %q, want %q", got, flacPath)
	}
}

func TestFlacWriterRecoversUnfinishedStream(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "mic.flac")
	writer, err := newFlacWriter(path, wavRate)
	if err != nil {
		t.Fatal(err)
	}
	samples := make([]float32, 10000)
	for i := range samples {
		samples[i] = float32(0.25 * math.Sin(float64(i)/10))
	}
	if err := writer.write(samples); err != nil {
		t.Fatal(err)
	}
	// Simulate a crash before finish: header sizes stay zero and the tail
	// block never reaches disk.
	if err := writer.f.Close(); err != nil {
		t.Fatal(err)
	}
	writer.done = true
	count, err := finalizeFlac(path)
	if err != nil {
		t.Fatal(err)
	}
	if count != 8192 {
		t.Fatalf("recovered count = %d, want 8192", count)
	}
	if err := verifyFlacFile(path, int(count)); err != nil {
		t.Fatalf("recovered archive invalid: %v", err)
	}
	rate, got, err := ReadMono(path)
	if err != nil {
		t.Fatal(err)
	}
	if rate != wavRate || uint64(len(got)) != count {
		t.Fatalf("read rate=%d len=%d, want %d", rate, len(got), count)
	}
}

func TestRecoverRecordingFromUnfinishedFlac(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "mic.flac")
	writer, err := newFlacWriter(path, wavRate)
	if err != nil {
		t.Fatal(err)
	}
	samples := make([]float32, 4200)
	for i := range samples {
		samples[i] = float32(0.02 * math.Sin(float64(i)/5))
	}
	if err := writer.write(samples); err != nil {
		t.Fatal(err)
	}
	if err := writer.f.Close(); err != nil {
		t.Fatal(err)
	}
	writer.done = true
	count, err := RecoverRecording(dir)
	if err != nil {
		t.Fatal(err)
	}
	if count == 0 || count > uint64(len(samples)) {
		t.Fatalf("recovered count = %d", count)
	}
	mixed := SourcePath(dir, "mixed")
	if filepath.Ext(mixed) != ".flac" {
		t.Fatalf("mixed source = %q, want FLAC", mixed)
	}
	if err := verifyFlacFile(mixed, int(count)); err != nil {
		t.Fatalf("mixed archive invalid: %v", err)
	}
}

func TestConvertUnfinalizedWav(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "mic.wav")
	mw, err := newMonoWriter(path, wavRate)
	if err != nil {
		t.Fatal(err)
	}
	samples := make([]float32, 0, 1000)
	for i := range 1000 {
		samples = append(samples, float32(0.25*math.Sin(float64(i)/10)))
	}
	if err := mw.write(samples); err != nil {
		t.Fatal(err)
	}
	if err := mw.w.Flush(); err != nil {
		t.Fatal(err)
	}
	if err := mw.f.Close(); err != nil {
		t.Fatal(err)
	}
	if warnings := ConvertMeetingAudio(dir); len(warnings) != 0 {
		t.Fatalf("warnings = %v", warnings)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("unfinalized wav still present: %v", err)
	}
	_, got, err := ReadMono(SourcePath(dir, "mic"))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != len(samples) {
		t.Fatalf("len = %d, want %d", len(got), len(samples))
	}
}

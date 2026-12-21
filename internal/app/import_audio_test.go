package app

import (
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"com.oatara.app/internal/audio"
)

func importTestSamples() []float32 {
	samples := make([]float32, 0, 16000)
	for i := range 16000 {
		samples = append(samples, float32(0.5*math.Sin(2*math.Pi*440*float64(i)/16000)))
	}
	return samples
}

func TestDecodeImportAudioWavAndFlac(t *testing.T) {
	dir := t.TempDir()
	samples := importTestSamples()
	wavPath := filepath.Join(dir, "tone.wav")
	if err := audio.WriteMono(wavPath, TargetRate, samples); err != nil {
		t.Fatal(err)
	}
	rate, got, err := decodeImportAudio(wavPath, ".wav")
	if err != nil {
		t.Fatal(err)
	}
	if rate != TargetRate || len(got) != len(samples) {
		t.Fatalf("wav decode rate=%d len=%d", rate, len(got))
	}
	flacPath := filepath.Join(dir, "tone.flac")
	if converted, err := audio.ConvertWavToFlac(wavPath); err != nil || !converted {
		t.Fatalf("convert = %v, %v", converted, err)
	}
	rate, got, err = decodeImportAudio(flacPath, ".flac")
	if err != nil {
		t.Fatal(err)
	}
	if rate != TargetRate || len(got) != len(samples) {
		t.Fatalf("flac decode rate=%d len=%d", rate, len(got))
	}
}

func TestDecodeImportAudioMP3AndM4A(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg not installed")
	}
	dir := t.TempDir()
	samples := importTestSamples()
	wavPath := filepath.Join(dir, "tone.wav")
	if err := audio.WriteMono(wavPath, TargetRate, samples); err != nil {
		t.Fatal(err)
	}
	mp3Path := filepath.Join(dir, "tone.mp3")
	if out, err := exec.Command(ffmpeg, "-v", "error", "-i", wavPath, "-y", mp3Path).CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg mp3: %v %s", err, out)
	}
	if _, err := os.Stat(mp3Path); err != nil {
		t.Fatal(err)
	}
	rate, got, err := decodeImportAudio(mp3Path, ".mp3")
	if err != nil {
		t.Fatal(err)
	}
	if rate == 0 || len(got) < 8000 {
		t.Fatalf("mp3 decode rate=%d len=%d", rate, len(got))
	}
	m4aPath := filepath.Join(dir, "tone.m4a")
	if out, err := exec.Command(ffmpeg, "-v", "error", "-i", wavPath, "-y", m4aPath).CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg m4a: %v %s", err, out)
	}
	rate, got, err = decodeImportAudio(m4aPath, ".m4a")
	if err != nil {
		t.Fatal(err)
	}
	if rate != TargetRate || len(got) < 8000 {
		t.Fatalf("m4a decode rate=%d len=%d", rate, len(got))
	}
}

func TestDecodeImportAudioMP4(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg not installed")
	}
	if !importAudioExts[".mp4"] {
		t.Fatal(".mp4 is not an import extension")
	}
	dir := t.TempDir()
	samples := importTestSamples()
	wavPath := filepath.Join(dir, "tone.wav")
	if err := audio.WriteMono(wavPath, TargetRate, samples); err != nil {
		t.Fatal(err)
	}
	mp4Path := filepath.Join(dir, "tone.mp4")
	if out, err := exec.Command(ffmpeg, "-v", "error", "-i", wavPath, "-y", mp4Path).CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg mp4: %v %s", err, out)
	}
	rate, got, err := decodeImportAudio(mp4Path, ".mp4")
	if err != nil {
		t.Fatal(err)
	}
	if rate != TargetRate || len(got) < 8000 {
		t.Fatalf("mp4 decode rate=%d len=%d", rate, len(got))
	}
}

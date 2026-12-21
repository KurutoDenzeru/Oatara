package audio

import (
	"errors"
	"math"
	"math/rand/v2"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func TestSpeechDetectorRejectsSteadyNoise(t *testing.T) {
	detector := NewSpeechDetector()
	noise := make([]float32, 320)
	rng := rand.New(rand.NewPCG(7, 11))
	for range 20 {
		for i := range noise {
			noise[i] = float32(rng.Float64()*2-1) * 0.1
		}
		if _, _, voiced := detector.Analyze(noise); voiced {
			t.Fatal("steady broadband noise classified as speech")
		}
	}
	tone := make([]float32, 320)
	for i := range tone {
		tone[i] = float32(math.Sin(2*math.Pi*440*float64(i)/16000) * 0.1)
	}
	if _, _, voiced := detector.Analyze(tone); !voiced {
		t.Fatal("voiced tone rejected")
	}
	if _, threshold, voiced := NewSpeechDetector().Analyze(make([]float32, 320)); voiced || threshold < 0.008 {
		t.Fatalf("silence voiced=%v threshold=%v", voiced, threshold)
	}
}

func TestCancelEchoFileReducesEcho(t *testing.T) {
	dir := t.TempDir()
	const length = 48000
	const delay = 350
	const gain = 0.4
	rng := rand.New(rand.NewPCG(3, 5))
	ref := make([]float32, length)
	near := make([]float32, length)
	mic := make([]float32, length)
	for i := range length {
		ref[i] = float32(rng.NormFloat64() * 0.5)
		if i > 12000 && i < 36000 {
			near[i] = float32(math.Sin(2*math.Pi*300*float64(i)/16000) * 0.2)
		}
		v := near[i]
		if i >= delay {
			v += ref[i-delay] * gain
		}
		mic[i] = v
	}
	micPath := filepath.Join(dir, "mic.flac")
	refPath := filepath.Join(dir, "system.flac")
	if err := WriteMonoFlac(micPath, wavRate, mic); err != nil {
		t.Fatal(err)
	}
	if err := WriteMonoFlac(refPath, wavRate, ref); err != nil {
		t.Fatal(err)
	}
	changed, err := CancelEchoFile(micPath, refPath)
	if err != nil || !changed {
		t.Fatalf("changed=%v err=%v", changed, err)
	}
	_, out, err := ReadMono(micPath)
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != length {
		t.Fatalf("samples = %d, want %d", len(out), length)
	}
	var echoEnergy, residualEnergy, nearEnergy, outEnergy float64
	for i := 16000; i < 32000; i++ {
		echo := mic[i] - near[i]
		residual := out[i] - near[i]
		echoEnergy += float64(echo * echo)
		residualEnergy += float64(residual * residual)
		nearEnergy += float64(near[i] * near[i])
		outEnergy += float64(out[i] * out[i])
	}
	if residualEnergy >= echoEnergy*0.25 {
		t.Fatalf("echo residual %.4f vs echo %.4f", math.Sqrt(residualEnergy/16000), math.Sqrt(echoEnergy/16000))
	}
	if outEnergy <= nearEnergy*0.8 {
		t.Fatalf("near speech attenuated: out %.4f near %.4f", math.Sqrt(outEnergy/16000), math.Sqrt(nearEnergy/16000))
	}
}

func TestCancelEchoFilePreservesMicWithoutEcho(t *testing.T) {
	dir := t.TempDir()
	const length = 32000
	rng := rand.New(rand.NewPCG(9, 13))
	ref := make([]float32, length)
	near := make([]float32, length)
	for i := range length {
		ref[i] = float32(rng.NormFloat64() * 0.5)
		near[i] = float32(math.Sin(2*math.Pi*300*float64(i)/16000) * 0.2)
	}
	micPath := filepath.Join(dir, "mic.flac")
	refPath := filepath.Join(dir, "system.flac")
	if err := WriteMonoFlac(micPath, wavRate, near); err != nil {
		t.Fatal(err)
	}
	if err := WriteMonoFlac(refPath, wavRate, ref); err != nil {
		t.Fatal(err)
	}
	if changed, err := CancelEchoFile(micPath, refPath); err != nil || !changed {
		t.Fatalf("changed=%v err=%v", changed, err)
	}
	_, out, err := ReadMono(micPath)
	if err != nil {
		t.Fatal(err)
	}
	var diffEnergy, nearEnergy float64
	for i := range length {
		diff := out[i] - near[i]
		diffEnergy += float64(diff * diff)
		nearEnergy += float64(near[i] * near[i])
	}
	if rms := math.Sqrt(diffEnergy / length); rms > 0.03 {
		t.Fatalf("unexpected mic change rms = %.4f", rms)
	}
	if rms := math.Sqrt(nearEnergy / length); rms <= 0 {
		t.Fatal("near speech missing")
	}
}

func TestRecoverMicCaptureRetries(t *testing.T) {
	var stop atomic.Bool
	attempts := 0
	installed := false
	notices := []string{}
	ok := recoverMicCapture(&stop, func() (func(), error) {
		attempts++
		if attempts == 1 {
			return nil, errors.New("device missing")
		}
		return func() { installed = true }, nil
	}, func(stop func()) {
		if stop == nil {
			t.Fatal("nil stop installed")
		}
	}, func(message string) {
		notices = append(notices, message)
	}, time.Millisecond)
	if !ok || attempts != 2 {
		t.Fatalf("ok=%v attempts=%d", ok, attempts)
	}
	if len(notices) != 1 || notices[0] != "Microphone reconnected." {
		t.Fatalf("notices = %q", notices)
	}
	stop.Store(true)
	if recoverMicCapture(&stop, func() (func(), error) {
		attempts++
		return func() {}, nil
	}, func(func()) {}, nil, time.Millisecond) {
		t.Fatal("recovered after stop")
	}
	if attempts != 2 {
		t.Fatalf("open called after stop: attempts=%d", attempts)
	}
	if installed {
		t.Fatal("installed stop should not run until called")
	}
}

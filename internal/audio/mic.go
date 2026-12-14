package audio

// Microphone capture through miniaudio (Core Audio on macOS, WASAPI on
// Windows, PulseAudio or ALSA on Linux).

import (
	"encoding/binary"
	"fmt"
	"sort"

	"github.com/gen2brain/malgo"
)

// InputDevices lists every capture device name, sorted for the picker.
func InputDevices() []string {
	ctx, err := malgo.InitContext(nil, malgo.ContextConfig{}, nil)
	if err != nil {
		return []string{}
	}
	defer cleanupContext(ctx)
	infos, err := ctx.Devices(malgo.Capture)
	if err != nil {
		return []string{}
	}
	names := []string{}
	seen := map[string]bool{}
	for i := range infos {
		name := infos[i].Name()
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

func cleanupContext(ctx *malgo.AllocatedContext) {
	_ = ctx.Uninit()
	ctx.Free()
}

func bytesToF32(data []byte) []float32 {
	n := len(data) / 4
	out := make([]float32, n)
	for i := 0; i < n; i++ {
		bits := binary.LittleEndian.Uint32(data[i*4:])
		out[i] = float32FromBits(bits)
	}
	return out
}

// startMalgoCapture opens one capture device at captureRate mono f32 and
// forwards blocks to tx. The returned func stops capture and frees resources.
func startMalgoCapture(tx chan<- Chunk, levels *Levels, Source Source, config malgo.DeviceConfig) (func(), error) {
	ctx, err := malgo.InitContext(nil, malgo.ContextConfig{}, nil)
	if err != nil {
		return nil, err
	}
	callbacks := malgo.DeviceCallbacks{
		Data: func(_pOut, pIn []byte, _frameCount uint32) {
			samples := bytesToF32(pIn)
			if len(samples) == 0 {
				return
			}
			levels.Set(Source, RMSLevel(samples))
			TrySendChunk(tx, Chunk{Source: Source, SampleRate: captureRate, Samples: samples})
		},
	}
	device, err := malgo.InitDevice(ctx.Context, config, callbacks)
	if err != nil {
		cleanupContext(ctx)
		return nil, err
	}
	if err := device.Start(); err != nil {
		device.Uninit()
		cleanupContext(ctx)
		return nil, err
	}
	stopped := false
	return func() {
		if stopped {
			return
		}
		stopped = true
		device.Uninit()
		cleanupContext(ctx)
	}, nil
}

func captureConfig() malgo.DeviceConfig {
	config := malgo.DefaultDeviceConfig(malgo.Capture)
	config.Capture.Format = malgo.FormatF32
	config.Capture.Channels = 1
	config.SampleRate = captureRate
	return config
}

// startMicCapture opens the preferred input device, or the system default.
// A saved device can disappear; fall back to the default.
func startMicCapture(tx chan<- Chunk, levels *Levels, preferred *string) (func(), error) {
	config := captureConfig()
	hasPreferred := false
	if preferred != nil && *preferred != "" {
		if id, found := findCaptureDevice(*preferred); found {
			config.Capture.DeviceID = id.Pointer()
			hasPreferred = true
		}
	}
	stop, err := startMalgoCapture(tx, levels, micSource, config)
	if err == nil {
		return stop, nil
	}
	if !hasPreferred {
		return nil, fmt.Errorf("Cannot open microphone: %w", err)
	}
	// The saved device exists by name but refuses to open (offline
	// virtual device, format mismatch). Retry with the system default
	// instead of failing the whole recording.
	stop, retryErr := startMalgoCapture(tx, levels, micSource, captureConfig())
	if retryErr != nil {
		return nil, fmt.Errorf("Cannot open microphone: %w", err)
	}
	return stop, nil
}

func findCaptureDevice(name string) (malgo.DeviceID, bool) {
	var zero malgo.DeviceID
	ctx, err := malgo.InitContext(nil, malgo.ContextConfig{}, nil)
	if err != nil {
		return zero, false
	}
	defer cleanupContext(ctx)
	infos, err := ctx.Devices(malgo.Capture)
	if err != nil {
		return zero, false
	}
	for i := range infos {
		if infos[i].Name() == name {
			return infos[i].ID, true
		}
	}
	return zero, false
}

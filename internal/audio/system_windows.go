//go:build windows

package audio

// System audio capture through the WASAPI loopback device (miniaudio).

import (
	"fmt"

	"github.com/gen2brain/malgo"
)

func startSystemCapture(tx chan<- Chunk, levels *Levels, lost func(string)) (func(), error) {
	config := malgo.DefaultDeviceConfig(malgo.Loopback)
	config.Capture.Format = malgo.FormatF32
	config.Capture.Channels = 1
	config.SampleRate = captureRate
	stop, err := startMalgoCapture(tx, levels, systemSource, config)
	if err != nil {
		return nil, fmt.Errorf("Cannot start system audio capture: %w", err)
	}
	return stop, nil
}

//go:build linux

package audio

// System audio capture through the PulseAudio monitor Source of the default
// sink. miniaudio enumerates monitor sources as capture devices.

import (
	"fmt"
	"strings"

	"github.com/gen2brain/malgo"
)

func startSystemCapture(tx chan<- Chunk, levels *Levels, lost func(string)) (func(), error) {
	ctx, err := malgo.InitContext(nil, malgo.ContextConfig{}, nil)
	if err != nil {
		return nil, err
	}
	infos, err := ctx.Devices(malgo.Capture)
	cleanupContext(ctx)
	if err != nil {
		return nil, err
	}
	var monitorID *malgo.DeviceID
	for i := range infos {
		if strings.Contains(strings.ToLower(infos[i].Name()), "monitor") {
			id := infos[i].ID
			monitorID = &id
			break
		}
	}
	if monitorID == nil {
		return nil, fmt.Errorf("No system audio monitor Source found; the microphone still records")
	}
	config := captureConfig()
	config.Capture.DeviceID = monitorID.Pointer()
	stop, err := startMalgoCapture(tx, levels, systemSource, config)
	if err != nil {
		return nil, fmt.Errorf("Cannot start system audio capture: %w", err)
	}
	return stop, nil
}

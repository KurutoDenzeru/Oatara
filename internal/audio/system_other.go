//go:build !windows && !linux && !darwin

package audio

import "fmt"

func startSystemCapture(tx chan<- Chunk, levels *Levels) (func(), error) {
	return nil, fmt.Errorf("System audio capture is not available on this platform yet; the microphone still records")
}

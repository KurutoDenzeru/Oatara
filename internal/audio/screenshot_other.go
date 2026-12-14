//go:build !darwin

package audio

import "fmt"

// SharedWindow mirrors the macOS type for other platforms.
type SharedWindow struct {
	ID       uint32  `json:"id"`
	Title    string  `json:"title"`
	AppName  string  `json:"app"`
	BundleID string  `json:"bundleId"`
	Width    float64 `json:"width"`
	Height   float64 `json:"height"`
}

func ListSharedWindows() ([]SharedWindow, error) {
	return nil, fmt.Errorf("window snapshots need macOS")
}

func CaptureWindowPNG(windowID uint32, maxWidth int) ([]byte, error) {
	return nil, fmt.Errorf("window snapshots need macOS")
}

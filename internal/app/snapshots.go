package app

// Meeting snapshots: periodic screenshots of the largest shared window
// during recording, deduplicated and stored as WebP under note-assets.

import (
	"bytes"
	"fmt"
	"image"
	_ "image/png"
	"math/bits"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gen2brain/webp"

	"com.oatara.app/internal/audio"
	"com.oatara.app/internal/store"
)

type MeetingImage = store.MeetingImage

const (
	snapshotInterval    = 20 * time.Second
	snapshotMaxWidth    = 1280
	snapshotWebPQuality = 72
	snapshotHashBits    = 12
)

func (s *AppState) startSnapshotCapture(meetingID string) {
	s.stopSnapshotCapture()
	if !s.currentSettings().CaptureSharedScreens {
		return
	}
	stop := make(chan struct{})
	s.snapMu.Lock()
	s.snapStop = stop
	s.snapMu.Unlock()
	go s.snapshotLoop(meetingID, stop)
}

func (s *AppState) stopSnapshotCapture() {
	s.snapMu.Lock()
	defer s.snapMu.Unlock()
	if s.snapStop != nil {
		close(s.snapStop)
		s.snapStop = nil
	}
}

func (s *AppState) snapshotLoop(meetingID string, stop chan struct{}) {
	var lastHash [2]uint64
	haveHash := false
	capture := func() {
		if hash, ok := s.captureSnapshot(meetingID); ok {
			if haveHash && hammingHash(hash, lastHash) <= snapshotHashBits {
				return
			}
			lastHash = hash
			haveHash = true
		}
	}
	timer := time.NewTimer(4 * time.Second)
	select {
	case <-stop:
		timer.Stop()
		return
	case <-timer.C:
	}
	capture()
	ticker := time.NewTicker(snapshotInterval)
	defer ticker.Stop()
	for {
		select {
		case <-stop:
			return
		case <-ticker.C:
			capture()
		}
	}
}

// captureSnapshot grabs the largest qualifying window. Returns its
// perceptual hash when a new image was stored.
func (s *AppState) captureSnapshot(meetingID string) ([2]uint64, bool) {
	settings := s.currentSettings()
	if !settings.CaptureSharedScreens {
		return [2]uint64{}, false
	}
	windows, err := audio.ListSharedWindows()
	if err != nil {
		return [2]uint64{}, false
	}
	paused := map[string]bool{}
	for _, name := range settings.CapturePausedApps {
		paused[strings.ToLower(name)] = true
	}
	var best *audio.SharedWindow
	bestArea := 0.0
	for i := range windows {
		window := &windows[i]
		if window.BundleID == "com.oatara.app" {
			continue
		}
		if paused[strings.ToLower(window.AppName)] || paused[strings.ToLower(window.BundleID)] {
			continue
		}
		if window.Width < 400 || window.Height < 280 {
			continue
		}
		if area := window.Width * window.Height; area > bestArea {
			bestArea = area
			best = window
		}
	}
	if best == nil {
		return [2]uint64{}, false
	}
	pngData, err := audio.CaptureWindowPNG(best.ID, snapshotMaxWidth)
	if err != nil {
		return [2]uint64{}, false
	}
	img, _, err := image.Decode(bytes.NewReader(pngData))
	if err != nil {
		return [2]uint64{}, false
	}
	hash := averageHash(img)
	var buf bytes.Buffer
	if err := webp.Encode(&buf, img, webp.Options{Quality: snapshotWebPQuality, Method: 4}); err != nil {
		return [2]uint64{}, false
	}
	dir := filepath.Join(s.DataDir, "note-assets")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return [2]uint64{}, false
	}
	file := "snap-" + newUUIDv4() + ".webp"
	if err := os.WriteFile(filepath.Join(dir, file), buf.Bytes(), 0o644); err != nil {
		return [2]uint64{}, false
	}
	capturedAt := time.Now().UTC().Format(time.RFC3339)
	err = s.withStore(func(st *Store) error {
		_, err := st.AddMeetingImage(meetingID, file, capturedAt)
		return err
	})
	if err != nil {
		_ = os.Remove(filepath.Join(dir, file))
		return [2]uint64{}, false
	}
	return hash, true
}

// averageHash reduces an image to a 16x16 luminance grid packed into
// two uint64 words, bit set when a cell sits at or above the mean.
func averageHash(img image.Image) [2]uint64 {
	bounds := img.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	if width == 0 || height == 0 {
		return [2]uint64{}
	}
	lum := make([]float64, 256)
	for y := range 16 {
		for x := range 16 {
			px := bounds.Min.X + (x*width)/16
			py := bounds.Min.Y + (y*height)/16
			r, g, b, _ := img.At(px, py).RGBA()
			lum[y*16+x] = 0.2126*float64(r>>8) + 0.7152*float64(g>>8) + 0.0722*float64(b>>8)
		}
	}
	mean := 0.0
	for _, value := range lum {
		mean += value
	}
	mean /= float64(len(lum))
	var hash [2]uint64
	for i, value := range lum {
		if value >= mean {
			hash[i/64] |= 1 << (uint(i) % 64)
		}
	}
	return hash
}

func hammingHash(a, b [2]uint64) int {
	return bits.OnesCount64(a[0]^b[0]) + bits.OnesCount64(a[1]^b[1])
}

// ListMeetingImagesCmd returns one meeting's snapshots, oldest first.
func (s *AppState) ListMeetingImagesCmd(meetingID string) ([]MeetingImage, error) {
	var out []MeetingImage
	err := s.withStore(func(st *Store) error {
		images, err := st.ListMeetingImages(meetingID)
		out = images
		return err
	})
	return out, err
}

// DeleteMeetingImageCmd removes one snapshot row and its file.
func (s *AppState) DeleteMeetingImageCmd(id string) error {
	var file string
	err := s.withStore(func(st *Store) error {
		deleted, err := st.DeleteMeetingImage(id)
		file = deleted
		return err
	})
	if err != nil {
		return fmt.Errorf("delete snapshot: %w", err)
	}
	if file != "" {
		_ = os.Remove(filepath.Join(s.DataDir, "note-assets", filepath.Base(file)))
	}
	return nil
}

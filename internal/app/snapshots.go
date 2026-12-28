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
	"runtime/debug"
	"strings"
	"time"

	"github.com/gen2brain/webp"

	"com.oatara.app/internal/audio"
	"com.oatara.app/internal/store"
)

type MeetingImage = store.MeetingImage

const (
	snapshotInterval    = 20 * time.Second
	snapshotMaxWidth    = 2560
	snapshotWebPQuality = 85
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
	defer func() {
		if recovered := recover(); recovered != nil {
			_ = WriteCrashReportFile(
				s.DataDir,
				"snapshot-loop",
				fmt.Sprint(recovered),
				string(debug.Stack()),
			)
		}
	}()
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

// captureSnapshot grabs the largest qualifying window when automatic capture
// is enabled. Returns its perceptual hash when a new image was stored.
func (s *AppState) captureSnapshot(meetingID string) ([2]uint64, bool) {
	if !s.currentSettings().CaptureSharedScreens {
		return [2]uint64{}, false
	}
	_, hash, err := s.captureSnapshotImage(meetingID)
	if err != nil {
		return [2]uint64{}, false
	}
	return hash, true
}

// captureSnapshotImage grabs the largest qualifying shared window and stores
// it as a WebP snapshot for one meeting.
func (s *AppState) captureSnapshotImage(meetingID string) (MeetingImage, [2]uint64, error) {
	settings := s.currentSettings()
	s.recorderMu.Lock()
	recorder := s.recorder
	s.recorderMu.Unlock()
	if recorder != nil && recorder.Paused() {
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("recording is paused")
	}
	windows, err := audio.ListSharedWindows()
	if err != nil {
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("list shared windows: %w", err)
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
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("no shared window is available")
	}
	pngData, err := audio.CaptureWindowPNG(best.ID, snapshotMaxWidth)
	if err != nil {
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("capture window: %w", err)
	}
	img, _, err := image.Decode(bytes.NewReader(pngData))
	if err != nil {
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("decode snapshot: %w", err)
	}
	hash := averageHash(img)
	var buf bytes.Buffer
	if err := webp.Encode(&buf, img, webp.Options{Quality: snapshotWebPQuality, Method: 4}); err != nil {
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("encode snapshot: %w", err)
	}
	dir := filepath.Join(s.DataDir, "note-assets")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("create snapshot folder: %w", err)
	}
	file := "snap-" + newUUIDv4() + ".webp"
	if err := os.WriteFile(filepath.Join(dir, file), buf.Bytes(), 0o644); err != nil {
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("write snapshot: %w", err)
	}
	capturedAt := time.Now().UTC().Format(time.RFC3339)
	var image MeetingImage
	err = s.withStore(func(st *Store) error {
		var storeErr error
		image, storeErr = st.AddMeetingImage(meetingID, file, capturedAt)
		return storeErr
	})
	if err != nil {
		_ = os.Remove(filepath.Join(dir, file))
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("store snapshot: %w", err)
	}
	return image, hash, nil
}

// averageHash reduces an image to a 16x8 luminance grid packed into
// two uint64 words, bit set when a cell sits at or above the mean.
func averageHash(img image.Image) [2]uint64 {
	bounds := img.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	if width == 0 || height == 0 {
		return [2]uint64{}
	}
	lum := make([]float64, 128)
	for y := range 8 {
		for x := range 16 {
			px := bounds.Min.X + (x*width)/16
			py := bounds.Min.Y + (y*height)/8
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

// CaptureMeetingImageCmd captures one shared-window snapshot now, even when
// automatic capture is off. An empty meetingID targets the active recording.
func (s *AppState) CaptureMeetingImageCmd(meetingID string) (MeetingImage, error) {
	if strings.TrimSpace(meetingID) == "" {
		s.recorderMu.Lock()
		if s.activeID != nil {
			meetingID = *s.activeID
		}
		s.recorderMu.Unlock()
	}
	if strings.TrimSpace(meetingID) == "" {
		return MeetingImage{}, fmt.Errorf("start a recording first")
	}
	if err := s.withStore(func(st *Store) error {
		_, err := st.Detail(meetingID)
		return err
	}); err != nil {
		return MeetingImage{}, err
	}
	image, _, err := s.captureSnapshotImage(meetingID)
	return image, err
}

// DeleteMeetingImageCmd moves one snapshot to Trash. The file stays
// on disk so Trash can restore it.
func (s *AppState) DeleteMeetingImageCmd(id string) error {
	err := s.withStore(func(st *Store) error {
		return st.TrashMeetingImage(id)
	})
	if err != nil {
		return fmt.Errorf("delete snapshot: %w", err)
	}
	return nil
}

// RestoreMeetingImageCmd brings one trashed snapshot back to its meeting.
func (s *AppState) RestoreMeetingImageCmd(id string) error {
	err := s.withStore(func(st *Store) error {
		return st.RestoreMeetingImage(id)
	})
	if err != nil {
		return fmt.Errorf("restore snapshot: %w", err)
	}
	return nil
}

// SetCaptureScreensCmd toggles automatic shared-screen snapshots and
// starts or stops the capture loop for the running recording.
func (s *AppState) SetCaptureScreensCmd(on bool) {
	s.mutSettings(func(st *Settings) { st.CaptureSharedScreens = on })
	s.emit("settings:changed", masked(s.currentSettings()))
	if on {
		s.recorderMu.Lock()
		id := s.activeID
		s.recorderMu.Unlock()
		if id != nil && *id != "" {
			s.startSnapshotCapture(*id)
		}
	} else {
		s.stopSnapshotCapture()
	}
}

// DeleteMeetingImageForeverCmd permanently removes one snapshot and its file.
func (s *AppState) DeleteMeetingImageForeverCmd(id string) error {
	var file string
	err := s.withStore(func(st *Store) error {
		deleted, err := st.PurgeMeetingImage(id)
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

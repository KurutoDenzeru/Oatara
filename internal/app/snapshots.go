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
	"path"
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

func noteAssetsDir(dataDir string) string {
	return filepath.Join(dataDir, "note-assets")
}

func noteAssetPath(dataDir, name string) string {
	return filepath.Join(noteAssetsDir(dataDir), filepath.FromSlash(name))
}

func snapshotRelPath(meetingID, file string) string {
	return path.Join("snapshots", meetingID, filepath.Base(file))
}

func safeAssetSegment(value string) bool {
	if value == "" || value == "." || value == ".." {
		return false
	}
	for _, c := range value {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func noteAssetRelPath(name string) (string, bool) {
	name = strings.TrimSpace(name)
	if name == "" || strings.HasPrefix(name, "/") || strings.Contains(name, "\\") {
		return "", false
	}
	clean := path.Clean(name)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", false
	}
	return clean, true
}

func removeNoteAssetFile(dataDir, name string) {
	rel, ok := noteAssetRelPath(name)
	if !ok {
		return
	}
	target := noteAssetPath(dataDir, rel)
	_ = os.Remove(target)
	parent := filepath.Dir(target)
	if parent != noteAssetsDir(dataDir) {
		_ = os.Remove(parent)
	}
}

// MigrateNoteAssets moves flat snapshots into note-assets/snapshots/<meeting>/.
func MigrateNoteAssets(dataDir string, st *Store) {
	if st == nil {
		return
	}
	images, err := st.AllMeetingImages()
	if err != nil {
		return
	}
	for _, image := range images {
		if strings.Contains(image.File, "/") {
			continue
		}
		base := filepath.Base(image.File)
		if base == "." || base == ".." || !safeAssetSegment(image.MeetingID) {
			continue
		}
		rel := snapshotRelPath(image.MeetingID, base)
		source := noteAssetPath(dataDir, base)
		target := noteAssetPath(dataDir, rel)
		if fileExists(source) && !fileExists(target) {
			if os.MkdirAll(filepath.Dir(target), 0o755) == nil {
				_ = os.Rename(source, target)
			}
		}
		sourceOCR := source + ".ocr.txt"
		targetOCR := target + ".ocr.txt"
		if fileExists(sourceOCR) && !fileExists(targetOCR) {
			if os.MkdirAll(filepath.Dir(targetOCR), 0o755) == nil {
				_ = os.Rename(sourceOCR, targetOCR)
			}
		}
		if fileExists(target) {
			_ = st.SetMeetingImageFile(image.ID, rel)
		}
	}
	// Orphaned snapshots keep their file but leave the flat root.
	entries, err := os.ReadDir(noteAssetsDir(dataDir))
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasPrefix(entry.Name(), "snap-") {
			continue
		}
		source := noteAssetPath(dataDir, entry.Name())
		target := noteAssetPath(dataDir, path.Join("snapshots", "orphaned", entry.Name()))
		if fileExists(target) {
			continue
		}
		if os.MkdirAll(filepath.Dir(target), 0o755) == nil {
			_ = os.Rename(source, target)
		}
	}
}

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
	file := "snap-" + newUUIDv4() + ".webp"
	rel := snapshotRelPath(meetingID, file)
	target := noteAssetPath(s.DataDir, rel)
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("create snapshot folder: %w", err)
	}
	if err := os.WriteFile(target, buf.Bytes(), 0o644); err != nil {
		return MeetingImage{}, [2]uint64{}, fmt.Errorf("write snapshot: %w", err)
	}
	capturedAt := time.Now().UTC().Format(time.RFC3339)
	var image MeetingImage
	err = s.withStore(func(st *Store) error {
		var storeErr error
		image, storeErr = st.AddMeetingImage(meetingID, rel, capturedAt)
		return storeErr
	})
	if err != nil {
		removeNoteAssetFile(s.DataDir, rel)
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
		removeNoteAssetFile(s.DataDir, file)
	}
	return nil
}

package app

// Snapshot OCR context. Snapshots are OCR'd lazily when notes or chat need
// context, cached beside each image, and bounded so large meetings stay cheap.

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	snapshotOcrMaxImages = 6
	snapshotOcrMaxChars  = 2000
	snapshotOcrLineMax   = 400
)

var snapshotOcrMu sync.Mutex

func (s *AppState) installedOcrModel() (OcrCatalogModel, bool) {
	models := FetchOcrCatalog(s.ModelsRoot, false)
	for _, model := range models {
		if model.Recommended && ocrModelInstalled(s.ModelsRoot, model.Generation, model.Tier) {
			return model, true
		}
	}
	for _, model := range models {
		if ocrModelInstalled(s.ModelsRoot, model.Generation, model.Tier) {
			return model, true
		}
	}
	return OcrCatalogModel{}, false
}

func (s *AppState) snapshotOcrCachePath(file string) string {
	return filepath.Join(s.DataDir, "note-assets", file+".ocr.txt")
}

// withSnapshotText appends cached or fresh snapshot OCR text to a transcript.
func withSnapshotText(transcript, snapshot string) string {
	if strings.TrimSpace(snapshot) == "" {
		return transcript
	}
	return transcript + "\n" + strings.TrimSpace(snapshot) + "\n"
}

func sampleMeetingImages(images []MeetingImage, limit int) []MeetingImage {
	if limit <= 0 || len(images) <= limit {
		return images
	}
	step := float64(len(images)) / float64(limit)
	out := make([]MeetingImage, 0, limit)
	for i := 0; i < limit; i++ {
		out = append(out, images[int(float64(i)*step)])
	}
	return out
}

// meetingSnapshotOCR returns screen text from a meeting's snapshots. It reads
// cached text first and runs OCR only for images without a cache.
func (s *AppState) meetingSnapshotOCR(meetingID string) string {
	if strings.TrimSpace(meetingID) == "" {
		return ""
	}
	var images []MeetingImage
	_ = s.withStore(func(st *Store) error {
		list, err := st.ListMeetingImages(meetingID)
		images = list
		return err
	})
	if len(images) == 0 {
		return ""
	}
	images = sampleMeetingImages(images, snapshotOcrMaxImages)
	dir := filepath.Join(s.DataDir, "note-assets")
	model, hasModel := s.installedOcrModel()

	var runtimeLib string
	var modelDir string
	snapshotOcrMu.Lock()
	defer snapshotOcrMu.Unlock()
	seen := map[string]bool{}
	var body strings.Builder
	for _, image := range images {
		text := ""
		if raw, err := os.ReadFile(s.snapshotOcrCachePath(image.File)); err == nil {
			text = strings.TrimSpace(string(raw))
		} else if hasModel {
			path := filepath.Join(dir, image.File)
			if _, err := os.Stat(path); err != nil {
				continue
			}
			if runtimeLib == "" {
				lib, err := EnsureOnnxRuntime(s.DataDir, nil)
				if err != nil {
					return ""
				}
				runtimeLib = lib
				modelDir = ocrModelDir(s.ModelsRoot, model.Generation, model.Tier)
			}
			lines, err := OcrImageFile(path, modelDir, runtimeLib)
			if err != nil {
				continue
			}
			parts := make([]string, 0, len(lines))
			for _, line := range lines {
				if trimmed := strings.TrimSpace(line.Text); trimmed != "" {
					parts = append(parts, trimmed)
				}
			}
			text = strings.Join(parts, " | ")
			if runeCount(text) > snapshotOcrLineMax {
				text = truncateRunes(text, snapshotOcrLineMax)
			}
			_ = os.WriteFile(s.snapshotOcrCachePath(image.File), []byte(text), 0o600)
		}
		if text == "" || seen[text] {
			continue
		}
		seen[text] = true
		line := text
		if at, err := time.Parse(time.RFC3339, image.CapturedAt); err == nil {
			line = fmt.Sprintf("[%s] %s", at.Format("15:04"), text)
		}
		if runeCount(body.String())+runeCount(line) > snapshotOcrMaxChars {
			break
		}
		body.WriteString(line + "\n")
	}
	if strings.TrimSpace(body.String()) == "" {
		return ""
	}
	return "Screen snapshots:\n" + strings.TrimSpace(body.String())
}

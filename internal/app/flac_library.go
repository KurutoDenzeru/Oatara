package app

import (
	"os"
	"path/filepath"

	"com.oatara.app/internal/audio"
)

// ConvertLibraryAudio converts legacy WAV meeting folders to FLAC in
// place. Idempotent: converted folders hold no WAV stems and skip.
// Failures keep the WAV working file, matching session-end conversion.
func ConvertLibraryAudio(meetingsRoot string) {
	entries, err := os.ReadDir(meetingsRoot)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		audio.ConvertMeetingAudio(filepath.Join(meetingsRoot, entry.Name()))
	}
}

package app

// Audio file import: decode a user-picked file to the internal mono
// 16 kHz form, store it as a new meeting, and kick the same pipeline a
// stopped recording uses. WAV and FLAC decode natively, MP3 decodes in
// pure Go, and every other format goes through FFmpeg when present.

import (
	"encoding/binary"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"com.oatara.app/internal/audio"

	"github.com/hajimehoshi/go-mp3"
)

var importAudioExts = map[string]bool{
	".wav": true, ".flac": true, ".mp3": true,
	".m4a": true, ".aac": true, ".ogg": true, ".opus": true,
	".webm": true, ".aif": true, ".aiff": true, ".mp4": true,
}

// ImportAudioCmd turns one audio file into a meeting and starts its
// transcription pipeline in the background.
func (s *AppState) ImportAudioCmd(path string) (MeetingDetail, error) {
	ext := strings.ToLower(filepath.Ext(path))
	if !importAudioExts[ext] {
		return MeetingDetail{}, fmt.Errorf("Oatara cannot import %s audio files", ext)
	}
	rate, samples, err := decodeImportAudio(path, ext)
	if err != nil {
		return MeetingDetail{}, err
	}
	if len(samples) == 0 {
		return MeetingDetail{}, fmt.Errorf("That audio file has no sound")
	}
	if rate != TargetRate {
		samples = resampleAudio(samples, rate, TargetRate)
	}
	title := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	if strings.TrimSpace(title) == "" {
		title = "Imported audio"
	}
	id := newUUIDv4()
	settings := s.currentSettings()
	dir := filepath.Join(s.MeetingsRoot, id)
	meeting := NewMeeting{
		ID: id, Title: title, StartedAt: nowRFC3339(),
		Language: settings.MeetingLanguage,
		Dir:      dir,
	}
	cleanupDir := func() { _ = os.RemoveAll(dir) }
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return MeetingDetail{}, err
	}
	for _, stem := range []string{"mic", "mixed"} {
		if err := audio.WriteMonoFlac(filepath.Join(dir, stem+".flac"), TargetRate, samples); err != nil {
			cleanupDir()
			return MeetingDetail{}, err
		}
	}
	err = s.withStore(func(st *Store) error {
		return st.InsertMeeting(meeting)
	})
	if err != nil {
		cleanupDir()
		return MeetingDetail{}, err
	}
	durationMs := int64(len(samples)) * 1000 / int64(TargetRate)
	err = s.withStore(func(st *Store) error {
		return st.FinishRecording(id, nowRFC3339(), durationMs)
	})
	if err != nil {
		_ = s.withStore(func(st *Store) error { return st.DeleteMeeting(id) })
		cleanupDir()
		return MeetingDetail{}, err
	}
	detail, err := s.loadDetail(id)
	if err != nil {
		return detail, err
	}
	s.autoFinish(id)
	return detail, nil
}

func decodeImportAudio(path, ext string) (uint32, []float32, error) {
	switch ext {
	case ".wav", ".flac":
		return audio.ReadMono(path)
	case ".mp3":
		return decodeMP3(path)
	default:
		return decodeWithFFmpeg(path, ext)
	}
}

func decodeMP3(path string) (uint32, []float32, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, nil, err
	}
	defer f.Close()
	dec, err := mp3.NewDecoder(f)
	if err != nil {
		return 0, nil, err
	}
	samples := make([]float32, 0, 1<<20)
	raw := make([]byte, 64*1024)
	for {
		n, readErr := io.ReadFull(dec, raw)
		frames := n / 4
		for i := range frames {
			left := int16(binary.LittleEndian.Uint16(raw[i*4:]))
			right := int16(binary.LittleEndian.Uint16(raw[i*4+2:]))
			samples = append(samples, float32(int32(left)+int32(right))/65536)
		}
		if readErr == io.EOF || readErr == io.ErrUnexpectedEOF {
			break
		}
		if readErr != nil {
			return 0, nil, readErr
		}
	}
	return uint32(dec.SampleRate()), samples, nil
}

func decodeWithFFmpeg(path, ext string) (uint32, []float32, error) {
	binaryPath, err := exec.LookPath("ffmpeg")
	if err != nil {
		return 0, nil, fmt.Errorf("Install FFmpeg to import %s audio files", strings.TrimPrefix(ext, "."))
	}
	tmp, err := os.CreateTemp("", "oatara-import-*.wav")
	if err != nil {
		return 0, nil, err
	}
	tmpPath := tmp.Name()
	tmp.Close()
	defer os.Remove(tmpPath)
	cmd := exec.Command(binaryPath, "-v", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "wav", "-y", tmpPath)
	if out, err := cmd.CombinedOutput(); err != nil {
		return 0, nil, fmt.Errorf("Could not decode that audio file: %s", strings.TrimSpace(string(out)))
	}
	return audio.ReadMono(tmpPath)
}

package app

// Standalone screen video recording on macOS. Screen video comes from
// screencapture; microphone and system audio come from the existing recorder.
// ffmpeg muxes the tracks when available, otherwise both files are kept.

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	"com.oatara.app/internal/audio"
)

// ScreenRecordingStatus is the state of a standalone screen recording.
type ScreenRecordingStatus struct {
	Active     bool   `json:"active"`
	Dir        string `json:"dir,omitempty"`
	VideoPath  string `json:"videoPath,omitempty"`
	AudioPath  string `json:"audioPath,omitempty"`
	OutputPath string `json:"outputPath,omitempty"`
}

type screenRecording struct {
	dir     string
	video   string
	audio   *audio.Recorder
	cmd     *exec.Cmd
	done    chan error
	stopped bool
}

// StartScreenRecordingCmd starts a standalone screen video recording with
// microphone and system audio.
func (s *AppState) StartScreenRecordingCmd() (ScreenRecordingStatus, error) {
	if runtime.GOOS != "darwin" {
		return ScreenRecordingStatus{}, fmt.Errorf("Screen recording is unavailable on this system.")
	}
	s.screenMu.Lock()
	defer s.screenMu.Unlock()
	if s.screenRec != nil {
		return ScreenRecordingStatus{}, fmt.Errorf("Screen recording is already active")
	}
	settings := s.currentSettings()
	if !settings.RecordMic && !settings.RecordSystem {
		return ScreenRecordingStatus{}, fmt.Errorf("Enable a microphone or system audio")
	}
	root := filepath.Join(s.DataDir, "recordings")
	dir := filepath.Join(root, "screen-"+time.Now().UTC().Format("20060102-150405"))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return ScreenRecordingStatus{}, err
	}
	videoPath := filepath.Join(dir, "screen.mov")
	cmd := exec.Command("screencapture", "-v", "-m", "-x", videoPath)
	if err := cmd.Start(); err != nil {
		return ScreenRecordingStatus{}, fmt.Errorf("start screen capture: %w", err)
	}
	audioDir := filepath.Join(dir, "audio")
	recorder, err := audio.StartRecorder(audio.RecordingOptions{
		Dir:       audioDir,
		Mic:       settings.RecordMic,
		System:    settings.RecordSystem,
		MicDevice: settings.MicDevice,
	})
	if err != nil {
		_ = cmd.Process.Kill()
		_, _ = cmd.Process.Wait()
		return ScreenRecordingStatus{}, err
	}
	done := make(chan error, 1)
	go func() {
		done <- cmd.Wait()
	}()
	s.screenRec = &screenRecording{
		dir:   dir,
		video: videoPath,
		audio: recorder,
		cmd:   cmd,
		done:  done,
	}
	return ScreenRecordingStatus{Active: true, Dir: dir, VideoPath: videoPath}, nil
}

// StopScreenRecordingCmd stops screen capture and returns the output paths.
func (s *AppState) StopScreenRecordingCmd() (ScreenRecordingStatus, error) {
	s.screenMu.Lock()
	rec := s.screenRec
	s.screenRec = nil
	s.screenMu.Unlock()
	if rec == nil {
		return ScreenRecordingStatus{}, fmt.Errorf("No screen recording is active")
	}
	if rec.cmd.Process != nil {
		_ = rec.cmd.Process.Signal(os.Interrupt)
	}
	select {
	case <-rec.done:
	case <-time.After(5 * time.Second):
		if rec.cmd.Process != nil {
			_ = rec.cmd.Process.Kill()
		}
		<-rec.done
	}
	_, _ = rec.audio.Stop()
	audioPath := filepath.Join(rec.dir, "audio", "mixed.flac")
	if !fileExists(audioPath) {
		audioPath = ""
	}
	status := ScreenRecordingStatus{
		Dir:       rec.dir,
		VideoPath: rec.video,
		AudioPath: audioPath,
	}
	if ffmpeg := findExecutable("ffmpeg"); ffmpeg != "" && fileExists(rec.video) && audioPath != "" {
		output := filepath.Join(rec.dir, "screen-with-audio.mp4")
		mux := exec.Command(ffmpeg, screenRecordingMuxArgs(rec.video, audioPath, output)...)
		if err := mux.Run(); err == nil && fileExists(output) {
			status.OutputPath = output
		}
	}
	if status.OutputPath == "" {
		status.OutputPath = rec.video
	}
	return status, nil
}

// ScreenRecordingStatusCmd returns the active screen recording state.
func (s *AppState) ScreenRecordingStatusCmd() ScreenRecordingStatus {
	s.screenMu.Lock()
	defer s.screenMu.Unlock()
	if s.screenRec == nil {
		return ScreenRecordingStatus{}
	}
	return ScreenRecordingStatus{
		Active:    true,
		Dir:       s.screenRec.dir,
		VideoPath: s.screenRec.video,
	}
}

func screenRecordingMuxArgs(video, audioPath, output string) []string {
	return []string{"-y", "-i", video, "-i", audioPath, "-c:v", "copy", "-c:a", "aac", "-shortest", output}
}

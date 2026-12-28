package app

// Recording lifecycle commands. Pipeline, notes, models, and backup
// commands live in pipeline.go, notes.go, models_cmds.go, and
// backup_flows.go.

import (
	"com.oatara.app/internal/audio"
	"com.oatara.app/internal/osintegrate"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
)

// --- Recording lifecycle ---

func (s *AppState) RecordingStatusCmd() RecordingStatus {
	s.recorderMu.Lock()
	recorder := s.recorder
	active := s.activeID
	s.recorderMu.Unlock()
	if recorder == nil {
		return RecordingStatus{Active: false}
	}
	mic, system := recorder.Levels()
	micStarted, micOn, systemStarted, systemOn := recorder.Sources()
	status := RecordingStatus{
		Active:        true,
		MeetingID:     active,
		ElapsedMs:     recorder.ElapsedMs(),
		MicLevel:      mic,
		SystemLevel:   system,
		MicStarted:    micStarted,
		MicOn:         micOn,
		SystemStarted: systemStarted,
		SystemOn:      systemOn,
	}
	status.Paused = recorder.Paused()
	return status
}

// SetRecordingSources gates mic and system capture on the running recording.
func (s *AppState) SetRecordingSources(mic, system bool) error {
	s.recorderMu.Lock()
	recorder := s.recorder
	s.recorderMu.Unlock()
	if recorder == nil {
		return fmt.Errorf("No recording is running")
	}
	return recorder.SetSources(mic, system)
}

// SetRecordingPaused pauses or resumes capture on the running recording.
func (s *AppState) SetRecordingPausedCmd(paused bool) error {
	s.recorderMu.Lock()
	recorder := s.recorder
	s.recorderMu.Unlock()
	if recorder == nil {
		return fmt.Errorf("No recording is active")
	}
	return recorder.SetPaused(paused)
}

func (s *AppState) StartRecordingCmd(options StartOptions) (RecordingStatus, error) {
	s.recorderMu.Lock()
	defer s.recorderMu.Unlock()
	if s.recorder != nil {
		return RecordingStatus{}, fmt.Errorf("A recording is already running")
	}
	settings := s.currentSettings()
	language := settings.MeetingLanguage
	if options.Language != nil {
		language = *options.Language
	}
	forceFamily := familyFromSettings(settings.ForceFamily)
	mic := settings.RecordMic
	if options.Mic != nil {
		mic = *options.Mic
	}
	system := settings.RecordSystem
	if options.System != nil {
		system = *options.System
	}
	if !mic && !system {
		return RecordingStatus{}, fmt.Errorf("Enable the microphone or system audio")
	}
	id := newUUIDv4()
	startedAt := nowRFC3339()
	dir := filepath.Join(s.MeetingsRoot, id)
	title := defaultTitle(startedAt)
	if options.Title != nil && strings.TrimSpace(*options.Title) != "" {
		title = strings.TrimSpace(*options.Title)
	}
	err := s.withStore(func(st *Store) error {
		return st.InsertMeeting(NewMeeting{
			ID: id, Title: title, StartedAt: startedAt, Language: language,
			Dir: dir, App: options.App,
		})
	})
	if err != nil {
		return RecordingStatus{}, err
	}

	var liveDecode func([]float32) *string
	var liveClose func()
	if settings.LiveTranscript {
		if resolved, err := s.resolveEngine(language, forceFamily); err == nil {
			liveDecode, liveClose = newLiveDecode(resolved, language, VocabularyTerms(settings.Jargon)...)
		}
	}
	meetingID := id
	onLive := func(segment LiveSegment) {
		s.emit("live:segment", map[string]any{
			"meetingId": meetingID,
			"startMs":   segment.StartMs,
			"endMs":     segment.EndMs,
			"text":      segment.Text,
			"skippedMs": segment.SkippedMs,
		})
	}
	var lastSystemLost atomic.Int64
	onSystemLost := func(msg string) {
		now := time.Now().UnixMilli()
		if now-lastSystemLost.Load() < 15000 {
			return
		}
		lastSystemLost.Store(now)
		s.emit("notify", map[string]any{"title": "System audio stopped", "body": msg})
	}
	onMicLost := func(msg string) {
		s.emit("notify", map[string]any{"title": "Microphone", "body": msg})
	}
	recorder, err := audio.StartRecorder(audio.RecordingOptions{
		Dir: dir, Mic: mic, System: system, MicDevice: settings.MicDevice,
		LiveDecode: liveDecode, LiveClose: liveClose, OnLive: onLive,
		OnSystemLost: onSystemLost, OnMicLost: onMicLost,
	})
	if err != nil {
		if liveClose != nil {
			liveClose()
		}
		_ = s.withStore(func(st *Store) error { return st.DeleteMeeting(id) })
		os.RemoveAll(dir)
		return RecordingStatus{}, err
	}
	s.recorder = recorder
	activeCopy := id
	s.activeID = &activeCopy
	if s.TrayRefresh != nil {
		s.TrayRefresh(true)
	}
	s.startSnapshotCapture(id)
	if options.App != nil && strings.TrimSpace(*options.App) != "" {
		appName := *options.App
		go func() {
			names := osintegrate.ParticipantNames(appName)
			if len(names) == 0 {
				return
			}
			_ = s.withStore(func(st *Store) error {
				return st.SetPlatformSpeakers(id, names)
			})
		}()
	}
	return RecordingStatus{Active: true, MeetingID: &id}, nil
}

func familyFromSettings(force *string) *Family {
	if force == nil {
		return nil
	}
	family, ok := FamilyFromName(*force)
	if !ok {
		return nil
	}
	return &family
}

// StopRecordingCmd settles the active recording and kicks the pipeline.
func (s *AppState) StopRecordingCmd() (StopResult, error) {
	s.stopSnapshotCapture()
	s.recorderMu.Lock()
	recorder := s.recorder
	active := s.activeID
	s.recorder = nil
	s.activeID = nil
	s.recorderMu.Unlock()

	if recorder == nil || active == nil {
		if orphan := s.orphanRecording(); orphan != "" {
			result, err := s.settleOrphan(orphan)
			if err != nil {
				return StopResult{}, err
			}
			s.autoFinish(orphan)
			s.emit("notify", map[string]any{"title": "Recording saved", "body": "This meeting is saved."})
			return result, nil
		}
		return StopResult{}, fmt.Errorf("No recording is running")
	}

	endedAt := nowRFC3339()
	recording, recordErr := recorder.Stop()
	if s.TrayRefresh != nil {
		s.TrayRefresh(false)
	}
	if recordErr != nil {
		message := recordErr.Error()
		var detail MeetingDetail
		err := s.withStore(func(st *Store) error {
			if err := st.FinishFailed(*active, endedAt, message); err != nil {
				return err
			}
			loaded, err := st.Detail(*active)
			detail = loaded
			return err
		})
		if err != nil {
			return StopResult{}, err
		}
		s.emit("notify", map[string]any{"title": "Recording stopped early", "body": message})
		return StopResult{Meeting: detail, Warnings: []string{message}}, nil
	}
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		if err := st.FinishRecording(*active, endedAt, int64(recording.DurationMs)); err != nil {
			return err
		}
		loaded, err := st.Detail(*active)
		detail = loaded
		return err
	})
	if err != nil {
		return StopResult{}, err
	}
	if len(detail.Segments) == 0 && len(recording.Warnings) == 0 {
		s.autoFinish(detail.ID)
		s.emit("notify", map[string]any{"title": "Recording saved", "body": "Notes are being written on this device."})
	}
	return StopResult{Meeting: detail, Warnings: recording.Warnings}, nil
}

func (s *AppState) orphanRecording() string {
	var ids []string
	_ = s.withStore(func(st *Store) error {
		found, err := st.Unfinished()
		ids = found
		return err
	})
	if len(ids) == 0 {
		return ""
	}
	return ids[0]
}

func (s *AppState) settleOrphan(id string) (StopResult, error) {
	var dir string
	err := s.withStore(func(st *Store) error {
		found, err := st.MeetingDir(id)
		if err != nil {
			return err
		}
		if found == nil {
			return fmt.Errorf("Meeting %s does not exist", id)
		}
		dir = *found
		return nil
	})
	if err != nil {
		return StopResult{}, err
	}
	samples, err := audio.RecoverRecording(dir)
	if err != nil {
		return StopResult{}, err
	}
	durationMs := int64(samples * 1000 / TargetRate)
	var detail MeetingDetail
	err = s.withStore(func(st *Store) error {
		if err := st.FinishRecording(id, nowRFC3339(), durationMs); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return StopResult{}, err
	}
	return StopResult{Meeting: detail, Warnings: []string{}}, nil
}

// --- Export and audio passthrough ---

func (s *AppState) MeetingAudioCmd(id string) (*string, error) {
	var out *string
	err := s.withStore(func(st *Store) error {
		dir, err := st.MeetingDir(id)
		if err != nil || dir == nil {
			return err
		}
		path := audio.SourcePath(*dir, "mixed")
		if fileExists(path) {
			out = &path
		}
		return nil
	})
	return out, err
}

func (s *AppState) MeetingMarkdownCmd(id string) (string, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return "", err
	}
	return MeetingMarkdown(detail), nil
}

// MeetingEnhancedNotesCmd returns summary plus user notes only.
func (s *AppState) MeetingEnhancedNotesCmd(id string) (string, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return "", err
	}
	return MeetingEnhancedNotes(detail), nil
}

// MeetingTranscriptCmd returns timestamped speaker lines only.
func (s *AppState) MeetingTranscriptCmd(id string) (string, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return "", err
	}
	return MeetingTranscript(detail), nil
}

func (s *AppState) NoteMarkdownCmd(id string) (string, error) {
	var note *Note
	err := s.withStore(func(st *Store) error {
		notes, err := st.ListNotes()
		if err != nil {
			return err
		}
		for i := range notes {
			if notes[i].ID == id {
				note = &notes[i]
				break
			}
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if note == nil {
		return "", fmt.Errorf("Note %s does not exist", id)
	}
	return NoteMarkdown(*note), nil
}

// --- AI settings commands ---

func (s *AppState) OllamaStatusCmd(url *string) OllamaStatus {
	settings := s.currentSettings()
	route := settings.aiRoute()
	target := defaultProviderBaseURL("ollama")
	if route.shape == "ollama" && route.baseURL != "" {
		target = route.baseURL
	}
	if url != nil && strings.TrimSpace(*url) != "" {
		target = *url
	}
	return CheckOllama(target)
}

func (s *AppState) AiModelsCmd() []AiModel {
	return Models(s.currentSettings())
}

func (s *AppState) AiModelsForCmd(settings Settings) []AiModel {
	return Models(settings)
}

func (s *AppState) AiCatalogCmd(settings Settings) AiCatalog {
	return Catalog(settings)
}

func (s *AppState) TestAiCmd(settings Settings) (string, error) {
	return ProviderTest(settings)
}

// TestAsrCmd transcribes a short recorded WAV with the resolved engine.
// It returns the heard text. Empty text means no speech was in the clip.
func (s *AppState) TestAsrCmd(settings Settings, wavBase64 string) (string, error) {
	resolved, err := s.resolveEngine(
		settings.MeetingLanguage,
		familyFromSettings(settings.ForceFamily),
	)
	if err != nil {
		return "", err
	}
	data, err := base64.StdEncoding.DecodeString(wavBase64)
	if err != nil {
		return "", fmt.Errorf("The test recording could not be read.")
	}
	if len(data) == 0 {
		return "", fmt.Errorf("No audio was recorded. Try the test again.")
	}
	file, err := os.CreateTemp("", "oatara-asr-test-*.wav")
	if err != nil {
		return "", err
	}
	defer os.Remove(file.Name())
	if _, err := file.Write(data); err != nil {
		_ = file.Close()
		return "", err
	}
	if err := file.Close(); err != nil {
		return "", err
	}
	progress := func(done, total uint32) {}
	var raw []RawSegment
	options := TranscribeOptions{Vocabulary: VocabularyTerms(settings.Jargon)}
	switch {
	case resolved.gguf != "":
		raw, err = TranscribeGGUFWithOptions(file.Name(), resolved.gguf, settings.MeetingLanguage, options, progress)
	case resolved.ggml != "":
		raw, err = TranscribeGgmlWithOptions(file.Name(), resolved.ggml, settings.MeetingLanguage, options, progress)
	default:
		raw, err = TranscribeWithOptions(file.Name(), *resolved.files, resolved.family, settings.MeetingLanguage, options, progress)
	}
	if err != nil {
		return "", err
	}
	texts := make([]string, 0, len(raw))
	for _, segment := range raw {
		if text := strings.TrimSpace(segment.Text); text != "" {
			texts = append(texts, text)
		}
	}
	return strings.Join(texts, " "), nil
}

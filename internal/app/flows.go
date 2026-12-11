package app

// Recording lifecycle, transcription and summary pipeline, chat, models,
// and backup commands. Port of the flow half of src-tauri/src/commands.rs.
// Market model commands land with the market slice; engine resolution
// already reads downloaded market folders.

import (
	"com.muesli.app/internal/audio"
	"com.muesli.app/internal/store"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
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
	if settings.LiveTranscript {
		if resolved, err := s.resolveEngine(language, forceFamily); err == nil && resolved.files != nil {
			liveDecodeFn, liveCloseFn, _ := newLiveDecode(resolved.files, resolved.family, language)
			liveDecode = liveDecodeFn
			defer func() { _ = liveCloseFn }()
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
	recorder, err := audio.StartRecorder(audio.RecordingOptions{
		Dir: dir, Mic: mic, System: system, MicDevice: settings.MicDevice,
		LiveDecode: liveDecode, OnLive: onLive,
	})
	if err != nil {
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

func savedBody(started *bool) string {
	if started == nil {
		return "This meeting is saved."
	}
	if *started {
		return "Notes are being written on this Mac."
	}
	return "Add a speech model in Settings to transcribe this meeting."
}

// StopRecordingCmd settles the active recording and kicks the pipeline.
func (s *AppState) StopRecordingCmd() (StopResult, error) {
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
			started := s.autoFinish(orphan)
			s.notify("Recording saved", savedBody(&started))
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
		s.notify("Recording stopped early", message)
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
	var startedPtr *bool
	if len(detail.Segments) == 0 && len(recording.Warnings) == 0 {
		started := s.autoFinish(detail.ID)
		startedPtr = &started
	}
	s.notify("Recording saved", savedBody(startedPtr))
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

// RecoverMeetingCmd mixes source audio left behind by a crash.
func (s *AppState) RecoverMeetingCmd(id string) (MeetingDetail, error) {
	var dir string
	var status string
	err := s.withStore(func(st *Store) error {
		detail, err := st.Detail(id)
		if err != nil {
			return err
		}
		status = detail.Status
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
		return MeetingDetail{}, err
	}
	if status != statusFailed && status != statusRecording {
		return MeetingDetail{}, fmt.Errorf("This meeting does not need recovery")
	}
	samples, err := audio.RecoverRecording(dir)
	if err != nil {
		return MeetingDetail{}, err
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
	return detail, err
}

// autoFinish reports whether resolve would find a model, then runs the
// pipeline on a goroutine like the Rust thread spawn.
func (s *AppState) autoFinish(id string) bool {
	var language string
	err := s.withStore(func(st *Store) error {
		detail, err := st.Detail(id)
		language = detail.Language
		return err
	})
	if err != nil {
		return false
	}
	settings := s.currentSettings()
	if _, err := s.resolveEngine(language, familyFromSettings(settings.ForceFamily)); err != nil {
		return false
	}
	go func() {
		defer func() {
			if recovered := recover(); recovered != nil {
				_ = s.withStore(func(st *Store) error {
					return st.SetError(id, fmt.Sprintf("Transcription failed: %v", recovered))
				})
				s.emit("summary:done", map[string]any{"meetingId": id})
				s.emit("meetings:changed", nil)
			}
		}()
		detail, err := s.runPipeline(id)
		if err == nil {
			s.notify("Notes ready", fmt.Sprintf("%s is transcribed and summarized.", detail.Title))
		} else {
			_ = s.withStore(func(st *Store) error { return st.SetError(id, err.Error()) })
			s.notify("Notes unavailable", err.Error())
			s.emit("summary:done", map[string]any{"meetingId": id})
		}
		s.emit("meetings:changed", nil)
	}()
	return true
}

// --- Pipeline ---

func (s *AppState) runPipeline(id string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return detail, err
	}
	if len(detail.Segments) == 0 {
		// The meeting's stored language wins over the current setting.
		detail, err = s.runTranscription(id, &detail.Language, nil)
		if err != nil {
			return detail, err
		}
	}
	if len(detail.Segments) == 0 {
		return detail, fmt.Errorf("No speech was found in this recording.")
	}
	if detail.Summary == nil || strings.TrimSpace(*detail.Summary) == "" {
		detail, err = s.runSummary(id, nil)
		if err != nil {
			return detail, err
		}
	}
	if detail.EnhancedSummary == nil || strings.TrimSpace(*detail.EnhancedSummary) == "" {
		detail, err = s.enhanceFor(id, nil)
		if err != nil {
			return detail, err
		}
	}
	s.emit("meetings:changed", nil)
	return detail, nil
}

// TranscribeCmd transcribes one meeting, then runs the rest of the pipeline.
func (s *AppState) TranscribeCmd(id string, language *string, family *Family) (MeetingDetail, error) {
	if _, err := s.runTranscription(id, language, family); err != nil {
		_ = s.withStore(func(st *Store) error { return st.SetError(id, err.Error()) })
		s.emit("transcription:done", map[string]any{"meetingId": id})
		return MeetingDetail{}, err
	}
	detail, err := s.runPipeline(id)
	if err != nil {
		_ = s.withStore(func(st *Store) error { return st.SetError(id, err.Error()) })
		s.emit("transcription:done", map[string]any{"meetingId": id})
		return MeetingDetail{}, err
	}
	return detail, nil
}

func isSpeechLike(text string) bool {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return false
	}
	if strings.HasPrefix(trimmed, "(") && strings.HasSuffix(trimmed, ")") {
		return false
	}
	letters := []rune{}
	for _, r := range trimmed {
		if isAlphaNum(r) {
			letters = append(letters, r)
		}
	}
	if len(letters) < 8 {
		return true
	}
	counts := map[rune]int{}
	top := 0
	for _, letter := range letters {
		counts[letter]++
		if counts[letter] > top {
			top = counts[letter]
		}
	}
	return float32(top)/float32(len(letters)) < 0.45
}

func (s *AppState) runTranscription(id string, languageOverride *string, familyOverride *Family) (MeetingDetail, error) {
	settings := s.currentSettings()
	language := settings.MeetingLanguage
	if languageOverride != nil {
		language = *languageOverride
	}
	force := familyFromSettings(settings.ForceFamily)
	if familyOverride != nil {
		force = familyOverride
	}
	// The stored meeting language wins when no override came in, matching
	// the pipeline contract (run_pipeline passes the stored language).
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
		return MeetingDetail{}, err
	}
	resolved, err := s.resolveEngine(language, force)
	if err != nil {
		return MeetingDetail{}, err
	}
	family := resolved.family
	if err := s.withStore(func(st *Store) error {
		if err := st.SetLanguage(id, language); err != nil {
			return err
		}
		if err := st.SetModel(id, family.ID()); err != nil {
			return err
		}
		return st.SetStatus(id, statusTranscribing)
	}); err != nil {
		return MeetingDetail{}, err
	}
	mixed := filepath.Join(dir, "mixed.wav")
	if !fileExists(mixed) {
		return MeetingDetail{}, fmt.Errorf("This meeting has no audio file")
	}
	// A one-time download; failure leaves source labels in place.
	diarizeModels, diarizeErr := EnsureDiarizeModels(s.ModelsRoot)
	hasDiarize := diarizeErr == nil

	progress := func(done, total uint32) {
		s.emit("transcription:progress", map[string]any{
			"meetingId": id, "done": done, "total": total,
		})
	}
	var raw []RawSegment
	if resolved.ggml != "" {
		raw, err = TranscribeGgml(mixed, resolved.ggml, language, progress)
	} else {
		raw, err = Transcribe(mixed, *resolved.files, family, language, progress)
	}
	if err != nil {
		return MeetingDetail{}, err
	}
	timeline := speakerTimeline(dir)
	segments := []TranscriptSegment{}
	index := int64(0)
	for _, segment := range raw {
		if !isSpeechLike(segment.Text) {
			continue
		}
		speaker := speakerInWindow(timeline, segment.StartMs, segment.EndMs)
		if speaker == "" {
			speaker = SpeakerMic
		}
		segments = append(segments, TranscriptSegment{
			Index: index, StartMs: int64(segment.StartMs), EndMs: int64(segment.EndMs),
			Speaker: speaker, Text: segment.Text,
		})
		index++
	}
	if hasDiarize {
		var micTurns, systemTurns []SpeakerTurn
		if micPath := filepath.Join(dir, "mic.wav"); fileExists(micPath) {
			if turns, err := RunDiarization(micPath, diarizeModels); err == nil {
				micTurns = turns
			}
		}
		if systemPath := filepath.Join(dir, "system.wav"); fileExists(systemPath) {
			if turns, err := RunDiarization(systemPath, diarizeModels); err == nil {
				systemTurns = turns
			}
		}
		if micTurns != nil || systemTurns != nil {
			segments = AssignSpeakerLabels(segments, micTurns, systemTurns)
		}
	}

	var detail MeetingDetail
	err = s.withStore(func(st *Store) error {
		if err := st.ReplaceSegments(id, segments); err != nil {
			return err
		}
		if len(segments) == 0 {
			_ = st.SetError(id, "No speech was found in this recording.")
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return MeetingDetail{}, err
	}
	s.refreshSemantics(id)
	s.emit("transcription:done", map[string]any{"meetingId": id})
	return detail, nil
}

func speakerTimeline(dir string) []SpeakerSegment {
	read := func(name string) []float32 {
		path := filepath.Join(dir, name)
		if !fileExists(path) {
			return nil
		}
		_, samples, err := readMonoAudio(path)
		if err != nil {
			return nil
		}
		return samples
	}
	mic := read("mic.wav")
	system := read("system.wav")
	if len(mic) == 0 && len(system) == 0 {
		return []SpeakerSegment{}
	}
	return store.SpeakerTimeline(mic, system, TargetRate)
}

// resolvedEngine is the model that runs a meeting: sherpa ONNX files, or
// one ggml Whisper file when no sherpa whisper download exists.
type resolvedEngine struct {
	family Family
	files  *ModelFiles
	ggml   string
}

// resolveEngine picks the model that runs a meeting: the language family
// first, then any installed family that covers the language.
func (s *AppState) resolveEngine(language string, force *Family) (resolvedEngine, error) {
	preferred := FamilyFor(language, force)
	load := func(family Family) (resolvedEngine, error) {
		dir := filepath.Join(s.ModelsRoot, family.ID())
		if files, err := ResolveModelFiles(dir, family); err == nil {
			return resolvedEngine{family: family, files: &files}, nil
		}
		for _, repo := range MarketFamilyDirs(s.ModelsRoot, family) {
			if files, err := ResolveModelFiles(repo, family); err == nil {
				return resolvedEngine{family: family, files: &files}, nil
			}
		}
		if family == FamilyWhisper {
			if model, ok := GgmlInMarket(s.ModelsRoot); ok {
				return resolvedEngine{family: family, ggml: model}, nil
			}
		}
		return resolvedEngine{family: preferred}, fmt.Errorf("The %s model is not installed. Install it in Settings.", family.Label())
	}
	if resolved, err := load(preferred); err == nil {
		return resolved, nil
	}
	if force != nil {
		return resolvedEngine{family: preferred}, fmt.Errorf("The %s model is not installed. Install it in Settings.", preferred.Label())
	}
	candidates := AllFamilies()
	sort.SliceStable(candidates, func(i, j int) bool {
		rank := func(f Family) int {
			switch f {
			case FamilyWhisper:
				return 1
			case FamilyWhisperMedium:
				return 2
			}
			return 0
		}
		return rank(candidates[i]) < rank(candidates[j])
	})
	for _, family := range candidates {
		if family == preferred || !Supports(family, language) {
			continue
		}
		if resolved, err := load(family); err == nil {
			return resolved, nil
		}
	}
	return resolvedEngine{family: preferred}, fmt.Errorf("The %s model is not installed. Install it in Settings.", preferred.Label())
}

// --- Summary and enhance ---

func transcriptText(detail MeetingDetail) string {
	var out strings.Builder
	for _, segment := range detail.Segments {
		startMs := segment.StartMs
		if startMs < 0 {
			startMs = 0
		}
		out.WriteString(fmt.Sprintf("[%s] %s: %s\n",
			TimestampMs(uint64(startMs)), displaySpeakerName(detail, segment.Speaker), segment.Text))
	}
	return out.String()
}

func (s *AppState) runSummary(id string, recipeID *string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return detail, err
	}
	settings := s.currentSettings()
	recipe := "standard"
	if recipeID != nil {
		recipe = *recipeID
	}
	instructions, _ := RecipeInstructions(recipe, settings.Recipes)
	if len(detail.Segments) == 0 {
		return detail, fmt.Errorf("Transcribe the meeting first")
	}
	_ = s.withStore(func(st *Store) error { return st.SetStatus(id, statusSummarizing) })
	transcript := transcriptText(detail)
	var notes *string
	if strings.TrimSpace(detail.UserNotes) != "" {
		notes = &detail.UserNotes
	}
	summary, err := Summarize(settings, detail.Language, transcript, notes, instructions)
	if err != nil {
		return detail, err
	}
	items := []NewItem{}
	for _, action := range summary.Actions {
		items = append(items, NewItem{Kind: "action", Text: action.Text, Owner: action.Owner, Quote: action.Quote})
	}
	for _, decision := range summary.Decisions {
		items = append(items, NewItem{Kind: "decision", Text: decision.Text, Owner: decision.Owner, Quote: decision.Quote})
	}
	err = s.withStore(func(st *Store) error {
		if err := st.ReplaceItems(id, items); err != nil {
			return err
		}
		if err := st.SetSummary(id, summary.Summary); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return detail, err
	}
	if detail.Title == defaultTitle(detail.StartedAt) {
		if title, err := Title(settings, detail.Language, summary.Summary); err == nil && title != "" {
			_ = s.withStore(func(st *Store) error { return st.RenameMeeting(id, title) })
			_ = s.withStore(func(st *Store) error {
				loaded, err := st.Detail(id)
				detail = loaded
				return err
			})
		}
	}
	s.refreshSemantics(id)
	s.emit("summary:done", map[string]any{"meetingId": id})
	return detail, nil
}

func (s *AppState) enhanceFor(id string, recipeID *string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return detail, err
	}
	settings := s.currentSettings()
	recipe := "standard"
	if recipeID != nil {
		recipe = *recipeID
	}
	instructions, _ := RecipeInstructions(recipe, settings.Recipes)
	if len(detail.Segments) == 0 {
		return detail, fmt.Errorf("Transcribe the meeting first")
	}
	if detail.Summary == nil || strings.TrimSpace(*detail.Summary) == "" {
		return detail, fmt.Errorf("Write the first note before you enhance it")
	}
	itemsText := ""
	lines := []string{}
	for _, item := range detail.Items {
		lines = append(lines, fmt.Sprintf("- (%s) %s", item.Kind, item.Text))
	}
	itemsText = strings.Join(lines, "\n")
	transcript := transcriptText(detail)
	var notes *string
	if strings.TrimSpace(detail.UserNotes) != "" {
		notes = &detail.UserNotes
	}
	sink := func(text string) {
		s.emit("summary:delta", map[string]any{
			"meetingId": id, "kind": "enhanced", "text": text,
		})
	}
	enhanced, err := EnhanceStreaming(settings, detail.Language, transcript, *detail.Summary, itemsText, notes, instructions, sink)
	if err != nil {
		return detail, err
	}
	err = s.withStore(func(st *Store) error {
		if err := st.SetEnhancedSummary(id, enhanced); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return detail, err
	}
	s.refreshSemantics(id)
	s.emit("summary:done", map[string]any{"meetingId": id})
	return detail, nil
}

// SummarizeCmd writes the first note, then enhances it best-effort.
func (s *AppState) SummarizeCmd(id string, recipeID *string) (MeetingDetail, error) {
	detail, err := s.runSummary(id, recipeID)
	if err != nil {
		_ = s.withStore(func(st *Store) error { return st.SetError(id, err.Error()) })
		s.emit("summary:done", map[string]any{"meetingId": id})
		return detail, err
	}
	if detail.EnhancedSummary == nil || strings.TrimSpace(*detail.EnhancedSummary) == "" {
		_, _ = s.enhanceFor(id, nil)
		var refreshed MeetingDetail
		_ = s.withStore(func(st *Store) error {
			loaded, err := st.Detail(id)
			refreshed = loaded
			return err
		})
		return refreshed, nil
	}
	return detail, nil
}

// EnhanceNotesCmd writes the Enhanced variant only.
func (s *AppState) EnhanceNotesCmd(id string, recipeID *string) (MeetingDetail, error) {
	return s.enhanceFor(id, recipeID)
}

// DraftEmailCmd drafts a follow-up email from a finished note.
func (s *AppState) DraftEmailCmd(meetingID string) (string, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(meetingID)
		detail = loaded
		return err
	})
	if err != nil {
		return "", err
	}
	if detail.Summary == nil || strings.TrimSpace(*detail.Summary) == "" {
		return "", fmt.Errorf("Write the notes first")
	}
	items := []string{}
	for _, item := range detail.Items {
		items = append(items, fmt.Sprintf("%s: %s", item.Kind, item.Text))
	}
	return DraftEmail(s.currentSettings(), detail.Language, detail.Title, *detail.Summary, items)
}

// --- Models ---

// ModelsStatusCmd lists every family with install state.
func (s *AppState) ModelsStatusCmd() []FamilyStatus {
	return FamilyStatuses(func(family Family) (bool, uint64) {
		dir := filepath.Join(s.ModelsRoot, family.ID())
		installed := ModelInstalled(dir, family)
		var bytes uint64
		if installed {
			bytes = DirSize(dir)
		}
		for _, repo := range MarketFamilyDirs(s.ModelsRoot, family) {
			if ModelInstalled(repo, family) {
				installed = true
				bytes += DirSize(repo)
			}
		}
		if family == FamilyWhisper {
			if model, ok := GgmlInMarket(s.ModelsRoot); ok {
				installed = true
				if info, err := os.Stat(model); err == nil {
					bytes += uint64(info.Size())
				}
			}
		}
		return installed, bytes
	})
}

// UninstallModelCmd removes one family installed files.
func (s *AppState) UninstallModelCmd(family Family) ([]FamilyStatus, error) {
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return nil, fmt.Errorf("Stop the recording before removing a model")
	}
	dir := filepath.Join(s.ModelsRoot, family.ID())
	if fileExists(dir) {
		if err := os.RemoveAll(dir); err != nil {
			return nil, err
		}
	}
	for _, repo := range MarketFamilyDirs(s.ModelsRoot, family) {
		_ = os.RemoveAll(repo)
	}
	os.Remove(filepath.Join(s.ModelsRoot, family.ID()+".tar.bz2"))
	return s.ModelsStatusCmd(), nil
}

// InstallModelCmd downloads and unpacks one family with progress events.
func (s *AppState) InstallModelCmd(family Family) ([]FamilyStatus, error) {
	_, err := InstallFamily(family, s.ModelsRoot, func(done, total uint64) {
		s.emit("model:progress", map[string]any{
			"family": family.ID(), "done": done, "total": total,
		})
	})
	if err != nil {
		return nil, err
	}
	return s.ModelsStatusCmd(), nil
}

func (s *AppState) PauseModelInstallCmd(family Family) {
	SetDownloadPaused(family, true)
}

func (s *AppState) ResumeModelInstallCmd(family Family) {
	SetDownloadPaused(family, false)
}

// --- Backup commands ---

func (s *AppState) BackupFoldersCmd() []StorageFolder {
	home, _ := os.UserHomeDir()
	return storageFolders(home)
}

// BackupNowCmd archives the library and uploads it manually.
func (s *AppState) BackupNowCmd(settings Settings) (BackupResult, error) {
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return BackupResult{}, fmt.Errorf("Stop the recording before you back up")
	}
	var data BackupData
	err := s.withStore(func(st *Store) error {
		exported, err := st.ExportBackup()
		data = exported
		return err
	})
	if err != nil {
		return BackupResult{}, err
	}
	var passphrase *string
	if strings.TrimSpace(settings.Backup.Passphrase) != "" {
		passphrase = &settings.Backup.Passphrase
	}
	archivePath, createdAt, err := createArchive(data, settings.Backup.IncludeAudio, s.MeetingsRoot, s.DataDir, passphrase)
	if err != nil {
		return BackupResult{}, err
	}
	name := filepath.Base(archivePath)
	result, err := uploadBackup(settings.Backup, archivePath, name, createdAt)
	if err != nil {
		return BackupResult{}, err
	}
	s.settingsMu.Lock()
	stored := s.settings
	stored.Backup.LastBackupAt = &result.CreatedAt
	stored.Backup.LastBackupDetail = &result.Location
	saveErr := saveSettingsFile(s.SettingsPath, stored)
	if saveErr == nil {
		s.settings = stored
	}
	s.settingsMu.Unlock()
	if saveErr != nil {
		return BackupResult{}, saveErr
	}
	return result, nil
}

// RestoreBackupCmd restores one archive file. Existing meetings stay put.
func (s *AppState) RestoreBackupCmd(path string, passphrase *string) (ImportOutcome, error) {
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return ImportOutcome{}, fmt.Errorf("Stop the recording before you restore")
	}
	if !fileExists(path) {
		return ImportOutcome{}, fmt.Errorf("That backup file does not exist")
	}
	candidate := ""
	if passphrase != nil {
		candidate = *passphrase
	}
	if strings.TrimSpace(candidate) == "" {
		candidate = s.currentSettings().Backup.Passphrase
	}
	var storedPassphrase *string
	if strings.TrimSpace(candidate) != "" {
		storedPassphrase = &candidate
	}
	var outcome ImportOutcome
	err := s.withStore(func(st *Store) error {
		loaded, err := restoreArchive(st, s.MeetingsRoot, path, storedPassphrase)
		outcome = loaded
		return err
	})
	return outcome, err
}

// --- Export and audio passthrough ---

func (s *AppState) MeetingAudioCmd(id string) (*string, error) {
	var out *string
	err := s.withStore(func(st *Store) error {
		dir, err := st.MeetingDir(id)
		if err != nil || dir == nil {
			return err
		}
		path := filepath.Join(*dir, "mixed.wav")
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
	saved := s.currentSettings().OllamaURL
	target := saved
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

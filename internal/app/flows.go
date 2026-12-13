package app

// Recording lifecycle, transcription and summary pipeline, chat, models,
// and backup commands. Engine resolution reads downloaded market folders.

import (
	"archive/zip"
	"com.muesli.app/internal/audio"
	"com.muesli.app/internal/store"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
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
		s.emit("notify", map[string]any{"title": "Recording saved", "body": "Notes are being written on this Mac."})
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
			s.emit("notify", map[string]any{"title": "Notes ready", "body": fmt.Sprintf("%s is transcribed and summarized.", detail.Title)})
		} else {
			_ = s.withStore(func(st *Store) error { return st.SetError(id, err.Error()) })
			s.emit("notify", map[string]any{"title": "Notes unavailable", "body": err.Error()})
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
			segments = applyEnrolledVoices(dir, segments, diarizeModels.Embedding, s.ModelsRoot)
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
		for _, repoID := range DownloadedMarketIDs(s.ModelsRoot) {
			repoDir, err := MarketDir(s.ModelsRoot, repoID)
			if err != nil {
				continue
			}
			if files, err := ResolveMarketFiles(repoDir); err == nil {
				return resolvedEngine{family: family, files: &files}, nil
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

// effectiveRecipe picks the template for one run: an explicit pick
// wins, then the meeting's own choice, then the default setting.
func effectiveRecipe(explicit *string, detail MeetingDetail, settings Settings) string {
	if explicit != nil && *explicit != "" {
		return *explicit
	}
	if detail.RecipeID != nil && *detail.RecipeID != "" {
		return *detail.RecipeID
	}
	if settings.DefaultRecipe != "" {
		return settings.DefaultRecipe
	}
	return "standard"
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
	recipe := effectiveRecipe(recipeID, detail, settings)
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
	recipe := effectiveRecipe(recipeID, detail, settings)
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

// runRevision rewrites one meeting text block from a chat instruction.
// An optional passage targets the edit at one highlighted span.
func (s *AppState) runRevision(detail MeetingDetail, label, current, instruction, passage string, sink DeltaSink) (string, error) {
	settings := s.currentSettings()
	passageBlock := ""
	if strings.TrimSpace(passage) != "" {
		passageBlock = fmt.Sprintf("\n\nPassage to revise in place:\n\n%s\n\nKeep the rest unchanged except where the edit requires a fit.", strings.TrimSpace(passage))
	}
	question := fmt.Sprintf("Current %s:\n\n%s%s\n\nInstruction: %s\n\nTranscript for detail:\n\n%s",
		label, current, passageBlock, instruction, transcriptText(detail))
	revised, err := AskStream(settings,
		"You revise meeting notes. Output only the full revised text in Markdown, with no preamble.",
		nil, question, sink, nil)
	if err != nil {
		return "", err
	}
	revised = strings.TrimSpace(revised)
	if revised == "" {
		return "", fmt.Errorf("The revision came back empty")
	}
	return revised, nil
}

func (s *AppState) loadDetail(id string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	return detail, err
}

// ReviseEnhancedCmd rewrites the Enhanced variant from one chat instruction.
func (s *AppState) ReviseEnhancedCmd(id string, instruction string, passage string) (MeetingDetail, error) {
	detail, err := s.loadDetail(id)
	if err != nil {
		return detail, err
	}
	instruction = strings.TrimSpace(instruction)
	if instruction == "" {
		return detail, fmt.Errorf("Tell Muesli how to revise the notes")
	}
	if detail.EnhancedSummary == nil || strings.TrimSpace(*detail.EnhancedSummary) == "" {
		return detail, fmt.Errorf("Write the Enhanced notes first")
	}
	sink := func(text string) {
		s.emit("summary:delta", map[string]any{
			"meetingId": id, "kind": "enhanced", "text": text,
		})
	}
	revised, err := s.runRevision(detail, "enhanced notes", *detail.EnhancedSummary, instruction, passage, sink)
	if err != nil {
		return detail, err
	}
	err = s.withStore(func(st *Store) error {
		if err := st.SetEnhancedSummary(id, revised); err != nil {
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

// ReviseSummaryCmd rewrites the standard summary from one chat instruction.
func (s *AppState) ReviseSummaryCmd(id string, instruction string, passage string) (MeetingDetail, error) {
	detail, err := s.loadDetail(id)
	if err != nil {
		return detail, err
	}
	instruction = strings.TrimSpace(instruction)
	if instruction == "" {
		return detail, fmt.Errorf("Tell Muesli how to revise the summary")
	}
	if detail.Summary == nil || strings.TrimSpace(*detail.Summary) == "" {
		return detail, fmt.Errorf("Write the notes first")
	}
	revised, err := s.runRevision(detail, "summary", *detail.Summary, instruction, passage, func(string) {})
	if err != nil {
		return detail, err
	}
	err = s.withStore(func(st *Store) error {
		if err := st.SetSummary(id, revised); err != nil {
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

// ReviseNotesCmd rewrites the private meeting notes from one chat instruction.
func (s *AppState) ReviseNotesCmd(id string, instruction string, passage string) (MeetingDetail, error) {
	detail, err := s.loadDetail(id)
	if err != nil {
		return detail, err
	}
	instruction = strings.TrimSpace(instruction)
	if instruction == "" {
		return detail, fmt.Errorf("Tell Muesli how to revise the notes")
	}
	revised, err := s.runRevision(detail, "private notes", detail.UserNotes, instruction, passage, func(string) {})
	if err != nil {
		return detail, err
	}
	err = s.withStore(func(st *Store) error {
		if err := st.SetUserNotes(id, revised); err != nil {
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

var transcriptLinePattern = regexp.MustCompile(`^\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]\s*([^:\]]{1,40}):\s*(.+)$`)

// ImportTranscriptCmd turns pasted or uploaded transcript text into
// a meeting, then writes its first notes best-effort.
func (s *AppState) ImportTranscriptCmd(title string, text string) (MeetingDetail, error) {
	segments := []TranscriptSegment{}
	for _, raw := range strings.Split(text, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		if strings.TrimSpace(title) == "" && strings.HasPrefix(line, "#") {
			title = strings.TrimSpace(strings.TrimPrefix(line, "#"))
			continue
		}
		match := transcriptLinePattern.FindStringSubmatch(line)
		if match == nil {
			start := int64(0)
			if len(segments) > 0 {
				start = segments[len(segments)-1].StartMs
			}
			segments = append(segments, TranscriptSegment{
				Index: int64(len(segments)), StartMs: start, EndMs: start + 5000,
				Speaker: "Speaker", Text: line,
			})
			continue
		}
		var startMs int64
		if match[3] != "" {
			hours, _ := strconv.ParseInt(match[1], 10, 64)
			minutes, _ := strconv.ParseInt(match[2], 10, 64)
			seconds, _ := strconv.ParseInt(match[3], 10, 64)
			startMs = ((hours*60+minutes)*60 + seconds) * 1000
		} else {
			minutes, _ := strconv.ParseInt(match[1], 10, 64)
			seconds, _ := strconv.ParseInt(match[2], 10, 64)
			startMs = (minutes*60 + seconds) * 1000
		}
		segments = append(segments, TranscriptSegment{
			Index: int64(len(segments)), StartMs: startMs, EndMs: startMs + 5000,
			Speaker: strings.TrimSpace(match[4]), Text: strings.TrimSpace(match[5]),
		})
	}
	if len(segments) == 0 {
		return MeetingDetail{}, fmt.Errorf("That transcript is empty")
	}
	for i := range segments {
		if i+1 < len(segments) {
			segments[i].EndMs = segments[i+1].StartMs
		}
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = "Imported transcript"
	}
	id := newUUIDv4()
	settings := s.currentSettings()
	meeting := NewMeeting{
		ID: id, Title: title, StartedAt: nowRFC3339(),
		Language: settings.MeetingLanguage,
		Dir:      filepath.Join(s.MeetingsRoot, id),
	}
	err := s.withStore(func(st *Store) error {
		if err := st.InsertMeeting(meeting); err != nil {
			return err
		}
		return st.ReplaceSegments(id, segments)
	})
	if err != nil {
		return MeetingDetail{}, err
	}
	detail, err := s.loadDetail(id)
	if err != nil {
		return detail, err
	}
	if summarized, err := s.runSummary(id, nil); err == nil {
		detail = summarized
	}
	return detail, nil
}

// DictateCmd transcribes one short voice clip (WAV bytes from the
// chat composer) with the configured local STT engine.
func (s *AppState) DictateCmd(data []byte) (string, error) {
	if len(data) == 0 {
		return "", fmt.Errorf("That recording is empty")
	}
	if len(data) > 25<<20 {
		return "", fmt.Errorf("That recording is too long")
	}
	settings := s.currentSettings()
	resolved, err := s.resolveEngine(settings.MeetingLanguage, familyFromSettings(settings.ForceFamily))
	if err != nil {
		return "", err
	}
	dir := filepath.Join(s.DataDir, "dictation")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	tmp, err := os.CreateTemp(dir, "clip-*.wav")
	if err != nil {
		return "", err
	}
	path := tmp.Name()
	defer os.Remove(path)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return "", err
	}
	if err := tmp.Close(); err != nil {
		return "", err
	}
	progress := func(done, total uint32) {}
	var raw []RawSegment
	if resolved.ggml != "" {
		raw, err = TranscribeGgml(path, resolved.ggml, settings.MeetingLanguage, progress)
	} else {
		raw, err = Transcribe(path, *resolved.files, resolved.family, settings.MeetingLanguage, progress)
	}
	if err != nil {
		return "", err
	}
	parts := []string{}
	for _, segment := range raw {
		if isSpeechLike(segment.Text) {
			parts = append(parts, strings.TrimSpace(segment.Text))
		}
	}
	return strings.Join(parts, " "), nil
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
		s.reportDownloadProgress(family.ID(), done, total)
	})
	if err != nil {
		return nil, err
	}
	s.finishDownload(family.Label())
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
	return s.runBackup(settings)
}

func (s *AppState) runBackup(settings Settings) (BackupResult, error) {
	if !s.backupRunning.CompareAndSwap(false, true) {
		return BackupResult{}, fmt.Errorf("A backup is already running")
	}
	defer s.backupRunning.Store(false)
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
	_ = pruneLocalBackups(s.DataDir, 5)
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

// StartScheduledBackup checks the backup schedule hourly and runs
// due backups in the background.
func (s *AppState) StartScheduledBackup() {
	go func() {
		s.runScheduledBackup()
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			s.runScheduledBackup()
		}
	}()
}

func (s *AppState) runScheduledBackup() {
	settings := s.currentSettings()
	var period time.Duration
	switch settings.Backup.Schedule {
	case "daily":
		period = 24 * time.Hour
	case "weekly":
		period = 7 * 24 * time.Hour
	default:
		return
	}
	if settings.Backup.LastBackupAt != nil {
		if last, err := time.Parse(time.RFC3339, *settings.Backup.LastBackupAt); err == nil && time.Since(last) < period {
			return
		}
	}
	result, err := s.runBackup(settings)
	if err != nil {
		s.emit("notify", map[string]any{"title": "Backup failed", "body": err.Error()})
		return
	}
	s.emit("notify", map[string]any{"title": "Backup complete", "body": result.Location})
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
		loaded, err := restoreArchive(st, s.MeetingsRoot, s.DataDir, path, storedPassphrase)
		outcome = loaded
		return err
	})
	return outcome, err
}

// ExportAllCmd writes one zip with the library archive, the settings
// file as stored (secrets stay in the keychain), chat recipes, and
// note asset files. Audio follows the backup audio toggle setting.
func (s *AppState) ExportAllCmd() (*string, error) {
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return nil, fmt.Errorf("Stop the recording before you export")
	}
	settings := s.currentSettings()
	var data BackupData
	err := s.withStore(func(st *Store) error {
		exported, err := st.ExportBackup()
		data = exported
		return err
	})
	if err != nil {
		return nil, err
	}
	var passphrase *string
	if strings.TrimSpace(settings.Backup.Passphrase) != "" {
		passphrase = &settings.Backup.Passphrase
	}
	archivePath, _, err := createArchive(data, settings.Backup.IncludeAudio, s.MeetingsRoot, s.DataDir, passphrase)
	if err != nil {
		return nil, err
	}
	defer os.Remove(archivePath)
	name := "muesli-export-" + time.Now().UTC().Format("20060102-150405") + ".zip"
	target, err := s.saveDialog(name, "ZIP", "*.zip")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	out, err := os.Create(target)
	if err != nil {
		return nil, err
	}
	defer out.Close()
	zw := zip.NewWriter(out)
	copyEntry := func(entry, source string) error {
		file, err := os.Open(source)
		if err != nil {
			return err
		}
		defer file.Close()
		header := &zip.FileHeader{Name: entry, Method: zip.Store}
		writer, err := zw.CreateHeader(header)
		if err != nil {
			return err
		}
		_, err = io.Copy(writer, file)
		return err
	}
	if err := copyEntry("library.zip", archivePath); err != nil {
		return nil, err
	}
	if fileExists(s.SettingsPath) {
		if err := copyEntry("settings.json", s.SettingsPath); err != nil {
			return nil, err
		}
	}
	var chatRecipes []ChatRecipe
	err = s.withStore(func(st *Store) error {
		recipes, err := st.ListChatRecipes()
		chatRecipes = recipes
		return err
	})
	if err != nil {
		return nil, err
	}
	if chatRecipes == nil {
		chatRecipes = []ChatRecipe{}
	}
	recipesJSON, err := json.Marshal(chatRecipes)
	if err != nil {
		return nil, err
	}
	header := &zip.FileHeader{Name: "chat-recipes.json", Method: zip.Deflate}
	writer, err := zw.CreateHeader(header)
	if err != nil {
		return nil, err
	}
	if _, err := writer.Write(recipesJSON); err != nil {
		return nil, err
	}
	assetsDir := filepath.Join(s.DataDir, "note-assets")
	if entries, err := os.ReadDir(assetsDir); err == nil {
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			if err := copyEntry("note-assets/"+entry.Name(), filepath.Join(assetsDir, entry.Name())); err != nil {
				return nil, err
			}
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return &target, nil
}

// ImportAllCmd restores a full export: library meetings additively,
// chat recipes, note assets, and settings as stored on disk.
func (s *AppState) ImportAllCmd(path string, passphrase *string) (ImportOutcome, error) {
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return ImportOutcome{}, fmt.Errorf("Stop the recording before you import")
	}
	if !fileExists(path) {
		return ImportOutcome{}, fmt.Errorf("That export file does not exist")
	}
	zr, err := zip.OpenReader(path)
	if err != nil {
		return ImportOutcome{}, err
	}
	defer zr.Close()
	readEntry := func(name string) ([]byte, bool) {
		for _, file := range zr.File {
			if file.Name != name {
				continue
			}
			rc, err := file.Open()
			if err != nil {
				return nil, false
			}
			defer rc.Close()
			data, err := io.ReadAll(rc)
			if err != nil {
				return nil, false
			}
			return data, true
		}
		return nil, false
	}
	var settingsBytes []byte
	if data, ok := readEntry("settings.json"); ok {
		settingsBytes = data
	}
	var chatRecipes []ChatRecipe
	if data, ok := readEntry("chat-recipes.json"); ok {
		_ = json.Unmarshal(data, &chatRecipes)
	}
	type assetFile struct {
		name string
		data []byte
	}
	assets := []assetFile{}
	for _, file := range zr.File {
		if !strings.HasPrefix(file.Name, "note-assets/") {
			continue
		}
		name := strings.TrimPrefix(file.Name, "note-assets/")
		if strings.ContainsAny(name, "/\\") || name == "." || name == ".." {
			continue
		}
		if data, ok := readEntry(file.Name); ok {
			assets = append(assets, assetFile{name: name, data: data})
		}
	}
	var outcome ImportOutcome
	if library, ok := func() ([]byte, bool) {
		for _, file := range zr.File {
			if file.Name != "library.zip" {
				continue
			}
			rc, err := file.Open()
			if err != nil {
				return nil, false
			}
			defer rc.Close()
			data, err := io.ReadAll(rc)
			return data, err == nil
		}
		return nil, false
	}(); ok {
		tmp, err := os.CreateTemp(filepath.Join(s.DataDir, "backups"), "library-*.zip")
		if err != nil {
			return ImportOutcome{}, err
		}
		tmpPath := tmp.Name()
		defer os.Remove(tmpPath)
		if _, err := tmp.Write(library); err != nil {
			tmp.Close()
			return ImportOutcome{}, err
		}
		tmp.Close()
		pass := passphrase
		err = s.withStore(func(st *Store) error {
			loaded, err := restoreArchive(st, s.MeetingsRoot, s.DataDir, tmpPath, pass)
			outcome = loaded
			return err
		})
		if err != nil {
			return ImportOutcome{}, err
		}
	}
	if len(assets) > 0 {
		assetsDir := filepath.Join(s.DataDir, "note-assets")
		if err := os.MkdirAll(assetsDir, 0o755); err != nil {
			return ImportOutcome{}, err
		}
		for _, asset := range assets {
			if err := os.WriteFile(filepath.Join(assetsDir, asset.name), asset.data, 0o644); err != nil {
				return ImportOutcome{}, err
			}
		}
	}
	if len(chatRecipes) > 0 {
		err := s.withStore(func(st *Store) error {
			for _, recipe := range chatRecipes {
				if err := st.UpsertChatRecipe(recipe); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return ImportOutcome{}, err
		}
	}
	if len(settingsBytes) > 0 {
		merged := LoadSettings(s.SettingsPath)
		if err := json.Unmarshal(settingsBytes, &merged); err == nil {
			HydrateSecrets(&merged)
			s.settingsMu.Lock()
			if err := saveSettingsFile(s.SettingsPath, merged); err == nil {
				s.settings = merged
			}
			s.settingsMu.Unlock()
		}
	}
	return outcome, nil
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

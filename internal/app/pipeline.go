package app

// Transcription pipeline: recovery, engine resolution, and the
// runTranscription path shared by recording finish and manual retries.

import (
	"com.oatara.app/internal/audio"
	"com.oatara.app/internal/store"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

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
	mixed := audio.SourcePath(dir, "mixed")
	if !fileExists(mixed) {
		return MeetingDetail{}, fmt.Errorf("This meeting has no audio file")
	}
	// A one-time download; failure leaves source labels in place.
	diarizeModels, diarizeErr := EnsureDiarizeModels(s.ModelsRoot)
	hasDiarize := diarizeErr == nil
	if diarizeErr != nil {
		s.emit("notify", map[string]any{"title": "Speaker separation unavailable", "body": diarizeErr.Error()})
	}

	progress := func(done, total uint32) {
		s.emit("transcription:progress", map[string]any{
			"meetingId": id, "done": done, "total": total,
		})
	}
	if strings.TrimSpace(language) == "" || strings.EqualFold(language, "auto") {
		if langPath, ok := audioModelPath(s.ModelsRoot, "langid"); ok {
			if detected, detectErr := DetectLanguageWithModel(mixed, langPath); detectErr == nil && detected != "" {
				language = detected
			}
		}
	}
	skipASR := false
	if vadPath, ok := audioModelPath(s.ModelsRoot, "vad"); ok {
		if speech, vadErr := SpeechSegmentsWithVAD(mixed, vadPath); vadErr == nil && len(speech) == 0 {
			skipASR = true
		}
	}
	var raw []RawSegment
	options := TranscribeOptions{Vocabulary: VocabularyTerms(settings.Jargon)}
	if !skipASR {
		switch {
		case resolved.gguf != "":
			raw, err = TranscribeGGUFWithOptions(mixed, resolved.gguf, language, options, progress)
		case resolved.ggml != "":
			raw, err = TranscribeGgmlWithOptions(mixed, resolved.ggml, language, options, progress)
		default:
			raw, err = TranscribeWithOptions(mixed, *resolved.files, family, language, options, progress)
		}
		if err != nil {
			return MeetingDetail{}, err
		}
	}
	raw = SplitLongSegments(raw)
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
			Speaker: speaker, Text: ApplyJargon(segment.Text, settings.Jargon),
		})
		index++
	}
	diarizationStatus := ""
	if hasDiarize {
		var micTurns, systemTurns []SpeakerTurn
		if micPath := audio.SourcePath(dir, "mic"); fileExists(micPath) {
			if turns, err := RunDiarization(micPath, diarizeModels); err == nil {
				micTurns = turns
			}
		}
		if systemPath := audio.SourcePath(dir, "system"); fileExists(systemPath) {
			if turns, err := RunDiarization(systemPath, diarizeModels); err == nil {
				systemTurns = turns
			}
		}
		diarizationRan := micTurns != nil || systemTurns != nil
		if diarizationRan {
			segments = splitSegmentsAtTurns(segments, micTurns, systemTurns)
			segments = AssignSpeakerLabels(segments, micTurns, systemTurns, settings.Introductions)
			segments = mergeSimilarClusters(dir, segments, diarizeModels.Embedding)
			segments = applyEnrolledVoices(dir, segments, diarizeModels.Embedding, s.ModelsRoot)
			diarizationStatus = "ok"
		}
	}
	if !hasDiarize {
		diarizationStatus = "unavailable"
	}
	segments = qaCleanupSegments(segments)
	if settings.TranscriptQA {
		segments = s.qaFixSegments(settings, segments)
	}

	var detail MeetingDetail
	err = s.withStore(func(st *Store) error {
		if err := st.ReplaceSegments(id, segments); err != nil {
			return err
		}
		if len(segments) == 0 {
			_ = st.SetError(id, "No speech was found in this recording.")
		}
		if diarizationStatus != "" {
			_ = st.SetDiarizationStatus(id, diarizationStatus)
		}
		if settings.DeleteMeetingAudio {
			removeMeetingAudio(dir)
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

// removeMeetingAudio deletes local audio archives after transcription when
// the user opts out of retaining meeting audio.
func removeMeetingAudio(dir string) {
	for _, name := range []string{
		"mic.flac", "system.flac", "mixed.flac",
		"mic.wav", "system.wav", "mixed.wav", "mixed.playback.wav",
	} {
		_ = os.Remove(filepath.Join(dir, name))
	}
}

func speakerTimeline(dir string) []SpeakerSegment {
	read := func(stem string) []float32 {
		path := audio.SourcePath(dir, stem)
		if !fileExists(path) {
			return nil
		}
		_, samples, err := readMonoAudio(path)
		if err != nil {
			return nil
		}
		return samples
	}
	mic := read("mic")
	system := read("system")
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
	gguf   string
}

// resolveEngine picks the model that runs a meeting: a local custom GGUF
// first, then the language family, then any installed family that covers
// the language.
func (s *AppState) resolveEngine(language string, force *Family) (resolvedEngine, error) {
	if custom := strings.TrimSpace(s.currentSettings().CustomGGUFPath); custom != "" {
		info, err := os.Stat(custom)
		if err != nil || info.IsDir() || !strings.HasSuffix(strings.ToLower(custom), ".gguf") {
			return resolvedEngine{}, fmt.Errorf("Custom GGUF model file is missing: %s", custom)
		}
		return resolvedEngine{family: FamilyWhisper, gguf: custom}, nil
	}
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
	return resolvedEngine{family: preferred}, fmt.Errorf("No speech model installed. Install one in Settings.")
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

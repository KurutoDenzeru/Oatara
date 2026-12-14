package app

// Note generation and revision: summary, enhance, revise commands,
// transcript import, dictation, and email drafts.

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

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
	summary, err := Summarize(settings, summaryLanguageFor(settings, detail.Language), transcript, notes, instructions)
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
		if title, err := Title(settings, summaryLanguageFor(settings, detail.Language), summary.Summary); err == nil && title != "" {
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
	enhanced, err := EnhanceStreaming(settings, summaryLanguageFor(settings, detail.Language), transcript, *detail.Summary, itemsText, notes, instructions, sink)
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
		return detail, fmt.Errorf("Tell Oatara how to revise the notes")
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
		return detail, fmt.Errorf("Tell Oatara how to revise the summary")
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
		return detail, fmt.Errorf("Tell Oatara how to revise the notes")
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

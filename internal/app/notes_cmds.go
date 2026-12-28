package app

// Meeting text commands and standalone note commands.

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"com.oatara.app/internal/audio"
)

func (s *AppState) SetMeetingNotesCmd(id, notes string) error {
	err := s.withStore(func(st *Store) error { return st.SetUserNotes(id, notes) })
	if err == nil {
		s.refreshSemantics(id)
	}
	return err
}

// SetMeetingSummaryCmd restores a summary after a chat edit undo.
func (s *AppState) SetMeetingSummaryCmd(id, summary string) error {
	err := s.withStore(func(st *Store) error { return st.SetSummary(id, summary) })
	if err == nil {
		s.refreshSemantics(id)
	}
	return err
}

// SetEnhancedSummaryCmd restores enhanced notes after a chat edit undo.
func (s *AppState) SetEnhancedSummaryCmd(id, summary string) error {
	err := s.withStore(func(st *Store) error { return st.SetEnhancedSummary(id, summary) })
	if err == nil {
		s.refreshSemantics(id)
	}
	return err
}

func (s *AppState) SetSpeakersCmd(id string, speakers map[string]string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		if err := st.SetSpeakers(id, speakers); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err == nil {
		s.refreshSemantics(id)
	}
	return detail, err
}

// EnrollSpeakerCmd stores one consented voice print from a meeting clip.
// The clip comes from this meeting audio. Consent must be true.
func (s *AppState) EnrollSpeakerCmd(meetingID, name string, consent bool) error {
	if !consent {
		return fmt.Errorf("voice enrollment needs consent")
	}
	var dir string
	err := s.withStore(func(st *Store) error {
		found, err := st.MeetingDir(meetingID)
		if err != nil {
			return err
		}
		if found == nil {
			return fmt.Errorf("Meeting %s does not exist", meetingID)
		}
		dir = *found
		return nil
	})
	if err != nil {
		return err
	}
	clip := audio.SourcePath(dir, "mic")
	if !fileExists(clip) {
		clip = audio.SourcePath(dir, "mixed")
	}
	return EnrollSpeaker(s.ModelsRoot, clip, name, consent)
}

// EnrolledSpeakersCmd lists enrolled voice names for the speakers dialog.
func (s *AppState) EnrolledSpeakersCmd() ([]string, error) {
	speakers, err := LoadVoiceprints(s.ModelsRoot)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(speakers))
	for _, speaker := range speakers {
		names = append(names, speaker.Name)
	}
	return names, nil
}

// DeleteEnrolledSpeakerCmd removes one voice print from this device.
func (s *AppState) DeleteEnrolledSpeakerCmd(name string) error {
	if err := DeleteEnrolled(s.ModelsRoot, name); err != nil {
		return fmt.Errorf("forget speaker: %w", err)
	}
	return nil
}

// DiarizeMeetingCmd runs speaker separation for one meeting whose models
// were unavailable during transcription. Stored segments keep their text;
// only labels change.
func (s *AppState) DiarizeMeetingCmd(id string) (MeetingDetail, error) {
	var detail MeetingDetail
	var dir string
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		if err != nil {
			return err
		}
		detail = loaded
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
	if detail.DiarizationStatus == "ok" {
		return MeetingDetail{}, fmt.Errorf("Speaker separation already ran for this meeting")
	}
	models, err := EnsureDiarizeModels(s.ModelsRoot)
	if err != nil {
		_ = s.withStore(func(st *Store) error { return st.SetDiarizationStatus(id, "unavailable") })
		return MeetingDetail{}, fmt.Errorf("speaker separation unavailable: %w", err)
	}
	run := func(stem string) []SpeakerTurn {
		path := audio.SourcePath(dir, stem)
		if !fileExists(path) {
			return nil
		}
		turns, runErr := RunDiarization(path, models)
		if runErr != nil {
			return nil
		}
		return turns
	}
	micTurns := run("mic")
	systemTurns := run("system")
	if micTurns == nil && systemTurns == nil {
		return MeetingDetail{}, fmt.Errorf("No speaker turns found in this recording")
	}
	segments := splitSegmentsAtTurns(detail.Segments, micTurns, systemTurns)
	segments = AssignSpeakerLabels(segments, micTurns, systemTurns, s.currentSettings().Introductions)
	segments = mergeSimilarClusters(dir, segments, models.Embedding)
	segments = applyEnrolledVoices(dir, segments, models.Embedding, s.ModelsRoot)
	segments = qaCleanupSegments(segments)
	err = s.withStore(func(st *Store) error {
		if err := st.ReplaceSegments(id, segments); err != nil {
			return err
		}
		if err := st.SetDiarizationStatus(id, "ok"); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return MeetingDetail{}, err
	}
	s.refreshSemantics(id)
	return detail, nil
}

func (s *AppState) refreshSemantics(meetingID string) {
	var ids []int64
	_ = s.withStore(func(st *Store) error {
		found, err := st.InvalidateChunks(meetingID)
		ids = found
		return err
	})
	if len(ids) > 0 {
		_ = s.Semantic.Remove(ids)
	}
	s.scheduleSemanticIndex()
}

// --- Notes ---

func (s *AppState) ListNotesCmd() ([]Note, error) {
	var out []Note
	err := s.withStore(func(st *Store) error {
		notes, err := st.ListNotes()
		out = notes
		return err
	})
	return out, err
}

// SearchNotesCmd returns notes matching a term in title or body.
func (s *AppState) SearchNotesCmd(query string) ([]Note, error) {
	var out []Note
	err := s.withStore(func(st *Store) error {
		notes, err := st.SearchNotes(query)
		out = notes
		return err
	})
	return out, err
}

func (s *AppState) SaveNoteCmd(note Note) (Note, error) {
	var out Note
	err := s.withStore(func(st *Store) error {
		saved, err := st.UpsertNote(note)
		out = saved
		return err
	})
	if err == nil {
		s.scheduleSemanticIndex()
	}
	return out, err
}

func (s *AppState) RenameNoteCmd(id, title string) error {
	err := s.withStore(func(st *Store) error { return st.SetNoteTitle(id, title) })
	if err == nil {
		s.scheduleSemanticIndex()
	}
	return err
}

func (s *AppState) PinNoteCmd(id string, pinned bool) error {
	return s.withStore(func(st *Store) error { return st.SetNotePinned(id, pinned) })
}

func (s *AppState) SetNoteFolderCmd(id string, folderID *string) error {
	return s.withStore(func(st *Store) error { return st.SetNoteFolder(id, folderID) })
}

// SaveNoteAssetCmd stores one pasted or dropped note image and
// returns the URL the editor embeds for it.
func (s *AppState) SaveNoteAssetCmd(data []byte, ext string) (string, error) {
	ext = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(ext)), ".")
	switch ext {
	case "png", "jpg", "jpeg", "gif", "webp":
	default:
		return "", fmt.Errorf("That image type is not supported")
	}
	if len(data) == 0 {
		return "", fmt.Errorf("That image is empty")
	}
	if len(data) > 5<<20 {
		return "", fmt.Errorf("That image is too large")
	}
	dir := filepath.Join(s.DataDir, "note-assets")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	name := newUUIDv4() + "." + ext
	if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
		return "", err
	}
	return "/note-assets/" + name, nil
}

var noteAssetRefPattern = regexp.MustCompile(`/note-assets/([A-Za-z0-9._-]+)`)

func (s *AppState) removeNoteAssets(texts ...string) {
	seen := map[string]bool{}
	for _, text := range texts {
		for _, match := range noteAssetRefPattern.FindAllStringSubmatch(text, -1) {
			name := match[1]
			if name == "." || name == ".." || filepath.Base(name) != name || seen[name] {
				continue
			}
			seen[name] = true
			_ = os.Remove(filepath.Join(s.DataDir, "note-assets", name))
		}
	}
}

func (s *AppState) DeleteNoteCmd(id string) error {
	var body string
	err := s.withStore(func(st *Store) error {
		note, found, err := st.GetNote(id)
		if err != nil {
			return err
		}
		if found {
			body = note.Body
		}
		return nil
	})
	if err != nil {
		return err
	}
	if err := s.withStore(func(st *Store) error { return st.DeleteNote(id) }); err != nil {
		return err
	}
	s.removeNoteAssets(body)
	s.scheduleSemanticIndex()
	return nil
}

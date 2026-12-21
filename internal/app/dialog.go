package app

// Save dialogs for text export. Wails prompts for save destinations.

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"com.oatara.app/internal/audio"
)

func (s *AppState) saveDialog(filename, filterName, pattern string) (string, error) {
	if s.Dialog == nil {
		return "", fmt.Errorf("Save dialog is not available")
	}
	dialog := s.Dialog.SaveFile()
	if filterName != "" {
		dialog.AddFilter(filterName, pattern)
	}
	dialog.SetFilename(filename)
	return dialog.PromptForSingleSelection()
}

// SaveTextCmd asks where to save, then writes the contents.
func (s *AppState) SaveTextCmd(fileName, contents, extension string) (*string, error) {
	pattern := "*." + strings.TrimPrefix(extension, ".")
	target, err := s.saveDialog(fileName, strings.ToUpper(strings.TrimPrefix(extension, ".")), pattern)
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	if err := os.WriteFile(target, []byte(contents), 0o644); err != nil {
		return nil, err
	}
	return &target, nil
}

// ExportMeetingCmd exports one meeting as Markdown through a save dialog.
func (s *AppState) ExportMeetingCmd(id string) (*string, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return nil, err
	}
	fileName := slugify(detail.Title, "meeting") + ".md"
	target, err := s.saveDialog(fileName, "Markdown", "*.md")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	if err := os.WriteFile(target, []byte(MeetingMarkdown(detail)), 0o644); err != nil {
		return nil, err
	}
	return &target, nil
}

// ExportMeetingPDFCmd exports one meeting as PDF through a save dialog.
func (s *AppState) ExportMeetingPDFCmd(id string) (*string, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return nil, err
	}
	target, err := s.saveDialog(slugify(detail.Title, "meeting")+".pdf", "PDF", "*.pdf")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	if err := os.WriteFile(target, BuildSimplePDF(detail.Title, MeetingMarkdown(detail)), 0o644); err != nil {
		return nil, err
	}
	return &target, nil
}

// ExportNotePDFCmd exports one standalone note as PDF through a save dialog.
func (s *AppState) ExportNotePDFCmd(id string) (*string, error) {
	var note Note
	err := s.withStore(func(st *Store) error {
		loaded, found, err := st.GetNote(id)
		if err != nil {
			return err
		}
		if !found {
			return fmt.Errorf("Note %s does not exist", id)
		}
		note = loaded
		return nil
	})
	if err != nil {
		return nil, err
	}
	target, err := s.saveDialog(slugify(note.Title, "note")+".pdf", "PDF", "*.pdf")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	if err := os.WriteFile(target, BuildSimplePDF(note.Title, NoteMarkdown(note)), 0o644); err != nil {
		return nil, err
	}
	return &target, nil
}

// ExportAnswerPDFCmd exports one chat answer as PDF through a save dialog.
func (s *AppState) ExportAnswerPDFCmd(question, answer string) (*string, error) {
	title := ChatTitle(question)
	content := fmt.Sprintf("# %s\n\n%s", strings.TrimSpace(question), strings.TrimSpace(answer))
	target, err := s.saveDialog(slugify(title, "answer")+".pdf", "PDF", "*.pdf")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	if err := os.WriteFile(target, BuildSimplePDF("Chat answer", content), 0o644); err != nil {
		return nil, err
	}
	return &target, nil
}

// ExportMeetingAudioCmd copies the mixed audio file through a save dialog.
func (s *AppState) ExportMeetingAudioCmd(id string) (*string, error) {
	var dir, title string
	err := s.withStore(func(st *Store) error {
		found, err := st.MeetingDir(id)
		if err != nil {
			return err
		}
		if found == nil {
			return fmt.Errorf("Meeting %s does not exist", id)
		}
		dir = *found
		detail, err := st.Detail(id)
		title = detail.Title
		return err
	})
	if err != nil {
		return nil, err
	}
	source := audio.SourcePath(dir, "mixed")
	if !fileExists(source) {
		return nil, fmt.Errorf("This meeting has no audio file")
	}
	ext := filepath.Ext(source)
	label := "FLAC audio"
	if ext == ".wav" {
		label = "WAV audio"
	}
	target, err := s.saveDialog(slugify(title, "meeting")+"-audio"+ext, label, "*"+ext)
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	in, err := os.Open(source)
	if err != nil {
		return nil, err
	}
	defer in.Close()
	out, err := os.Create(target)
	if err != nil {
		return nil, err
	}
	defer out.Close()
	if _, err := io.Copy(out, in); err != nil {
		return nil, err
	}
	return &target, nil
}

// ExportMeetingsCsvCmd exports every meeting as CSV through a save dialog.
func (s *AppState) ExportMeetingsCsvCmd() (*string, error) {
	var details []MeetingDetail
	err := s.withStore(func(st *Store) error {
		items, err := st.ListMeetings("", nil)
		if err != nil {
			return err
		}
		for _, item := range items {
			loaded, err := st.Detail(item.ID)
			if err != nil {
				return err
			}
			details = append(details, loaded)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	target, err := s.saveDialog("oatara-meetings.csv", "CSV", "*.csv")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	if err := os.WriteFile(target, []byte(MeetingsCSV(details)), 0o644); err != nil {
		return nil, err
	}
	return &target, nil
}

// ExportNotesCsvCmd exports every note as CSV through a save dialog.
func (s *AppState) ExportNotesCsvCmd() (*string, error) {
	var notes []Note
	err := s.withStore(func(st *Store) error {
		loaded, err := st.ListNotes()
		notes = loaded
		return err
	})
	if err != nil {
		return nil, err
	}
	target, err := s.saveDialog("oatara-notes.csv", "CSV", "*.csv")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	if err := os.WriteFile(target, []byte(NotesCSV(notes)), 0o644); err != nil {
		return nil, err
	}
	return &target, nil
}

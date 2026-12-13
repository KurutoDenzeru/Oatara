package app

// Save dialogs for text export. Wails prompts for save destinations.

import (
	"fmt"
	"os"
	"strings"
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
	target, err := s.saveDialog("muesli-meetings.csv", "CSV", "*.csv")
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
	target, err := s.saveDialog("muesli-notes.csv", "CSV", "*.csv")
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

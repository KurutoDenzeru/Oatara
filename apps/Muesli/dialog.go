package main

// Save dialogs for text export, plus the notification passthrough.
// Rust used blocking Tauri save dialogs; Wails prompts the same way.

import (
	"fmt"
	"os"
	"strings"
)

// SendNotification posts one system notification.
func (s *AppState) SendNotification(title, body string) {
	s.notify(title, body)
}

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

// ExportNoteHtmlCmd exports one note as a standalone HTML page.
func (s *AppState) ExportNoteHtmlCmd(id string) (*string, error) {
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
		return nil, err
	}
	if note == nil {
		return nil, fmt.Errorf("Note %s does not exist", id)
	}
	target, err := s.saveDialog(slugify(note.Title, "note")+".html", "Web page", "*.html")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	if err := os.WriteFile(target, []byte(NoteHTML(*note)), 0o644); err != nil {
		return nil, err
	}
	return &target, nil
}

// ExportMeetingHtmlCmd exports one meeting as a standalone HTML page.
func (s *AppState) ExportMeetingHtmlCmd(id string) (*string, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return nil, err
	}
	target, err := s.saveDialog(slugify(detail.Title, "meeting")+".html", "Web page", "*.html")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	if err := os.WriteFile(target, []byte(MeetingHTML(detail)), 0o644); err != nil {
		return nil, err
	}
	return &target, nil
}

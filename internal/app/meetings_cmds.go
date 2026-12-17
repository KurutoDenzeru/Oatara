package app

// Meeting and folder commands, plus trash lifecycle.

import (
	"os"
	"path/filepath"
	"time"
)

// --- Meetings and folders ---

func (s *AppState) ListMeetingsCmd(query string, folder *string) ([]MeetingListItem, error) {
	var out []MeetingListItem
	err := s.withStore(func(st *Store) error {
		items, err := st.ListMeetings(query, folder)
		out = items
		return err
	})
	return out, err
}

func (s *AppState) ListFoldersCmd() ([]Folder, error) {
	var out []Folder
	err := s.withStore(func(st *Store) error {
		folders, err := st.ListFolders()
		out = folders
		return err
	})
	return out, err
}

func (s *AppState) CreateFolderCmd(name, icon string, parent *string) (Folder, error) {
	var folder Folder
	err := s.withStore(func(st *Store) error {
		created, err := st.CreateFolder(name, icon, parent)
		folder = created
		return err
	})
	return folder, err
}

func (s *AppState) SetFolderIconCmd(id, icon string) error {
	return s.withStore(func(st *Store) error { return st.SetFolderIcon(id, icon) })
}

func (s *AppState) MoveFolderCmd(id string, up bool) error {
	err := s.withStore(func(st *Store) error { return st.MoveFolder(id, up) })
	if err == nil {
		s.emit("meetings:changed", nil)
	}
	return err
}

func (s *AppState) ReorderFoldersCmd(ids []string) error {
	err := s.withStore(func(st *Store) error { return st.ReorderFolders(ids) })
	if err == nil {
		s.emit("meetings:changed", nil)
	}
	return err
}

func (s *AppState) RenameFolderCmd(id, name string) error {
	return s.withStore(func(st *Store) error { return st.RenameFolder(id, name) })
}

func (s *AppState) SetFolderParentCmd(id string, parent *string) error {
	return s.withStore(func(st *Store) error { return st.SetFolderParent(id, parent) })
}

func (s *AppState) DeleteFolderCmd(id string) error {
	err := s.withStore(func(st *Store) error { return st.DeleteFolder(id) })
	if err == nil {
		s.emit("meetings:changed", nil)
	}
	return err
}

func (s *AppState) SetMeetingFolderCmd(id string, folder *string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		if err := st.SetFolder(id, folder); err != nil {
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

func (s *AppState) GetMeetingCmd(id string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	if err != nil {
		return detail, err
	}
	s.recorderMu.Lock()
	active := s.activeID
	s.recorderMu.Unlock()
	if active != nil && *active == id {
		detail.CanRecover = false
	}
	return detail, nil
}

func (s *AppState) DashboardStatsCmd() (DashboardStats, error) {
	var stats DashboardStats
	err := s.withStore(func(st *Store) error {
		loaded, err := st.Stats()
		stats = loaded
		return err
	})
	return stats, err
}

func (s *AppState) RenameMeetingCmd(id, title string) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		if err := st.RenameMeeting(id, title); err != nil {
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

func (s *AppState) SetItemDoneCmd(id string, itemID int64, done bool) (MeetingDetail, error) {
	var detail MeetingDetail
	err := s.withStore(func(st *Store) error {
		if err := st.SetItemDone(id, itemID, done); err != nil {
			return err
		}
		loaded, err := st.Detail(id)
		detail = loaded
		return err
	})
	return detail, err
}

func (s *AppState) DeleteMeetingCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.TrashMeeting(id) })
}
func (s *AppState) hardDeleteMeeting(id string) error {
	var dir *string
	var stale []int64
	var imageFiles []string
	var assetTexts []string
	err := s.withStore(func(st *Store) error {
		found, err := st.MeetingDir(id)
		if err != nil {
			return err
		}
		dir = found
		detail, err := st.Detail(id)
		if err == nil {
			if detail.Summary != nil {
				assetTexts = append(assetTexts, *detail.Summary)
			}
			if detail.EnhancedSummary != nil {
				assetTexts = append(assetTexts, *detail.EnhancedSummary)
			}
			assetTexts = append(assetTexts, detail.UserNotes)
		}
		images, err := st.MeetingImageFiles(id)
		if err != nil {
			return err
		}
		imageFiles = images
		staleIDs, err := st.InvalidateChunks(id)
		if err != nil {
			return err
		}
		stale = staleIDs
		return st.DeleteMeeting(id)
	})
	if err != nil {
		return err
	}
	if len(stale) > 0 {
		_ = s.Semantic.Remove(stale)
	}
	if dir != nil {
		if _, err := removeMeetingDir(s.MeetingsRoot, *dir); err != nil {
			return err
		}
	}
	for _, file := range imageFiles {
		if name := filepath.Base(file); name != "." && name != ".." {
			_ = os.Remove(filepath.Join(s.DataDir, "note-assets", name))
		}
	}
	s.removeNoteAssets(assetTexts...)
	return nil
}

// TrashMeetingCmd moves one meeting to the trash.
func (s *AppState) TrashMeetingCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.TrashMeeting(id) })
}

// RestoreMeetingCmd brings one trashed meeting back.
func (s *AppState) RestoreMeetingCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.RestoreMeeting(id) })
}

// DeleteMeetingForeverCmd permanently deletes one trashed meeting.
func (s *AppState) DeleteMeetingForeverCmd(id string) error {
	return s.hardDeleteMeeting(id)
}

// TrashNoteCmd moves one standalone note to the trash.
func (s *AppState) TrashNoteCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.TrashNote(id) })
}

// RestoreNoteCmd brings one trashed note back.
func (s *AppState) RestoreNoteCmd(id string) error {
	return s.withStore(func(st *Store) error { return st.RestoreNote(id) })
}

// DeleteNoteForeverCmd permanently deletes one trashed note.
func (s *AppState) DeleteNoteForeverCmd(id string) error {
	return s.DeleteNoteCmd(id)
}

// ListTrashCmd lists trashed meetings and notes.
func (s *AppState) ListTrashCmd(query string) ([]TrashedItem, error) {
	var out []TrashedItem
	err := s.withStore(func(st *Store) error {
		items, err := st.ListTrash(query)
		out = items
		return err
	})
	return out, err
}

// PurgeTrashNow removes trash past the configured retention window.
// Zero or negative retention disables automatic cleanup.
func (s *AppState) PurgeTrashNow() {
	days := s.currentSettings().TrashRetentionDays
	if days <= 0 {
		return
	}
	var ids []string
	err := s.withStore(func(st *Store) error {
		found, err := st.PurgeTrashOlder(time.Duration(days) * 24 * time.Hour)
		ids = found
		return err
	})
	if err != nil {
		return
	}
	s.removePurgedDirs(ids)
}

// EmptyTrashCmd permanently deletes every trashed item.
func (s *AppState) EmptyTrashCmd() error {
	var ids []string
	err := s.withStore(func(st *Store) error {
		found, err := st.PurgeTrashAll()
		ids = found
		return err
	})
	if err != nil {
		return err
	}
	s.removePurgedDirs(ids)
	return nil
}

// FocusMainWindowCmd brings the main window forward from the pill.
func (s *AppState) FocusMainWindowCmd() {
	if s.MainWindow != nil {
		s.MainWindow()
	}
}

// ExpandPillCmd shows or hides the snapshot panel beside the pill.
func (s *AppState) ExpandPillCmd(expanded bool) {
	if s.PillExpand != nil {
		s.PillExpand(expanded)
	}
}

// SetPanelHeightCmd fits the snapshot panel window to its content height.
func (s *AppState) SetPanelHeightCmd(height int) {
	if s.PillPanelHeight != nil {
		s.PillPanelHeight(height)
	}
}

func (s *AppState) removePurgedDirs(ids []string) {
	for _, id := range ids {
		dir := filepath.Join(s.MeetingsRoot, id)
		_, _ = removeMeetingDir(s.MeetingsRoot, dir)
	}
}

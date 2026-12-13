package store

import (
	"database/sql"
	"time"
)

// TrashedItem is one meeting or note waiting in the trash.
type TrashedItem struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Title     string `json:"title"`
	DeletedAt string `json:"deletedAt"`
}

const trashRetention = 30 * 24 * time.Hour

// TrashMeeting moves one meeting to the trash.
func (s *Store) TrashMeeting(id string) error {
	_, err := s.db.Exec("UPDATE meetings SET deleted_at = ? WHERE id = ?", NowRFC3339(), id)
	return err
}

// RestoreMeeting brings one trashed meeting back.
func (s *Store) RestoreMeeting(id string) error {
	_, err := s.db.Exec("UPDATE meetings SET deleted_at = NULL WHERE id = ?", id)
	return err
}

// TrashNote moves one standalone note to the trash.
func (s *Store) TrashNote(id string) error {
	_, err := s.db.Exec("UPDATE notes SET deleted_at = ? WHERE id = ?", NowRFC3339(), id)
	return err
}

// RestoreNote brings one trashed note back.
func (s *Store) RestoreNote(id string) error {
	_, err := s.db.Exec("UPDATE notes SET deleted_at = NULL WHERE id = ?", id)
	return err
}

// ListTrash returns trashed meetings and notes, newest first.
func (s *Store) ListTrash() ([]TrashedItem, error) {
	out := []TrashedItem{}
	rows, err := s.db.Query(`
		SELECT id, 'meeting', title, deleted_at FROM meetings
		WHERE deleted_at IS NOT NULL
		UNION ALL
		SELECT id, 'note', title, deleted_at FROM notes
		WHERE deleted_at IS NOT NULL
		ORDER BY deleted_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var item TrashedItem
		var title sql.NullString
		if err := rows.Scan(&item.ID, &item.Kind, &title, &item.DeletedAt); err != nil {
			return nil, err
		}
		if title.Valid && title.String != "" {
			item.Title = title.String
		} else {
			item.Title = "Untitled"
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// PurgeTrashOlder removes trash older than the retention window and
// returns the meeting ids whose folders the caller should delete.
func (s *Store) PurgeTrashOlder(retention time.Duration) ([]string, error) {
	cutoff := time.Now().Add(-retention)
	rows, err := s.db.Query(`
		SELECT id FROM meetings
		WHERE deleted_at IS NOT NULL AND deleted_at < ?`, cutoff.Format(time.RFC3339))
	if err != nil {
		return nil, err
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, id := range ids {
		if err := s.DeleteMeeting(id); err != nil {
			return nil, err
		}
	}
	if _, err := s.db.Exec(`
		DELETE FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?`,
		cutoff.Format(time.RFC3339)); err != nil {
		return nil, err
	}
	return ids, nil
}

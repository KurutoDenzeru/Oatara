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
	Snippet   string `json:"snippet"`
}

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
// A query filters on deep contents and fills the snippet field.
func (s *Store) ListTrash(query string) ([]TrashedItem, error) {
	out := []TrashedItem{}
	rows, err := s.db.Query(`
		SELECT id, 'meeting', title, deleted_at FROM meetings
		WHERE deleted_at IS NOT NULL
		UNION ALL
		SELECT id, 'note', title, deleted_at FROM notes
		WHERE deleted_at IS NOT NULL
		UNION ALL
		SELECT i.id, 'image', COALESCE(m.title, ''), i.deleted_at
		FROM meeting_images i LEFT JOIN meetings m ON m.id = i.meeting_id
		WHERE i.deleted_at IS NOT NULL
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
	if err := rows.Err(); err != nil {
		return nil, err
	}
	terms := searchTerms(query)
	if len(terms) == 0 {
		return out, nil
	}
	filtered := make([]TrashedItem, 0, len(out))
	for _, item := range out {
		snippet, matched := s.trashSnippet(item, terms)
		if matched {
			item.Snippet = snippet
			filtered = append(filtered, item)
		}
	}
	return filtered, nil
}

func (s *Store) trashSnippet(item TrashedItem, terms []string) (string, bool) {
	if item.Kind == "note" {
		var body sql.NullString
		_ = s.db.QueryRow("SELECT body FROM notes WHERE id = ?", item.ID).Scan(&body)
		text := item.Title + " " + body.String
		if !containsAllTermsFold(text, terms) {
			return "", false
		}
		snippet := snippetWindow(body.String, terms)
		if snippet == "" {
			snippet = snippetWindow(item.Title, terms)
		}
		return snippet, true
	}
	if item.Kind == "image" {
		var file sql.NullString
		_ = s.db.QueryRow("SELECT file FROM meeting_images WHERE id = ?", item.ID).Scan(&file)
		text := item.Title + " " + file.String
		if !containsAllTermsFold(text, terms) {
			return "", false
		}
		snippet := snippetWindow(file.String, terms)
		if snippet == "" {
			snippet = file.String
		}
		return snippet, true
	}
	haystack := item.Title + " " + s.meetingSearchText(item.ID)
	if !containsAllTermsFold(haystack, terms) {
		return "", false
	}
	return s.meetingSnippet(item.ID, terms), true
}

func (s *Store) meetingSearchText(id string) string {
	var title, summary, enhanced, notes sql.NullString
	_ = s.db.QueryRow(
		"SELECT title, summary, enhanced_summary, user_notes FROM meetings WHERE id = ?", id,
	).Scan(&title, &summary, &enhanced, &notes)
	text := title.String + " " + summary.String + " " + enhanced.String + " " + notes.String
	rows, err := s.db.Query(
		"SELECT COALESCE(GROUP_CONCAT(text, ' '), '') FROM segments WHERE meeting_id = ?", id,
	)
	if err != nil {
		return text
	}
	defer rows.Close()
	if rows.Next() {
		var joined string
		if err := rows.Scan(&joined); err == nil {
			text += " " + joined
		}
	}
	return text
}

// PurgeTrashOlder removes trash older than the retention window and
// returns the meeting ids whose folders the caller should delete.
func (s *Store) PurgeTrashOlder(retention time.Duration) ([]string, error) {
	return s.purgeTrashBefore(time.Now().Add(-retention))
}

// PurgeTrashAll permanently removes every trashed item.
func (s *Store) PurgeTrashAll() ([]string, error) {
	return s.purgeTrashBefore(time.Now().Add(time.Hour))
}

func (s *Store) purgeTrashBefore(cutoff time.Time) ([]string, error) {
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
	if _, err := s.db.Exec(`
		DELETE FROM meeting_images WHERE deleted_at IS NOT NULL AND deleted_at < ?`,
		cutoff.Format(time.RFC3339)); err != nil {
		return nil, err
	}
	return ids, nil
}

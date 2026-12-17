package store

// Standalone quick notes.

import "database/sql"

// Note is one standalone quick note.
type Note struct {
	ID        string  `json:"id"`
	Title     string  `json:"title"`
	Body      string  `json:"body"`
	CreatedAt string  `json:"createdAt"`
	UpdatedAt string  `json:"updatedAt"`
	Pinned    bool    `json:"pinned"`
	FolderID  *string `json:"folderId"`
}

// ListNotes returns notes, pinned first, newest edit first.
func (s *Store) ListNotes() ([]Note, error) {
	rows, err := s.db.Query(`
		SELECT id, title, body, created_at, updated_at, pinned, folder_id
		FROM notes WHERE deleted_at IS NULL ORDER BY pinned DESC, updated_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Note{}
	for rows.Next() {
		var note Note
		var pinned int64
		var folderID sql.NullString
		if err := rows.Scan(&note.ID, &note.Title, &note.Body, &note.CreatedAt, &note.UpdatedAt, &pinned, &folderID); err != nil {
			return nil, err
		}
		note.Pinned = pinned != 0
		note.FolderID = sqlNullStr(folderID)
		out = append(out, note)
	}
	return out, rows.Err()
}

// GetNote returns one note by id, including trashed notes.
func (s *Store) GetNote(id string) (Note, bool, error) {
	var note Note
	var pinned int64
	var folderID sql.NullString
	err := s.db.QueryRow(`
		SELECT id, title, body, created_at, updated_at, pinned, folder_id
		FROM notes WHERE id = ?`, id).Scan(
		&note.ID, &note.Title, &note.Body, &note.CreatedAt, &note.UpdatedAt, &pinned, &folderID,
	)
	if err == sql.ErrNoRows {
		return Note{}, false, nil
	}
	if err != nil {
		return Note{}, false, err
	}
	note.Pinned = pinned != 0
	note.FolderID = sqlNullStr(folderID)
	return note, true, nil
}

// SearchNotes returns notes matching a term in title or body.
func (s *Store) SearchNotes(query string) ([]Note, error) {
	needle := "%" + query + "%"
	rows, err := s.db.Query(`
		SELECT id, title, body, created_at, updated_at, pinned, folder_id
		FROM notes
		WHERE deleted_at IS NULL AND (title LIKE ?1 OR body LIKE ?1)
		ORDER BY pinned DESC, updated_at DESC`, needle)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Note{}
	for rows.Next() {
		var note Note
		var pinned int64
		var folderID sql.NullString
		if err := rows.Scan(&note.ID, &note.Title, &note.Body, &note.CreatedAt, &note.UpdatedAt, &pinned, &folderID); err != nil {
			return nil, err
		}
		note.Pinned = pinned != 0
		note.FolderID = sqlNullStr(folderID)
		out = append(out, note)
	}
	return out, rows.Err()
}

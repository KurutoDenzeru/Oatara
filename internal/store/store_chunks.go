package store

// Chunk rows for semantic search.

import (
	"database/sql"
	"fmt"
	"strings"
)

// SemanticChunk is one searchable piece of a meeting.
type SemanticChunk struct {
	StartMs *int64
	EndMs   *int64
	Text    string
}

// ChunkRow is one stored chunk joined with its meeting title.
type ChunkRow struct {
	ID        int64
	MeetingID string
	Title     string
	StartMs   *int64
	Text      string
}

// MeetingsNeedingChunks lists meetings with content but no embedded chunks.
func (s *Store) MeetingsNeedingChunks() ([]string, error) {
	rows, err := s.db.Query(`
		SELECT m.id FROM meetings m
		WHERE m.status != ?
		  AND m.deleted_at IS NULL
		  AND (m.summary IS NOT NULL
		       OR m.user_notes != ''
		       OR EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id = m.id))
		  AND NOT EXISTS (
		    SELECT 1 FROM chunks c
		    WHERE c.meeting_id = m.id AND c.embedded = 1
		  )
		ORDER BY m.started_at DESC`, StatusRecording)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// ReplaceChunks swaps one meeting's chunks and returns the new row ids.
func (s *Store) ReplaceChunks(meetingID string, chunks []SemanticChunk) ([]int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("DELETE FROM chunks WHERE meeting_id = ?", meetingID); err != nil {
		return nil, err
	}
	stmt, err := tx.Prepare("INSERT INTO chunks (meeting_id, idx, start_ms, end_ms, text, embedded) VALUES (?, ?, ?, ?, ?, 0)")
	if err != nil {
		return nil, err
	}
	defer stmt.Close()
	ids := []int64{}
	for index, chunk := range chunks {
		res, err := stmt.Exec(meetingID, index, chunk.StartMs, chunk.EndMs, chunk.Text)
		if err != nil {
			return nil, err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return ids, nil
}

// MarkChunksEmbedded flags chunk rows as embedded.
func (s *Store) MarkChunksEmbedded(ids []int64) error {
	for _, id := range ids {
		if _, err := s.db.Exec("UPDATE chunks SET embedded = 1 WHERE id = ?", id); err != nil {
			return err
		}
	}
	return nil
}

// EmbeddedChunkCount counts embedded chunk rows.
func (s *Store) EmbeddedChunkCount() (int, error) {
	var count int
	err := s.db.QueryRow(`SELECT
		(SELECT COUNT(*) FROM chunks WHERE embedded = 1) +
		(SELECT COUNT(*) FROM memory_chunks WHERE embedded = 1)`).Scan(&count)
	return count, err
}

// ResetEmbedded clears embedded flags so the next pass rebuilds them.
func (s *Store) ResetEmbedded() error {
	if _, err := s.db.Exec("UPDATE chunks SET embedded = 0"); err != nil {
		return err
	}
	_, err := s.db.Exec("UPDATE memory_chunks SET embedded = 0")
	return err
}

// InvalidateChunks removes one meeting's chunks and returns the dropped ids.
func (s *Store) InvalidateChunks(meetingID string) ([]int64, error) {
	rows, err := s.db.Query("SELECT id FROM chunks WHERE meeting_id = ?", meetingID)
	if err != nil {
		return nil, err
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if _, err := s.db.Exec("DELETE FROM chunks WHERE meeting_id = ?", meetingID); err != nil {
		return nil, err
	}
	return ids, nil
}

// ChunkRows loads chunk rows by id, optionally limited to one folder.
func (s *Store) ChunkRows(ids []int64, folder *string) ([]ChunkRow, error) {
	if len(ids) == 0 {
		return []ChunkRow{}, nil
	}
	placeholders := make([]string, len(ids))
	args := make([]any, len(ids))
	for i, id := range ids {
		placeholders[i] = fmt.Sprintf("?%d", i+1)
		args[i] = id
	}
	folderIndex := len(ids) + 1
	query := fmt.Sprintf(`
		SELECT c.id, c.meeting_id, m.title, c.start_ms, c.text
		FROM chunks c JOIN meetings m ON m.id = c.meeting_id
		WHERE c.id IN (%s)
		  AND m.deleted_at IS NULL
		  AND (?%d IS NULL OR m.folder_id = ?%d)
		UNION ALL
		SELECT mc.id, '', CASE mc.kind
			WHEN 'note' THEN 'Note: ' || COALESCE(n.title, '')
			WHEN 'chat' THEN 'Chat: ' || COALESCE(cc.title, '')
			ELSE 'Memory'
		END, NULL, mc.text
		FROM memory_chunks mc
		LEFT JOIN notes n ON mc.kind = 'note' AND n.id = mc.source_id
		LEFT JOIN chat_conversations cc ON mc.kind = 'chat' AND cc.id = mc.source_id
		WHERE mc.id IN (%s)`,
		strings.Join(placeholders, ", "), folderIndex, folderIndex, strings.Join(placeholders, ", "))
	args = append(args, folder)
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChunkRow{}
	for rows.Next() {
		var row ChunkRow
		var startMs sql.NullInt64
		if err := rows.Scan(&row.ID, &row.MeetingID, &row.Title, &startMs, &row.Text); err != nil {
			return nil, err
		}
		if startMs.Valid {
			v := startMs.Int64
			row.StartMs = &v
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

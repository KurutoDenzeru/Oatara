package store

// Memory chunks for standalone notes and saved chat summaries. Meeting
// chunks keep positive row ids; memory chunks use negative row ids so both
// share the sqlite-vec vector table without collisions.

import (
	"fmt"
	"strings"
)

// MemoryDocument is one non-meeting source to index.
type MemoryDocument struct {
	Kind      string
	SourceID  string
	Title     string
	UpdatedAt string
	Text      string
}

// MemoryDocumentsNeedingChunks returns notes and chat summaries whose
// current version has no embedded memory chunks.
func (s *Store) MemoryDocumentsNeedingChunks() ([]MemoryDocument, error) {
	out := []MemoryDocument{}
	rows, err := s.db.Query(`
		SELECT n.id, n.title, n.body, n.updated_at
		FROM notes n
		WHERE n.deleted_at IS NULL
		  AND NOT EXISTS (
		    SELECT 1 FROM memory_chunks mc
		    WHERE mc.kind = 'note' AND mc.source_id = n.id
		      AND mc.source_updated_at = n.updated_at
		  )
		ORDER BY n.updated_at DESC`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var doc MemoryDocument
		var body string
		if err := rows.Scan(&doc.SourceID, &doc.Title, &body, &doc.UpdatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		doc.Kind = "note"
		doc.Text = strings.TrimSpace(doc.Title + "\n" + body)
		if doc.Text != "" {
			out = append(out, doc)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rows, err = s.db.Query(`
		SELECT c.id, c.title, c.updated_at
		FROM chat_conversations c
		WHERE NOT EXISTS (
		  SELECT 1 FROM memory_chunks mc
		  WHERE mc.kind = 'chat' AND mc.source_id = c.id
		    AND mc.source_updated_at = c.updated_at
		)
		ORDER BY c.updated_at DESC`)
	if err != nil {
		return nil, err
	}
	conversations := []MemoryDocument{}
	for rows.Next() {
		var doc MemoryDocument
		if err := rows.Scan(&doc.SourceID, &doc.Title, &doc.UpdatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		doc.Kind = "chat"
		conversations = append(conversations, doc)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, doc := range conversations {
		turns, err := s.db.Query("SELECT role, content FROM chat_turns WHERE thread = ? ORDER BY id DESC LIMIT 20", doc.SourceID)
		if err != nil {
			return nil, err
		}
		lines := []string{}
		for turns.Next() {
			var role, content string
			if err := turns.Scan(&role, &content); err != nil {
				turns.Close()
				return nil, err
			}
			lines = append(lines, role+": "+strings.TrimSpace(content))
		}
		turns.Close()
		if err := turns.Err(); err != nil {
			return nil, err
		}
		if len(lines) == 0 {
			continue
		}
		for i, j := 0, len(lines)-1; i < j; i, j = i+1, j-1 {
			lines[i], lines[j] = lines[j], lines[i]
		}
		doc.Text = strings.TrimSpace(doc.Title + "\n" + strings.Join(lines, "\n"))
		out = append(out, doc)
	}
	return out, nil
}

// ReplaceMemoryChunks swaps one note or chat summary's chunks.
func (s *Store) ReplaceMemoryChunks(kind, sourceID, updatedAt string, chunks []SemanticChunk) (oldIDs, newIDs []int64, err error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback()
	rows, err := tx.Query("SELECT id FROM memory_chunks WHERE kind = ? AND source_id = ?", kind, sourceID)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, nil, err
		}
		oldIDs = append(oldIDs, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	if _, err := tx.Exec("DELETE FROM memory_chunks WHERE kind = ? AND source_id = ?", kind, sourceID); err != nil {
		return nil, nil, err
	}
	var minID int64
	if err := tx.QueryRow("SELECT COALESCE(MIN(id), 0) FROM memory_chunks").Scan(&minID); err != nil {
		return nil, nil, err
	}
	next := minID - 1
	if minID == 0 {
		next = -1
	}
	stmt, err := tx.Prepare(`INSERT INTO memory_chunks
		(id, kind, source_id, idx, text, embedded, source_updated_at)
		VALUES (?, ?, ?, ?, ?, 0, ?)`)
	if err != nil {
		return nil, nil, err
	}
	defer stmt.Close()
	for index, chunk := range chunks {
		if _, err := stmt.Exec(next, kind, sourceID, index, chunk.Text, updatedAt); err != nil {
			return nil, nil, fmt.Errorf("store memory chunk: %w", err)
		}
		newIDs = append(newIDs, next)
		next--
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, err
	}
	return oldIDs, newIDs, nil
}

// MarkMemoryChunksEmbedded flags memory chunk rows as embedded.
func (s *Store) MarkMemoryChunksEmbedded(ids []int64) error {
	for _, id := range ids {
		if _, err := s.db.Exec("UPDATE memory_chunks SET embedded = 1 WHERE id = ?", id); err != nil {
			return err
		}
	}
	return nil
}

// OrphanMemoryChunkIDs lists chunks whose note or conversation no longer exists.
func (s *Store) OrphanMemoryChunkIDs() ([]int64, error) {
	rows, err := s.db.Query(`
		SELECT mc.id FROM memory_chunks mc
		WHERE (mc.kind = 'note' AND NOT EXISTS (
			SELECT 1 FROM notes n WHERE n.id = mc.source_id AND n.deleted_at IS NULL
		))
		OR (mc.kind = 'chat' AND NOT EXISTS (
			SELECT 1 FROM chat_conversations c WHERE c.id = mc.source_id
		))`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// DeleteMemoryChunks removes memory chunk rows by id.
func (s *Store) DeleteMemoryChunks(ids []int64) error {
	for _, id := range ids {
		if _, err := s.db.Exec("DELETE FROM memory_chunks WHERE id = ?", id); err != nil {
			return err
		}
	}
	return nil
}

// ClearSemanticIndex removes every chunk and vector so Memory can rebuild.
func (s *Store) ClearSemanticIndex() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	_, _ = tx.Exec("DELETE FROM vec_chunks")
	if _, err := tx.Exec("DELETE FROM chunks"); err != nil {
		return err
	}
	if _, err := tx.Exec("DELETE FROM memory_chunks"); err != nil {
		return err
	}
	return tx.Commit()
}

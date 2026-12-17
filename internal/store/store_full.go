package store

// Remaining store methods: meeting setters, folder order, notes writes,
// stats, search hits, unfinished list, and chat threads.

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"com.oatara.app/internal/agentnoise"
)

// SummaryRow is one meeting summary for library-wide questions.
type SummaryRow struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Summary string `json:"summary"`
}

// SegmentHit is one transcript search hit.
type SegmentHit struct {
	MeetingID string `json:"meetingId"`
	Title     string `json:"title"`
	StartMs   int64  `json:"startMs"`
	Text      string `json:"text"`
}

// DashboardStats mirrors the Rust stats payload.
type DashboardStats struct {
	Meetings  int64    `json:"meetings"`
	TotalMs   int64    `json:"totalMs"`
	Words     int64    `json:"words"`
	Actions   int64    `json:"actions"`
	Decisions int64    `json:"decisions"`
	Languages []string `json:"languages"`
}

// StoredTurn is one stored chat message.
type StoredTurn struct {
	ID        int64   `json:"id"`
	Thread    string  `json:"thread"`
	Role      string  `json:"role"`
	Content   string  `json:"content"`
	Sources   *string `json:"sources"`
	CreatedAt string  `json:"createdAt"`
}

// Conversation is one saved chat conversation.
type Conversation struct {
	ID        string  `json:"id"`
	Scope     string  `json:"scope"`
	Title     string  `json:"title"`
	UpdatedAt string  `json:"updatedAt"`
	Pinned    bool    `json:"pinned"`
	FolderID  *string `json:"folderId"`
}

func boolToInt(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

func NowRFC3339() string {
	return time.Now().UTC().Format("2006-01-02T15:04:05Z")
}

// FinishRecovered settles a recording found on disk at startup.
func (s *Store) FinishRecovered(id string, durationMs int64) error {
	_, err := s.db.Exec(`
		UPDATE meetings
		SET ended_at = strftime('%Y-%m-%dT%H:%M:%SZ', started_at, '+' || ?2 || ' seconds'),
		    duration_ms = ?3, status = ?4, error = NULL
		WHERE id = ?1`,
		id, durationMs/1000, durationMs, StatusRecorded)
	return err
}

// FinishFailed settles a row whose capture failed.
func (s *Store) FinishFailed(id, endedAt, message string) error {
	_, err := s.db.Exec("UPDATE meetings SET ended_at = ?, status = ?, error = ? WHERE id = ?",
		endedAt, StatusFailed, message, id)
	return err
}

const StatusFailed = "failed"

// RenameMeeting sets a meeting title.
func (s *Store) RenameMeeting(id, title string) error {
	title = strings.TrimSpace(title)
	if title == "" {
		return fmt.Errorf("A meeting needs a title")
	}
	_, err := s.db.Exec("UPDATE meetings SET title = ? WHERE id = ?", title, id)
	return err
}

// SetUserNotes stores notes typed during the meeting.
func (s *Store) SetUserNotes(id, notes string) error {
	_, err := s.db.Exec("UPDATE meetings SET user_notes = ? WHERE id = ?", notes, id)
	return err
}

// SetSpeakers stores speaker display names.
func (s *Store) SetSpeakers(id string, names map[string]string) error {
	data, err := json.Marshal(names)
	if err != nil {
		return err
	}
	_, err = s.db.Exec("UPDATE meetings SET speakers = ? WHERE id = ?", string(data), id)
	return err
}

// SetItemDone toggles one extracted item.
func (s *Store) SetItemDone(meetingID string, itemID int64, done bool) error {
	res, err := s.db.Exec("UPDATE items SET done = ? WHERE id = ? AND meeting_id = ?",
		boolToInt(done), itemID, meetingID)
	if err != nil {
		return err
	}
	changed, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if changed == 0 {
		return fmt.Errorf("Item %d does not exist", itemID)
	}
	return nil
}

// SetStatus sets a meeting status.
func (s *Store) SetStatus(id, status string) error {
	_, err := s.db.Exec("UPDATE meetings SET status = ? WHERE id = ?", status, id)
	return err
}

// SetError marks a meeting failed with a message.
func (s *Store) SetError(id, message string) error {
	_, err := s.db.Exec("UPDATE meetings SET status = ?, error = ? WHERE id = ?",
		StatusFailed, message, id)
	return err
}

// SetModel stores the ASR model used.
func (s *Store) SetModel(id, model string) error {
	_, err := s.db.Exec("UPDATE meetings SET model = ? WHERE id = ?", model, id)
	return err
}

// SetLanguage stores the meeting language.
func (s *Store) SetLanguage(id, language string) error {
	_, err := s.db.Exec("UPDATE meetings SET language = ? WHERE id = ?", language, id)
	return err
}

// SetEnhancedSummary stores the Enhanced note variant.
func (s *Store) SetEnhancedSummary(id, summary string) error {
	summary = agentnoise.Enhanced(summary)
	_, err := s.db.Exec("UPDATE meetings SET enhanced_summary = ? WHERE id = ?", summary, id)
	return err
}

// SetMeetingTemplate stores the template picked for one meeting.
func (s *Store) SetMeetingTemplate(id string, templateID *string) error {
	_, err := s.db.Exec("UPDATE meetings SET template_id = ? WHERE id = ?", templateID, id)
	return err
}

// DeleteMeeting removes a meeting and its chat conversations.
func (s *Store) DeleteMeeting(id string) error {
	if _, err := s.db.Exec("DELETE FROM segments_fts WHERE meeting_id = ?", id); err != nil {
		return err
	}
	if _, err := s.db.Exec("DELETE FROM meetings WHERE id = ?", id); err != nil {
		return err
	}
	scope := "meeting:" + id
	rows, err := s.db.Query("SELECT id FROM chat_conversations WHERE scope = ?", scope)
	if err != nil {
		return err
	}
	ids := []string{}
	for rows.Next() {
		var convID string
		if err := rows.Scan(&convID); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, convID)
	}
	rows.Close()
	for _, convID := range ids {
		if _, err := s.db.Exec("DELETE FROM chat_turns WHERE thread = ?", convID); err != nil {
			return err
		}
	}
	_, err = s.db.Exec("DELETE FROM chat_conversations WHERE scope = ?", scope)
	return err
}

// MeetingDir returns the meeting folder path, if the row exists.
func (s *Store) MeetingDir(id string) (*string, error) {
	var dir string
	err := s.db.QueryRow("SELECT dir FROM meetings WHERE id = ?", id).Scan(&dir)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &dir, nil
}

// SetFolderIcon stores a tag icon reference. Empty resets to the default.
func (s *Store) SetFolderIcon(id, icon string) error {
	res, err := s.db.Exec("UPDATE folders SET icon = ? WHERE id = ?", safeIcon(icon), id)
	if err != nil {
		return err
	}
	changed, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if changed == 0 {
		return fmt.Errorf("Tag %s does not exist", id)
	}
	return nil
}

func orderedFolderIDs(s *Store, query string) ([]string, error) {
	rows, err := s.db.Query(query)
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

func rewriteFolderOrder(s *Store, ids []string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for slot, id := range ids {
		if _, err := tx.Exec("UPDATE folders SET sort_order = ? WHERE id = ?", int64(slot), id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// MoveFolder swaps a tag one slot up or down.
func (s *Store) MoveFolder(id string, up bool) error {
	ordered, err := orderedFolderIDs(s, "SELECT id FROM folders ORDER BY sort_order, name COLLATE NOCASE")
	if err != nil {
		return err
	}
	index := -1
	for i, entry := range ordered {
		if entry == id {
			index = i
			break
		}
	}
	if index < 0 {
		return fmt.Errorf("Tag %s does not exist", id)
	}
	target := index + 1
	if up {
		target = index - 1
	}
	if target < 0 || target >= len(ordered) {
		return nil
	}
	ordered[index], ordered[target] = ordered[target], ordered[index]
	return rewriteFolderOrder(s, ordered)
}

// ReorderFolders rewrites sidebar order from a drag.
func (s *Store) ReorderFolders(ids []string) error {
	known, err := orderedFolderIDs(s, "SELECT id FROM folders ORDER BY sort_order, name COLLATE NOCASE")
	if err != nil {
		return err
	}
	knownSet := map[string]bool{}
	for _, id := range known {
		knownSet[id] = true
	}
	order := []string{}
	seen := map[string]bool{}
	for _, id := range ids {
		if knownSet[id] && !seen[id] {
			order = append(order, id)
			seen[id] = true
		}
	}
	for _, id := range known {
		if !seen[id] {
			order = append(order, id)
		}
	}
	return rewriteFolderOrder(s, order)
}

// RenameFolder sets a tag name.
func (s *Store) RenameFolder(id, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return fmt.Errorf("Give the tag a name")
	}
	res, err := s.db.Exec("UPDATE folders SET name = ? WHERE id = ?", name, id)
	if err != nil {
		return err
	}
	changed, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if changed == 0 {
		return fmt.Errorf("Tag %s does not exist", id)
	}
	return nil
}

// DeleteFolder removes a tag. Its meetings stay, unfiled. Descendants lose
// their parent so a deep chain never keeps a dangling parent.
func (s *Store) DeleteFolder(id string) error {
	descendants := []string{id}
	for cursor := 0; cursor < len(descendants); cursor++ {
		current := descendants[cursor]
		rows, err := s.db.Query("SELECT id FROM folders WHERE parent_id = ?", current)
		if err != nil {
			return err
		}
		for rows.Next() {
			var child string
			if err := rows.Scan(&child); err != nil {
				rows.Close()
				return err
			}
			found := false
			for _, existing := range descendants {
				if existing == child {
					found = true
					break
				}
			}
			if !found {
				descendants = append(descendants, child)
			}
		}
		rows.Close()
	}
	descendants = descendants[1:]

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("UPDATE meetings SET folder_id = NULL WHERE folder_id = ?", id); err != nil {
		return err
	}
	for _, child := range descendants {
		if _, err := tx.Exec("UPDATE folders SET parent_id = NULL WHERE id = ?", child); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("DELETE FROM folders WHERE id = ?", id); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) folderExists(id string) (bool, error) {
	var one int
	err := s.db.QueryRow("SELECT 1 FROM folders WHERE id = ?", id).Scan(&one)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

// folderDescendsFrom reports whether child sits anywhere under ancestor.
func (s *Store) folderDescendsFrom(child, ancestor string) (bool, error) {
	var total int64
	if err := s.db.QueryRow("SELECT COUNT(*) FROM folders").Scan(&total); err != nil {
		return false, err
	}
	cursor := &child
	for i := int64(0); i <= total; i++ {
		if cursor == nil {
			return false, nil
		}
		var next sql.NullString
		err := s.db.QueryRow("SELECT parent_id FROM folders WHERE id = ?", *cursor).Scan(&next)
		if err == sql.ErrNoRows {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		if !next.Valid {
			return false, nil
		}
		if next.String == ancestor {
			return true, nil
		}
		cursor = &next.String
	}
	return true, nil
}

// SetFolderParent moves a tag under another, or back to the top level.
func (s *Store) SetFolderParent(id string, parent *string) error {
	if parent != nil {
		if *parent == id {
			return fmt.Errorf("A tag cannot contain itself")
		}
		exists, err := s.folderExists(*parent)
		if err != nil {
			return err
		}
		if !exists {
			return fmt.Errorf("That parent tag is gone")
		}
		descends, err := s.folderDescendsFrom(*parent, id)
		if err != nil {
			return err
		}
		if descends {
			return fmt.Errorf("A tag cannot move under its own child")
		}
	}
	res, err := s.db.Exec("UPDATE folders SET parent_id = ? WHERE id = ?", parent, id)
	if err != nil {
		return err
	}
	changed, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if changed == 0 {
		return fmt.Errorf("Tag %s does not exist", id)
	}
	return nil
}

// UpsertNote inserts or updates one standalone note.
func (s *Store) UpsertNote(note Note) (Note, error) {
	if strings.TrimSpace(note.ID) == "" {
		return Note{}, fmt.Errorf("A note needs an id")
	}
	_, err := s.db.Exec(`
		INSERT INTO notes (id, title, body, created_at, updated_at, pinned, folder_id)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
		  title = excluded.title,
		  body = excluded.body,
		  updated_at = excluded.updated_at,
		  pinned = excluded.pinned,
		  folder_id = excluded.folder_id`,
		note.ID, note.Title, note.Body, note.CreatedAt, note.UpdatedAt, boolToInt(note.Pinned), note.FolderID)
	if err != nil {
		return Note{}, err
	}
	return note, nil
}

// SetNoteTitle sets a note title.
func (s *Store) SetNoteTitle(id, title string) error {
	_, err := s.db.Exec("UPDATE notes SET title = ? WHERE id = ?", title, id)
	return err
}

// SetNotePinned toggles a note pin.
func (s *Store) SetNotePinned(id string, pinned bool) error {
	_, err := s.db.Exec("UPDATE notes SET pinned = ? WHERE id = ?", boolToInt(pinned), id)
	return err
}

// SetNoteFolder files a note under a tag.
func (s *Store) SetNoteFolder(id string, folderID *string) error {
	_, err := s.db.Exec("UPDATE notes SET folder_id = ? WHERE id = ?", folderID, id)
	return err
}

// DeleteNote removes a standalone note.
func (s *Store) DeleteNote(id string) error {
	_, err := s.db.Exec("DELETE FROM notes WHERE id = ?", id)
	return err
}

// RecentSummaries returns summaries for the most recent meetings.
func (s *Store) RecentSummaries(limit int, folder *string) ([]SummaryRow, error) {
	rows, err := s.db.Query(`
		SELECT id, title, summary FROM meetings
		WHERE summary IS NOT NULL AND TRIM(summary) <> ''
		  AND deleted_at IS NULL
		  AND (?2 IS NULL OR folder_id = ?2)
		ORDER BY started_at DESC LIMIT ?1`, limit, folder)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SummaryRow{}
	for rows.Next() {
		var row SummaryRow
		if err := rows.Scan(&row.ID, &row.Title, &row.Summary); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func ftsQuery(words []string) string {
	terms := []string{}
	for _, word := range words {
		if word == "" {
			continue
		}
		valid := true
		for _, r := range word {
			if !isAlphaNum(r) {
				valid = false
				break
			}
		}
		if valid {
			terms = append(terms, fmt.Sprintf("%q*", word))
		}
	}
	if len(terms) == 0 {
		return ""
	}
	return strings.Join(terms, " OR ")
}

func isAlphaNum(r rune) bool {
	return (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r > 127
}

// SegmentMatches finds transcript lines that contain any of the words,
// ranked by relevance. A query the index rejects falls back to a scan.
func (s *Store) SegmentMatches(words []string, limit int, folder *string) ([]SegmentHit, error) {
	if expression := ftsQuery(words); expression != "" {
		if hits, err := s.segmentMatchesIndexed(expression, limit, folder); err == nil {
			return hits, nil
		}
	}
	return s.segmentMatchesScan(words, limit, folder)
}

func (s *Store) segmentMatchesIndexed(expression string, limit int, folder *string) ([]SegmentHit, error) {
	rows, err := s.db.Query(`
		SELECT f.meeting_id, m.title, s.start_ms, f.text
		FROM segments_fts f
		JOIN meetings m ON m.id = f.meeting_id
		JOIN segments s ON s.meeting_id = f.meeting_id AND s.idx = f.idx
		WHERE segments_fts MATCH ?
		  AND m.deleted_at IS NULL
		  AND (?3 IS NULL OR m.folder_id = ?3)
		ORDER BY rank
		LIMIT ?2`, expression, limit, folder)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	hits := []SegmentHit{}
	for rows.Next() {
		var hit SegmentHit
		if err := rows.Scan(&hit.MeetingID, &hit.Title, &hit.StartMs, &hit.Text); err != nil {
			return nil, err
		}
		hits = append(hits, hit)
	}
	return hits, rows.Err()
}

func (s *Store) segmentMatchesScan(words []string, limit int, folder *string) ([]SegmentHit, error) {
	hits := []SegmentHit{}
	for _, word := range words {
		if len(strings.TrimSpace(word)) < 3 {
			continue
		}
		needle := "%" + strings.TrimSpace(word) + "%"
		rows, err := s.db.Query(`
			SELECT s.meeting_id, m.title, s.start_ms, s.text
			FROM segments s JOIN meetings m ON m.id = s.meeting_id
			WHERE s.text LIKE ?
			  AND m.deleted_at IS NULL
			  AND (?3 IS NULL OR m.folder_id = ?3)
			ORDER BY m.started_at DESC, s.idx
			LIMIT ?2`, needle, limit, folder)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var hit SegmentHit
			if err := rows.Scan(&hit.MeetingID, &hit.Title, &hit.StartMs, &hit.Text); err != nil {
				rows.Close()
				return nil, err
			}
			duplicate := false
			for _, existing := range hits {
				if existing.MeetingID == hit.MeetingID && existing.StartMs == hit.StartMs {
					duplicate = true
					break
				}
			}
			if !duplicate {
				hits = append(hits, hit)
			}
		}
		rows.Close()
	}
	return hits, nil
}

// Stats returns dashboard totals.
func (s *Store) Stats() (DashboardStats, error) {
	var stats DashboardStats
	err := s.db.QueryRow("SELECT COUNT(*), COALESCE(SUM(duration_ms), 0) FROM meetings WHERE deleted_at IS NULL").
		Scan(&stats.Meetings, &stats.TotalMs)
	if err != nil {
		return DashboardStats{}, err
	}
	if err := s.db.QueryRow(`
		SELECT COALESCE(SUM(LENGTH(TRIM(text)) - LENGTH(REPLACE(TRIM(text), ' ', '')) + 1), 0)
		FROM segments
		WHERE meeting_id IN (SELECT id FROM meetings WHERE deleted_at IS NULL)`).Scan(&stats.Words); err != nil {
		return DashboardStats{}, err
	}
	if err := s.db.QueryRow(`
		SELECT
			COALESCE(SUM(CASE WHEN kind = 'action' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN kind = 'decision' THEN 1 ELSE 0 END), 0)
		FROM items
		WHERE meeting_id IN (SELECT id FROM meetings WHERE deleted_at IS NULL)`).Scan(&stats.Actions, &stats.Decisions); err != nil {
		return DashboardStats{}, err
	}
	rows, err := s.db.Query("SELECT DISTINCT language FROM meetings WHERE deleted_at IS NULL ORDER BY language")
	if err != nil {
		return DashboardStats{}, err
	}
	defer rows.Close()
	stats.Languages = []string{}
	for rows.Next() {
		var language string
		if err := rows.Scan(&language); err != nil {
			return DashboardStats{}, err
		}
		stats.Languages = append(stats.Languages, language)
	}
	return stats, rows.Err()
}

// Unfinished lists meetings stuck in an active status.
func (s *Store) Unfinished() ([]string, error) {
	rows, err := s.db.Query("SELECT id FROM meetings WHERE status IN (?, ?, ?)",
		StatusRecording, StatusTranscribing, StatusSummarizing)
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

const (
	StatusTranscribing = "transcribing"
	StatusSummarizing  = "summarizing"
)

// AppendChatTurn adds one message to a thread.
func (s *Store) AppendChatTurn(thread, role, content string, sources *string) (StoredTurn, error) {
	created := NowRFC3339()
	res, err := s.db.Exec(
		"INSERT INTO chat_turns (thread, role, content, sources, created_at) VALUES (?, ?, ?, ?, ?)",
		thread, role, content, sources, created)
	if err != nil {
		return StoredTurn{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return StoredTurn{}, err
	}
	return StoredTurn{ID: id, Thread: thread, Role: role, Content: content, Sources: sources, CreatedAt: created}, nil
}

// ChatThread returns the newest turns of one thread, oldest first.
func (s *Store) ChatThread(thread string, limit int64) ([]StoredTurn, error) {
	rows, err := s.db.Query(`
		SELECT id, thread, role, content, sources, created_at
		FROM chat_turns WHERE thread = ? ORDER BY id DESC LIMIT ?`, thread, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StoredTurn{}
	for rows.Next() {
		var turn StoredTurn
		var sources sql.NullString
		if err := rows.Scan(&turn.ID, &turn.Thread, &turn.Role, &turn.Content, &sources, &turn.CreatedAt); err != nil {
			return nil, err
		}
		turn.Sources = sqlNullStr(sources)
		out = append(out, turn)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, nil
}

// TruncateChatThread drops every turn from keep onward.
func (s *Store) TruncateChatThread(thread string, keep int) error {
	rows, err := s.db.Query("SELECT id FROM chat_turns WHERE thread = ? ORDER BY id", thread)
	if err != nil {
		return err
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if keep >= len(ids) {
		return nil
	}
	first := ids[keep]
	if _, err := s.db.Exec("DELETE FROM chat_turns WHERE thread = ? AND id >= ?", thread, first); err != nil {
		return err
	}
	_, err = s.db.Exec("UPDATE chat_conversations SET updated_at = ? WHERE id = ?", NowRFC3339(), thread)
	return err
}

func conciseTitle(question string) string {
	line := question
	if idx := strings.Index(line, "\n"); idx >= 0 {
		line = line[:idx]
	}
	line = strings.TrimSpace(line)
	words := strings.Fields(line)
	if len(words) > 6 {
		words = words[:6]
	}
	title := strings.Join(words, " ")
	if utf8.RuneCountInString(title) > 48 {
		runes := []rune(title)
		title = string(runes[:48])
	}
	title = strings.TrimRight(title, ".,?!;:")
	return strings.TrimSpace(title)
}

// CreateConversation starts a conversation. The first question becomes
// its title.
func (s *Store) CreateConversation(scope, title string) (Conversation, error) {
	id := newUUIDv4()
	now := NowRFC3339()
	title = conciseTitle(title)
	if title == "" {
		title = "New chat"
	}
	if _, err := s.db.Exec(
		"INSERT INTO chat_conversations (id, scope, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
		id, scope, title, now, now); err != nil {
		return Conversation{}, err
	}
	return Conversation{ID: id, Scope: scope, Title: title, UpdatedAt: now}, nil
}

// Conversations lists conversations for one scope, newest first.
func (s *Store) Conversations(scope string, limit int64) ([]Conversation, error) {
	rows, err := s.db.Query(`
		SELECT id, scope, title, updated_at, pinned, folder_id
		FROM chat_conversations
		WHERE scope = ? ORDER BY pinned DESC, updated_at DESC LIMIT ?`, scope, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Conversation{}
	for rows.Next() {
		var conv Conversation
		var pinned int64
		var folderID sql.NullString
		if err := rows.Scan(&conv.ID, &conv.Scope, &conv.Title, &conv.UpdatedAt, &pinned, &folderID); err != nil {
			return nil, err
		}
		conv.Pinned = pinned != 0
		conv.FolderID = sqlNullStr(folderID)
		out = append(out, conv)
	}
	return out, rows.Err()
}

// RenameConversation renames without touching sort position.
func (s *Store) RenameConversation(id, title string) error {
	_, err := s.db.Exec("UPDATE chat_conversations SET title = ? WHERE id = ?", conciseTitle(title), id)
	return err
}

// SetConversationPinned toggles a conversation pin.
func (s *Store) SetConversationPinned(id string, pinned bool) error {
	_, err := s.db.Exec("UPDATE chat_conversations SET pinned = ? WHERE id = ?", boolToInt(pinned), id)
	return err
}

// SetConversationFolder files a conversation under a tag.
func (s *Store) SetConversationFolder(id string, folderID *string) error {
	_, err := s.db.Exec("UPDATE chat_conversations SET folder_id = ? WHERE id = ?", folderID, id)
	return err
}

// TouchConversation bumps a conversation to the front of its scope list.
func (s *Store) TouchConversation(id string) error {
	_, err := s.db.Exec("UPDATE chat_conversations SET updated_at = ? WHERE id = ?", NowRFC3339(), id)
	return err
}

// DeleteConversation removes a conversation and its turns.
func (s *Store) DeleteConversation(id string) error {
	if _, err := s.db.Exec("DELETE FROM chat_turns WHERE thread = ?", id); err != nil {
		return err
	}
	_, err := s.db.Exec("DELETE FROM chat_conversations WHERE id = ?", id)
	return err
}

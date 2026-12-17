package store

// Backup export and import in the store, plus the small writers the
// restore flow and tests depend on.

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"com.oatara.app/internal/agentnoise"
)

func newUUIDv4() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// BackupItem is one extracted item inside a backup meeting.
type BackupItem struct {
	Kind  string  `json:"kind"`
	Text  string  `json:"text"`
	Owner *string `json:"owner"`
	Quote *string `json:"quote"`
	Done  bool    `json:"done"`
}

// BackupFolder is one tag inside a backup.
type BackupFolder struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	SortOrder int64   `json:"sortOrder"`
	ParentID  *string `json:"parentId"`
	Icon      string  `json:"icon,omitempty"`
}

// BackupMeeting is one meeting inside a backup.
type BackupMeeting struct {
	ID                string              `json:"id"`
	FolderID          *string             `json:"folderId"`
	Title             string              `json:"title"`
	StartedAt         string              `json:"startedAt"`
	EndedAt           *string             `json:"endedAt"`
	DurationMs        int64               `json:"durationMs"`
	Language          string              `json:"language"`
	Model             *string             `json:"model"`
	Status            string              `json:"status"`
	Summary           *string             `json:"summary"`
	EnhancedSummary   *string             `json:"enhancedSummary,omitempty"`
	TemplateID        *string             `json:"templateId,omitempty"`
	Error             *string             `json:"error"`
	App               *string             `json:"app"`
	UserNotes         string              `json:"userNotes"`
	Speakers          map[string]string   `json:"speakers"`
	DiarizationStatus string              `json:"diarizationStatus,omitempty"`
	Segments          []TranscriptSegment `json:"segments"`
	Items             []BackupItem        `json:"items"`
}

// BackupConversation is one chat thread inside a backup.
type BackupConversation struct {
	ID        string       `json:"id"`
	Scope     string       `json:"scope"`
	Title     string       `json:"title"`
	CreatedAt string       `json:"createdAt"`
	UpdatedAt string       `json:"updatedAt"`
	Pinned    bool         `json:"pinned"`
	FolderID  *string      `json:"folderId"`
	Turns     []StoredTurn `json:"turns"`
}

// BackupData is the full library payload of one archive.
type BackupData struct {
	Folders       []BackupFolder       `json:"folders"`
	Meetings      []BackupMeeting      `json:"meetings"`
	Notes         []Note               `json:"notes,omitempty"`
	Conversations []BackupConversation `json:"conversations,omitempty"`
	Chunks        []BackupChunk        `json:"chunks,omitempty"`
	Images        []BackupMeetingImage `json:"images,omitempty"`
}

// ImportOutcome reports a restore.
type ImportOutcome struct {
	Imported    int      `json:"imported"`
	Skipped     int      `json:"skipped"`
	ImportedIDs []string `json:"importedIds"`
}

// BackupChunk is one semantic-search chunk plus its vector when embedded.
// Vectors ride along so a restore into a second machine keeps chat search
// instant. Chunk row ids differ per database, so backup keys stay stable.
type BackupChunk struct {
	MeetingID string `json:"meetingId"`
	Idx       int    `json:"idx"`
	StartMs   *int64 `json:"startMs"`
	EndMs     *int64 `json:"endMs"`
	Text      string `json:"text"`
	Embedding []int8 `json:"embedding,omitempty"`
}

// BackupMeetingImage is one snapshot row inside a backup.
type BackupMeetingImage struct {
	MeetingID  string `json:"meetingId"`
	File       string `json:"file"`
	CapturedAt string `json:"capturedAt"`
}

// NewItem is one extracted item to store.
type NewItem struct {
	Kind  string
	Text  string
	Owner *string
	Quote *string
}

// safeIcon keeps a stored folder icon reference short and single-token.
func safeIcon(icon string) string {
	trimmed := strings.TrimSpace(icon)
	if trimmed == "" || len([]rune(trimmed)) > 32 || strings.ContainsAny(trimmed, " \t\r\n") {
		return ""
	}
	if strings.HasPrefix(trimmed, "emoji:") {
		return trimmed
	}
	return ""
}

func isHexDigit(c rune) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}

func isUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !isHexDigit(c) {
				return false
			}
		}
	}
	return true
}

// Note and conversation ids never become file paths, so they need
// only stay free of separators, unlike meeting and folder ids.
func safeBackupID(s string) bool {
	return s != "" && s != "." && s != ".." && !strings.ContainsAny(s, `/\`)
}

// ExportBackup reads the whole library for an archive.
func (s *Store) ExportBackup() (BackupData, error) {
	rows, err := s.db.Query("SELECT id FROM meetings ORDER BY started_at")
	if err != nil {
		return BackupData{}, err
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return BackupData{}, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return BackupData{}, err
	}
	meetings := []BackupMeeting{}
	for _, id := range ids {
		detail, err := s.Detail(id)
		if err != nil {
			return BackupData{}, err
		}
		items := make([]BackupItem, len(detail.Items))
		for i, item := range detail.Items {
			items[i] = BackupItem{Kind: item.Kind, Text: item.Text, Owner: item.Owner, Quote: item.Quote, Done: item.Done}
		}
		meetings = append(meetings, BackupMeeting{
			ID: detail.ID, FolderID: detail.FolderID, Title: detail.Title,
			StartedAt: detail.StartedAt, EndedAt: detail.EndedAt, DurationMs: detail.DurationMs,
			Language: detail.Language, Model: detail.Model, Status: detail.Status,
			Summary: detail.Summary, EnhancedSummary: detail.EnhancedSummary, Error: detail.Error, App: detail.App,
			TemplateID: detail.TemplateID,
			UserNotes:  detail.UserNotes, Speakers: detail.Speakers,
			DiarizationStatus: detail.DiarizationStatus,
			Segments:          detail.Segments, Items: items,
		})
	}
	folders, err := s.ListFolders()
	if err != nil {
		return BackupData{}, err
	}
	backupFolders := make([]BackupFolder, len(folders))
	for i, folder := range folders {
		backupFolders[i] = BackupFolder{
			ID: folder.ID, Name: folder.Name,
			SortOrder: folder.SortOrder, ParentID: folder.ParentID, Icon: folder.Icon,
		}
	}
	if meetings == nil {
		meetings = []BackupMeeting{}
	}
	if backupFolders == nil {
		backupFolders = []BackupFolder{}
	}
	notes, err := s.ListNotes()
	if err != nil {
		return BackupData{}, err
	}
	if notes == nil {
		notes = []Note{}
	}
	conversations, err := s.backupConversations()
	if err != nil {
		return BackupData{}, err
	}
	chunks, err := s.backupChunks()
	if err != nil {
		return BackupData{}, err
	}
	images, err := s.backupImages()
	if err != nil {
		return BackupData{}, err
	}
	return BackupData{Folders: backupFolders, Meetings: meetings, Notes: notes, Conversations: conversations, Chunks: chunks, Images: images}, nil
}

// backupChunks reads chunk rows with vectors when the vec table exists.
// Older databases without vec_chunks export text only; the next semantic
// pass re-embeds them after restore.
func (s *Store) backupChunks() ([]BackupChunk, error) {
	query := `
		SELECT c.meeting_id, c.idx, c.start_ms, c.end_ms, c.text, c.embedded, v.embedding
		FROM chunks c LEFT JOIN vec_chunks v ON v.chunk_id = c.id
		ORDER BY c.meeting_id, c.idx`
	rows, err := s.db.Query(query)
	if err != nil {
		query = `
		SELECT c.meeting_id, c.idx, c.start_ms, c.end_ms, c.text, c.embedded, NULL
		FROM chunks c ORDER BY c.meeting_id, c.idx`
		rows, err = s.db.Query(query)
		if err != nil {
			return nil, err
		}
	}
	defer rows.Close()
	out := []BackupChunk{}
	for rows.Next() {
		var chunk BackupChunk
		var startMs, endMs sql.NullInt64
		var embedded int64
		var blob []byte
		if err := rows.Scan(&chunk.MeetingID, &chunk.Idx, &startMs, &endMs, &chunk.Text, &embedded, &blob); err != nil {
			return nil, err
		}
		if startMs.Valid {
			value := startMs.Int64
			chunk.StartMs = &value
		}
		if endMs.Valid {
			value := endMs.Int64
			chunk.EndMs = &value
		}
		if embedded == 1 && len(blob) == 384 {
			chunk.Embedding = make([]int8, len(blob))
			for i, b := range blob {
				chunk.Embedding[i] = int8(b)
			}
		}
		out = append(out, chunk)
	}
	return out, rows.Err()
}

func (s *Store) backupImages() ([]BackupMeetingImage, error) {
	rows, err := s.db.Query(`
		SELECT meeting_id, file, captured_at FROM meeting_images
		ORDER BY meeting_id, captured_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BackupMeetingImage{}
	for rows.Next() {
		var image BackupMeetingImage
		if err := rows.Scan(&image.MeetingID, &image.File, &image.CapturedAt); err != nil {
			return nil, err
		}
		out = append(out, image)
	}
	return out, rows.Err()
}

func (s *Store) backupConversations() ([]BackupConversation, error) {
	rows, err := s.db.Query(`
		SELECT id, scope, title, created_at, updated_at, pinned, folder_id
		FROM chat_conversations ORDER BY updated_at, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BackupConversation{}
	for rows.Next() {
		var conv BackupConversation
		var pinned int64
		var folderID sql.NullString
		if err := rows.Scan(&conv.ID, &conv.Scope, &conv.Title, &conv.CreatedAt, &conv.UpdatedAt, &pinned, &folderID); err != nil {
			return nil, err
		}
		conv.Pinned = pinned != 0
		conv.FolderID = sqlNullStr(folderID)
		conv.Turns = []StoredTurn{}
		out = append(out, conv)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	turnRows, err := s.db.Query(`
		SELECT thread, id, role, content, sources, created_at
		FROM chat_turns ORDER BY thread, id`)
	if err != nil {
		return nil, err
	}
	defer turnRows.Close()
	byThread := map[string]int{}
	for i := range out {
		byThread[out[i].ID] = i
	}
	for turnRows.Next() {
		var turn StoredTurn
		var sources sql.NullString
		if err := turnRows.Scan(&turn.Thread, &turn.ID, &turn.Role, &turn.Content, &sources, &turn.CreatedAt); err != nil {
			return nil, err
		}
		turn.Sources = sqlNullStr(sources)
		if index, ok := byThread[turn.Thread]; ok {
			out[index].Turns = append(out[index].Turns, turn)
		}
	}
	if err := turnRows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Store) insertBackupNotesAndChats(tx *sql.Tx, data BackupData) error {
	for _, note := range data.Notes {
		if _, err := tx.Exec(`
			INSERT OR IGNORE INTO notes (id, title, body, created_at, updated_at, pinned, folder_id)
			VALUES (?, ?, ?, ?, ?, ?, ?)`,
			note.ID, note.Title, note.Body, note.CreatedAt, note.UpdatedAt, boolToInt(note.Pinned), note.FolderID,
		); err != nil {
			return err
		}
	}
	for _, conv := range data.Conversations {
		result, err := tx.Exec(`
			INSERT OR IGNORE INTO chat_conversations (id, scope, title, created_at, updated_at, pinned, folder_id)
			VALUES (?, ?, ?, ?, ?, ?, ?)`,
			conv.ID, conv.Scope, conv.Title, conv.CreatedAt, conv.UpdatedAt, boolToInt(conv.Pinned), conv.FolderID,
		)
		if err != nil {
			return err
		}
		inserted, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if inserted == 0 {
			continue
		}
		for _, turn := range conv.Turns {
			if _, err := tx.Exec(`
				INSERT INTO chat_turns (thread, role, content, sources, created_at)
				VALUES (?, ?, ?, ?, ?)`,
				conv.ID, turn.Role, turn.Content, turn.Sources, turn.CreatedAt,
			); err != nil {
				return err
			}
		}
	}
	return nil
}

// ImportBackup adds meetings that are missing. Existing ids stay untouched.
func (s *Store) ImportBackup(data BackupData, meetingsRoot string) (ImportOutcome, error) {
	// Meeting ids become folder names. A backup is untrusted input, so
	// reject anything that is not a UUID before writing rows or folders.
	for _, meeting := range data.Meetings {
		if !isUUID(meeting.ID) {
			return ImportOutcome{}, fmt.Errorf("The backup contains an invalid meeting id")
		}
	}
	for _, folder := range data.Folders {
		if !isUUID(folder.ID) {
			return ImportOutcome{}, fmt.Errorf("The backup contains an invalid folder id")
		}
	}
	for _, note := range data.Notes {
		if !safeBackupID(note.ID) {
			return ImportOutcome{}, fmt.Errorf("The backup contains an invalid note id")
		}
	}
	for _, conv := range data.Conversations {
		if !safeBackupID(conv.ID) {
			return ImportOutcome{}, fmt.Errorf("The backup contains an invalid conversation id")
		}
	}
	for _, chunk := range data.Chunks {
		if !isUUID(chunk.MeetingID) {
			return ImportOutcome{}, fmt.Errorf("The backup contains an invalid chunk meeting id")
		}
	}
	chunksByMeeting := map[string][]BackupChunk{}
	for _, chunk := range data.Chunks {
		chunksByMeeting[chunk.MeetingID] = append(chunksByMeeting[chunk.MeetingID], chunk)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return ImportOutcome{}, err
	}
	defer tx.Rollback()
	_, vecErr := tx.Exec(`CREATE VIRTUAL TABLE IF NOT EXISTS vec_chunks USING vec0(chunk_id INTEGER PRIMARY KEY, embedding int8[384] distance_metric=cosine)`)
	hasVec := vecErr == nil

	created := time.Now().UTC().Format("2006-01-02T15:04:05Z")
	unordered := true
	for _, folder := range data.Folders {
		if folder.SortOrder != 0 {
			unordered = false
			break
		}
	}
	for position, folder := range data.Folders {
		order := folder.SortOrder
		if unordered {
			order = int64(position)
		}
		if _, err := tx.Exec(
			"INSERT OR IGNORE INTO folders (id, name, icon, sort_order, created_at, parent_id) VALUES (?, ?, ?, ?, ?, ?)",
			folder.ID, folder.Name, safeIcon(folder.Icon), order, created, folder.ParentID,
		); err != nil {
			return ImportOutcome{}, err
		}
	}

	imported := 0
	skipped := 0
	importedIDs := []string{}
	for _, meeting := range data.Meetings {
		var exists int
		err := tx.QueryRow("SELECT 1 FROM meetings WHERE id = ?", meeting.ID).Scan(&exists)
		if err != nil && err != sql.ErrNoRows {
			return ImportOutcome{}, err
		}
		if err == nil {
			skipped++
			continue
		}
		dir := filepath.Join(meetingsRoot, meeting.ID)
		speakersJSON, err := json.Marshal(meeting.Speakers)
		if err != nil {
			return ImportOutcome{}, err
		}
		if _, err := tx.Exec(`
			INSERT INTO meetings
			(id, title, started_at, ended_at, duration_ms, language, model, status,
			 summary, enhanced_summary, error, dir, app, user_notes, speakers, folder_id, template_id, diarization_status)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			meeting.ID, meeting.Title, meeting.StartedAt, meeting.EndedAt, meeting.DurationMs,
			meeting.Language, meeting.Model, meeting.Status, meeting.Summary, meeting.EnhancedSummary, meeting.Error,
			dir, meeting.App, meeting.UserNotes, string(speakersJSON), meeting.FolderID, meeting.TemplateID, meeting.DiarizationStatus,
		); err != nil {
			return ImportOutcome{}, err
		}
		for _, entry := range meeting.Segments {
			if _, err := tx.Exec(
				"INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text) VALUES (?, ?, ?, ?, ?, ?)",
				meeting.ID, entry.Index, entry.StartMs, entry.EndMs, entry.Speaker, entry.Text,
			); err != nil {
				return ImportOutcome{}, err
			}
			if _, err := tx.Exec(
				"INSERT INTO segments_fts (text, meeting_id, idx) VALUES (?, ?, ?)",
				entry.Text, meeting.ID, entry.Index,
			); err != nil {
				return ImportOutcome{}, err
			}
		}
		for _, entry := range meeting.Items {
			done := int64(0)
			if entry.Done {
				done = 1
			}
			if _, err := tx.Exec(
				"INSERT INTO items (meeting_id, kind, text, owner, quote, done) VALUES (?, ?, ?, ?, ?, ?)",
				meeting.ID, entry.Kind, entry.Text, entry.Owner, entry.Quote, done,
			); err != nil {
				return ImportOutcome{}, err
			}
		}
		for _, chunk := range chunksByMeeting[meeting.ID] {
			embedded := int64(0)
			var vecBytes []byte
			if hasVec && len(chunk.Embedding) == 384 {
				embedded = 1
				vecBytes = make([]byte, len(chunk.Embedding))
				for i, value := range chunk.Embedding {
					vecBytes[i] = byte(value)
				}
			}
			res, err := tx.Exec(
				"INSERT INTO chunks (meeting_id, idx, start_ms, end_ms, text, embedded) VALUES (?, ?, ?, ?, ?, ?)",
				meeting.ID, chunk.Idx, chunk.StartMs, chunk.EndMs, chunk.Text, embedded,
			)
			if err != nil {
				return ImportOutcome{}, err
			}
			if embedded == 1 {
				chunkID, err := res.LastInsertId()
				if err != nil {
					return ImportOutcome{}, err
				}
				if _, err := tx.Exec(
					"INSERT INTO vec_chunks (chunk_id, embedding) VALUES (?, vec_int8(?))",
					chunkID, vecBytes,
				); err != nil {
					return ImportOutcome{}, err
				}
			}
		}
		imported++
		importedIDs = append(importedIDs, meeting.ID)
	}
	if err := s.insertBackupNotesAndChats(tx, data); err != nil {
		return ImportOutcome{}, err
	}
	importedSet := map[string]bool{}
	for _, id := range importedIDs {
		importedSet[id] = true
	}
	for _, image := range data.Images {
		if !importedSet[image.MeetingID] {
			continue
		}
		if _, err := tx.Exec(
			"INSERT OR IGNORE INTO meeting_images (id, meeting_id, file, captured_at) VALUES (?, ?, ?, ?)",
			newUUIDv4(), image.MeetingID, image.File, image.CapturedAt,
		); err != nil {
			return ImportOutcome{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return ImportOutcome{}, err
	}
	return ImportOutcome{Imported: imported, Skipped: skipped, ImportedIDs: importedIDs}, nil
}

// ReplaceSegments swaps one meeting's transcript rows.
func (s *Store) ReplaceSegments(id string, segments []TranscriptSegment) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("DELETE FROM segments WHERE meeting_id = ?", id); err != nil {
		return err
	}
	if _, err := tx.Exec("DELETE FROM segments_fts WHERE meeting_id = ?", id); err != nil {
		return err
	}
	for _, segment := range segments {
		if _, err := tx.Exec(
			"INSERT INTO segments (meeting_id, idx, start_ms, end_ms, speaker, text) VALUES (?, ?, ?, ?, ?, ?)",
			id, segment.Index, segment.StartMs, segment.EndMs, segment.Speaker, segment.Text,
		); err != nil {
			return err
		}
		if _, err := tx.Exec(
			"INSERT INTO segments_fts (text, meeting_id, idx) VALUES (?, ?, ?)",
			segment.Text, id, segment.Index,
		); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("UPDATE meetings SET status = ?, error = NULL WHERE id = ?", statusTranscribed, id); err != nil {
		return err
	}
	return tx.Commit()
}

const statusTranscribed = "transcribed"

// ReplaceItems swaps one meeting's extracted items.
func (s *Store) ReplaceItems(id string, items []NewItem) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("DELETE FROM items WHERE meeting_id = ?", id); err != nil {
		return err
	}
	for _, item := range items {
		if _, err := tx.Exec(
			"INSERT INTO items (meeting_id, kind, text, owner, quote, done) VALUES (?, ?, ?, ?, ?, 0)",
			id, item.Kind, item.Text, item.Owner, item.Quote,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// SetSummary stores the first note and marks the meeting ready.
func (s *Store) SetSummary(id, summary string) error {
	summary = agentnoise.Summary(summary)
	_, err := s.db.Exec("UPDATE meetings SET summary = ?, status = ?, error = NULL WHERE id = ?", summary, StatusReady, id)
	return err
}

const StatusReady = "ready"

// CreateFolder adds a tag at the end of the list.
func (s *Store) CreateFolder(name, icon string, parent *string) (Folder, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return Folder{}, fmt.Errorf("Give the tag a name")
	}
	id := newUUIDv4()
	created := time.Now().UTC().Format("2006-01-02T15:04:05Z")
	var next int64
	if err := s.db.QueryRow("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM folders").Scan(&next); err != nil {
		return Folder{}, err
	}
	if parent != nil {
		var exists int
		err := s.db.QueryRow("SELECT 1 FROM folders WHERE id = ?", *parent).Scan(&exists)
		if err == sql.ErrNoRows {
			return Folder{}, fmt.Errorf("That parent tag is gone")
		}
		if err != nil {
			return Folder{}, err
		}
	}
	if _, err := s.db.Exec(
		"INSERT INTO folders (id, name, icon, sort_order, created_at, parent_id) VALUES (?, ?, ?, ?, ?, ?)",
		id, name, safeIcon(icon), next, created, parent,
	); err != nil {
		return Folder{}, err
	}
	return Folder{ID: id, Name: name, Icon: safeIcon(icon), SortOrder: next, Count: 0, ParentID: parent}, nil
}

// SetFolder files a meeting under a tag, or clears the tag.
func (s *Store) SetFolder(meetingID string, folder *string) error {
	res, err := s.db.Exec("UPDATE meetings SET folder_id = ? WHERE id = ?", folder, meetingID)
	if err != nil {
		return err
	}
	changed, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if changed == 0 {
		return fmt.Errorf("Meeting %s does not exist", meetingID)
	}
	return nil
}

package store

// Backup export and import in the store. Port of export_backup and
// import_backup from src-tauri/src/store.rs, plus the small writers the
// restore flow and tests depend on.

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"time"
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
	Color     string  `json:"color"`
	SortOrder int64   `json:"sortOrder"`
	ParentID  *string `json:"parentId"`
}

// BackupMeeting is one meeting inside a backup.
type BackupMeeting struct {
	ID         string              `json:"id"`
	FolderID   *string             `json:"folderId"`
	Title      string              `json:"title"`
	StartedAt  string              `json:"startedAt"`
	EndedAt    *string             `json:"endedAt"`
	DurationMs int64               `json:"durationMs"`
	Language   string              `json:"language"`
	Model      *string             `json:"model"`
	Status     string              `json:"status"`
	Summary    *string             `json:"summary"`
	Error      *string             `json:"error"`
	App        *string             `json:"app"`
	UserNotes  string              `json:"userNotes"`
	Speakers   map[string]string   `json:"speakers"`
	Segments   []TranscriptSegment `json:"segments"`
	Items      []BackupItem        `json:"items"`
}

// BackupData is the full library payload of one archive.
type BackupData struct {
	Folders  []BackupFolder  `json:"folders"`
	Meetings []BackupMeeting `json:"meetings"`
}

// ImportOutcome reports a restore.
type ImportOutcome struct {
	Imported    int      `json:"imported"`
	Skipped     int      `json:"skipped"`
	ImportedIDs []string `json:"importedIds"`
}






// NewItem is one extracted item to store.
type NewItem struct {
	Kind  string
	Text  string
	Owner *string
	Quote *string
}

func safeColor(color string) string {
	trimmed := strings.TrimSpace(color)
	if len(trimmed) != 7 || !strings.HasPrefix(trimmed, "#") {
		return ""
	}
	for _, c := range trimmed[1:] {
		if !isHexDigit(c) {
			return ""
		}
	}
	return trimmed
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
			Summary: detail.Summary, Error: detail.Error, App: detail.App,
			UserNotes: detail.UserNotes, Speakers: detail.Speakers,
			Segments: detail.Segments, Items: items,
		})
	}
	folders, err := s.ListFolders()
	if err != nil {
		return BackupData{}, err
	}
	backupFolders := make([]BackupFolder, len(folders))
	for i, folder := range folders {
		backupFolders[i] = BackupFolder{
			ID: folder.ID, Name: folder.Name, Color: folder.Color,
			SortOrder: folder.SortOrder, ParentID: folder.ParentID,
		}
	}
	if meetings == nil {
		meetings = []BackupMeeting{}
	}
	if backupFolders == nil {
		backupFolders = []BackupFolder{}
	}
	return BackupData{Folders: backupFolders, Meetings: meetings}, nil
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

	tx, err := s.db.Begin()
	if err != nil {
		return ImportOutcome{}, err
	}
	defer tx.Rollback()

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
			"INSERT OR IGNORE INTO folders (id, name, color, sort_order, created_at, parent_id) VALUES (?, ?, ?, ?, ?, ?)",
			folder.ID, folder.Name, safeColor(folder.Color), order, created, folder.ParentID,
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
			 summary, error, dir, app, user_notes, speakers, folder_id)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			meeting.ID, meeting.Title, meeting.StartedAt, meeting.EndedAt, meeting.DurationMs,
			meeting.Language, meeting.Model, meeting.Status, meeting.Summary, meeting.Error,
			dir, meeting.App, meeting.UserNotes, string(speakersJSON), meeting.FolderID,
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
		imported++
		importedIDs = append(importedIDs, meeting.ID)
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
	_, err := s.db.Exec("UPDATE meetings SET summary = ?, status = ?, error = NULL WHERE id = ?", summary, StatusReady, id)
	return err
}

const StatusReady = "ready"

// CreateFolder adds a tag at the end of the list.
func (s *Store) CreateFolder(name, color string, parent *string) (Folder, error) {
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
		"INSERT INTO folders (id, name, color, sort_order, created_at, parent_id) VALUES (?, ?, ?, ?, ?, ?)",
		id, name, safeColor(color), next, created, parent,
	); err != nil {
		return Folder{}, err
	}
	return Folder{ID: id, Name: name, Color: safeColor(color), SortOrder: next, Count: 0, ParentID: parent}, nil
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

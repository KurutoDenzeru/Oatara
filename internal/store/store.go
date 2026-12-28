package store

// Store core for the meeting list, detail, and insert slice.

import (
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"

	"com.oatara.app/internal/agentnoise"

	_ "modernc.org/sqlite"
)

const (
	StatusRecording = "recording"
	StatusRecorded  = "recorded"
)

type Folder struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	Icon      string  `json:"icon"`
	SortOrder int64   `json:"sortOrder"`
	Count     int64   `json:"count"`
	ParentID  *string `json:"parentId"`
}

type MeetingListItem struct {
	ID           string  `json:"id"`
	Title        string  `json:"title"`
	StartedAt    string  `json:"startedAt"`
	DurationMs   int64   `json:"durationMs"`
	Language     string  `json:"language"`
	Status       string  `json:"status"`
	HasSummary   bool    `json:"hasSummary"`
	SegmentCount int64   `json:"segmentCount"`
	Preview      string  `json:"preview"`
	App          *string `json:"app"`
	Snippet      string  `json:"snippet"`
}

type TranscriptSegment struct {
	Index   int64  `json:"index"`
	StartMs int64  `json:"startMs"`
	EndMs   int64  `json:"endMs"`
	Speaker string `json:"speaker"`
	Text    string `json:"text"`
}

type MeetingItem struct {
	ID    int64   `json:"id"`
	Kind  string  `json:"kind"`
	Text  string  `json:"text"`
	Owner *string `json:"owner"`
	Quote *string `json:"quote"`
	Done  bool    `json:"done"`
}

type MeetingDetail struct {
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
	EnhancedSummary   *string             `json:"enhancedSummary"`
	TemplateID        *string             `json:"templateId"`
	Error             *string             `json:"error"`
	App               *string             `json:"app"`
	UserNotes         string              `json:"userNotes"`
	Speakers          map[string]string   `json:"speakers"`
	AudioPresent      bool                `json:"audioPresent"`
	CanRecover        bool                `json:"canRecover"`
	DiarizationStatus string              `json:"diarizationStatus"`
	PlatformSpeakers  []string            `json:"platformSpeakers"`
	Segments          []TranscriptSegment `json:"segments"`
	Chapters          []Chapter           `json:"chapters"`
	Items             []MeetingItem       `json:"items"`
}

// Chapter is one derived topic span in a meeting transcript.
type Chapter struct {
	Index   int    `json:"index"`
	StartMs int64  `json:"startMs"`
	EndMs   int64  `json:"endMs"`
	Title   string `json:"title"`
}

type NewMeeting struct {
	ID        string  `json:"id"`
	Title     string  `json:"title"`
	StartedAt string  `json:"startedAt"`
	Language  string  `json:"language"`
	Dir       string  `json:"dir"`
	App       *string `json:"app"`
}

type Store struct {
	db *sql.DB
}

func (s *Store) CloseDB() error { return s.db.Close() }

// DB returns the shared database handle. The vector table lives in
// this same file, so the semantic service binds to it directly.
func (s *Store) DB() *sql.DB { return s.db }

// QueryIntForTest runs a single-int query from tests.
func (s *Store) QueryIntForTest(query string) int {
	var n int
	_ = s.db.QueryRow(query).Scan(&n)
	return n
}

// ExecForTest runs raw SQL from tests.
func (s *Store) ExecForTest(query string, args ...any) error {
	_, err := s.db.Exec(query, args...)
	return err
}

func Open(path string) (*Store, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	// SQLite pragmas such as foreign_keys are connection-local. One shared
	// connection also avoids SQLITE_BUSY between UI commands and background
	// indexing.
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		return nil, err
	}
	return s, nil
}

func OpenMemory() (*Store, error) {
	return Open(":memory:")
}

func (s *Store) migrate() error {
	schema := `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS meetings (
	id          TEXT PRIMARY KEY,
	title       TEXT NOT NULL,
	started_at  TEXT NOT NULL,
	ended_at    TEXT,
	duration_ms INTEGER NOT NULL DEFAULT 0,
	language    TEXT NOT NULL DEFAULT 'en',
	model       TEXT,
	status      TEXT NOT NULL,
	summary     TEXT,
	error       TEXT,
	dir         TEXT NOT NULL,
	app         TEXT
);
CREATE TABLE IF NOT EXISTS folders (
	id         TEXT PRIMARY KEY,
	name       TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
	id         TEXT PRIMARY KEY,
	title      TEXT NOT NULL DEFAULT '',
	body       TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS segments (
	meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
	idx        INTEGER NOT NULL,
	start_ms   INTEGER NOT NULL,
	end_ms     INTEGER NOT NULL,
	speaker    TEXT NOT NULL,
	text       TEXT NOT NULL,
	PRIMARY KEY (meeting_id, idx)
);
CREATE TABLE IF NOT EXISTS chat_conversations (
	id         TEXT PRIMARY KEY,
	scope      TEXT NOT NULL,
	title      TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_conversations_scope ON chat_conversations(scope, updated_at DESC);
CREATE TABLE IF NOT EXISTS chat_turns (
	id         INTEGER PRIMARY KEY AUTOINCREMENT,
	thread     TEXT NOT NULL,
	role       TEXT NOT NULL,
	content    TEXT NOT NULL,
	sources    TEXT,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_turns_thread ON chat_turns(thread, id);
CREATE TABLE IF NOT EXISTS items (
	id         INTEGER PRIMARY KEY AUTOINCREMENT,
	meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
	kind       TEXT NOT NULL,
	text       TEXT NOT NULL,
	owner      TEXT,
	quote      TEXT,
	done       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS items_meeting ON items(meeting_id);
CREATE TABLE IF NOT EXISTS chunks (
	id         INTEGER PRIMARY KEY AUTOINCREMENT,
	meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
	idx        INTEGER NOT NULL,
	start_ms   INTEGER,
	end_ms     INTEGER,
	text       TEXT NOT NULL,
	embedded   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS chunks_meeting ON chunks(meeting_id);
CREATE TABLE IF NOT EXISTS memory_chunks (
	id                INTEGER PRIMARY KEY,
	kind              TEXT NOT NULL,
	source_id         TEXT NOT NULL,
	idx               INTEGER NOT NULL,
	text              TEXT NOT NULL,
	embedded          INTEGER NOT NULL DEFAULT 0,
	source_updated_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS memory_chunks_source ON memory_chunks(kind, source_id);
CREATE TABLE IF NOT EXISTS meeting_images (
	id          TEXT PRIMARY KEY,
	meeting_id  TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
	file        TEXT NOT NULL,
	captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS meeting_images_meeting ON meeting_images(meeting_id);
CREATE VIRTUAL TABLE IF NOT EXISTS segments_fts USING fts5(
	text,
	meeting_id UNINDEXED,
	idx UNINDEXED,
	tokenize = 'porter unicode61 remove_diacritics 2'
);
`
	var folderTables int
	_ = s.db.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'folders'").Scan(&folderTables)
	fresh := folderTables == 0
	if _, err := s.db.Exec(schema); err != nil {
		return err
	}
	// Old template column used the recipe name before the rename.
	if has, err := s.hasColumn("meetings", "recipe_id"); err != nil {
		return err
	} else if has {
		hasNew, err := s.hasColumn("meetings", "template_id")
		if err != nil {
			return err
		}
		if !hasNew {
			if _, err := s.db.Exec("ALTER TABLE meetings RENAME COLUMN recipe_id TO template_id"); err != nil {
				return err
			}
		} else if _, err := s.db.Exec("UPDATE meetings SET template_id = recipe_id WHERE template_id IS NULL"); err != nil {
			return err
		}
	}
	adds := []struct{ table, col, ddl string }{
		{"items", "done", "ALTER TABLE items ADD COLUMN done INTEGER NOT NULL DEFAULT 0"},
		{"folders", "parent_id", "ALTER TABLE folders ADD COLUMN parent_id TEXT"},
		{"meetings", "user_notes", "ALTER TABLE meetings ADD COLUMN user_notes TEXT NOT NULL DEFAULT ''"},
		{"meetings", "enhanced_summary", "ALTER TABLE meetings ADD COLUMN enhanced_summary TEXT"},
		{"meetings", "folder_id", "ALTER TABLE meetings ADD COLUMN folder_id TEXT"},
		{"meetings", "template_id", "ALTER TABLE meetings ADD COLUMN template_id TEXT"},
		{"folders", "icon", "ALTER TABLE folders ADD COLUMN icon TEXT NOT NULL DEFAULT ''"},
		{"folders", "sort_order", "ALTER TABLE folders ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0"},
		{"chat_conversations", "pinned", "ALTER TABLE chat_conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0"},
		{"chat_conversations", "folder_id", "ALTER TABLE chat_conversations ADD COLUMN folder_id TEXT"},
		{"notes", "pinned", "ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0"},
		{"notes", "folder_id", "ALTER TABLE notes ADD COLUMN folder_id TEXT"},
		{"meetings", "deleted_at", "ALTER TABLE meetings ADD COLUMN deleted_at TEXT"},
		{"notes", "deleted_at", "ALTER TABLE notes ADD COLUMN deleted_at TEXT"},
		{"meetings", "speakers", "ALTER TABLE meetings ADD COLUMN speakers TEXT NOT NULL DEFAULT '{}'"},
		{"meetings", "diarization_status", "ALTER TABLE meetings ADD COLUMN diarization_status TEXT NOT NULL DEFAULT ''"},
		{"meetings", "platform_speakers", "ALTER TABLE meetings ADD COLUMN platform_speakers TEXT NOT NULL DEFAULT ''"},
		{"meeting_images", "deleted_at", "ALTER TABLE meeting_images ADD COLUMN deleted_at TEXT"},
	}
	for _, a := range adds {
		has, err := s.hasColumn(a.table, a.col)
		if err != nil {
			return err
		}
		if !has {
			if _, err := s.db.Exec(a.ddl); err != nil {
				return err
			}
		}
	}
	if fresh {
		if _, err := s.db.Exec(
			"INSERT OR IGNORE INTO folders (id, name, icon, sort_order, created_at) VALUES ('00000000-0000-4000-8000-000000000001', 'Default', 'emoji:🏠', 0, ?)",
			time.Now().UTC().Format("2006-01-02T15:04:05Z"),
		); err != nil {
			return err
		}
	}
	var indexed, segments int
	_ = s.db.QueryRow("SELECT COUNT(*) FROM segments_fts").Scan(&indexed)
	_ = s.db.QueryRow("SELECT COUNT(*) FROM segments").Scan(&segments)
	if indexed == 0 && segments > 0 {
		_, _ = s.db.Exec("INSERT INTO segments_fts (text, meeting_id, idx) SELECT text, meeting_id, idx FROM segments")
	}
	return nil
}

func (s *Store) hasColumn(table, col string) (bool, error) {
	rows, err := s.db.Query(fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, typ string
		var notnull int
		var dflt any
		var pk int
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err != nil {
			return false, err
		}
		if name == col {
			return true, nil
		}
	}
	return false, rows.Err()
}

func (s *Store) InsertMeeting(m NewMeeting) error {
	_, err := s.db.Exec(
		"INSERT INTO meetings (id, title, started_at, language, status, dir, app) VALUES (?, ?, ?, ?, ?, ?, ?)",
		m.ID, m.Title, m.StartedAt, m.Language, StatusRecording, m.Dir, m.App)
	return err
}

func (s *Store) FinishRecording(id, endedAt string, durationMs int64) error {
	_, err := s.db.Exec(
		"UPDATE meetings SET ended_at = ?, duration_ms = ?, status = ?, error = NULL WHERE id = ?",
		endedAt, durationMs, StatusRecorded, id)
	return err
}

func sqlNullStr(s sql.NullString) *string {
	if !s.Valid {
		return nil
	}
	v := s.String
	return &v
}

func (s *Store) ListMeetings(query string, folder *string) ([]MeetingListItem, error) {
	terms := searchTerms(query)
	args := []any{folder}
	querySQL := `
		SELECT m.id, m.title, m.started_at, m.duration_ms, m.language, m.status,
		       m.summary IS NOT NULL,
		       (SELECT COUNT(*) FROM segments s WHERE s.meeting_id = m.id),
		       COALESCE((SELECT s.text FROM segments s WHERE s.meeting_id = m.id ORDER BY s.idx LIMIT 1), ''),
		       m.app
		FROM meetings m
		WHERE m.deleted_at IS NULL
		  AND (?1 IS NULL OR m.folder_id = ?1)`
	for index, term := range terms {
		param := index + 2
		args = append(args, "%"+escapeLike(term)+"%")
		clause := fmt.Sprintf(
			"(m.title LIKE ?%[1]d ESCAPE '\\' OR COALESCE(m.summary, '') LIKE ?%[1]d ESCAPE '\\'"+
				" OR COALESCE(m.enhanced_summary, '') LIKE ?%[1]d ESCAPE '\\'"+
				" OR COALESCE(m.user_notes, '') LIKE ?%[1]d ESCAPE '\\'"+
				" OR EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id = m.id AND s.text LIKE ?%[1]d ESCAPE '\\'))",
			param,
		)
		querySQL += "\n\t\t  AND " + clause
	}
	querySQL += "\n\t\tORDER BY m.started_at DESC"
	rows, err := s.db.Query(querySQL, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MeetingListItem{}
	for rows.Next() {
		var it MeetingListItem
		var hasSummary int
		var app sql.NullString
		if err := rows.Scan(&it.ID, &it.Title, &it.StartedAt, &it.DurationMs, &it.Language,
			&it.Status, &hasSummary, &it.SegmentCount, &it.Preview, &app); err != nil {
			return nil, err
		}
		it.HasSummary = hasSummary != 0
		it.App = sqlNullStr(app)
		out = append(out, it)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(terms) > 0 {
		for index := range out {
			out[index].Snippet = s.meetingSnippet(out[index].ID, terms)
		}
	}
	return out, nil
}

// searchTerms splits a query into words. Every term must match somewhere.
func searchTerms(query string) []string {
	return strings.Fields(strings.TrimSpace(query))
}

func escapeLike(term string) string {
	return strings.NewReplacer("\\", "\\\\", "%", "\\%", "_", "\\_").Replace(term)
}

// snippetWindow returns a short window around the first term hit.
func snippetWindow(text string, terms []string) string {
	runes := []rune(text)
	best, bestLen := -1, 0
	for _, term := range terms {
		needle := []rune(strings.ToLower(term))
		if len(needle) == 0 || len(needle) > len(runes) {
			continue
		}
		for start := 0; start+len(needle) <= len(runes); start++ {
			match := true
			for offset, want := range needle {
				if unicode.ToLower(runes[start+offset]) != want {
					match = false
					break
				}
			}
			if match {
				if best < 0 || start < best {
					best, bestLen = start, len(needle)
				}
				break
			}
		}
	}
	if best < 0 {
		return ""
	}
	from := best - 48
	if from < 0 {
		from = 0
	}
	to := best + bestLen + 72
	if to > len(runes) {
		to = len(runes)
	}
	out := strings.Join(strings.Fields(string(runes[from:to])), " ")
	if from > 0 {
		out = "…" + out
	}
	if to < len(runes) {
		out += "…"
	}
	return out
}

// meetingSnippet finds the first deep-content hit for a meeting.
func (s *Store) meetingSnippet(id string, terms []string) string {
	var text string
	clauses := make([]string, 0, len(terms))
	args := make([]any, 0, len(terms)+1)
	args = append(args, id)
	for _, term := range terms {
		clauses = append(clauses, "text LIKE ? ESCAPE '\\'")
		args = append(args, "%"+escapeLike(term)+"%")
	}
	err := s.db.QueryRow(
		"SELECT text FROM segments WHERE meeting_id = ? AND ("+strings.Join(clauses, " OR ")+") ORDER BY idx LIMIT 1",
		args...,
	).Scan(&text)
	if err == nil {
		if window := snippetWindow(text, terms); window != "" {
			return window
		}
	}
	var summary, enhanced, notes sql.NullString
	err = s.db.QueryRow(
		"SELECT summary, enhanced_summary, user_notes FROM meetings WHERE id = ?", id,
	).Scan(&summary, &enhanced, &notes)
	if err != nil {
		return ""
	}
	for _, value := range []sql.NullString{summary, enhanced, notes} {
		if window := snippetWindow(value.String, terms); window != "" {
			return window
		}
	}
	return ""
}

func containsAllTermsFold(text string, terms []string) bool {
	lowered := strings.ToLower(text)
	for _, term := range terms {
		if !strings.Contains(lowered, strings.ToLower(term)) {
			return false
		}
	}
	return true
}

func (s *Store) ListFolders() ([]Folder, error) {
	rows, err := s.db.Query(`
		SELECT f.id, f.name, f.icon, f.sort_order,
		       (SELECT COUNT(*) FROM meetings m WHERE m.folder_id = f.id AND m.deleted_at IS NULL),
		       f.parent_id
		FROM folders f ORDER BY f.sort_order, f.name COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Folder{}
	for rows.Next() {
		var f Folder
		var parent sql.NullString
		if err := rows.Scan(&f.ID, &f.Name, &f.Icon, &f.SortOrder, &f.Count, &parent); err != nil {
			return nil, err
		}
		f.ParentID = sqlNullStr(parent)
		out = append(out, f)
	}
	return out, rows.Err()
}

func parseSpeakers(raw string) map[string]string {
	out := map[string]string{}
	if raw == "" {
		return out
	}
	parsed := map[string]string{}
	_ = json.Unmarshal([]byte(raw), &parsed)
	for label, name := range parsed {
		if strings.TrimSpace(label) != "" && strings.TrimSpace(name) != "" {
			out[label] = name
		}
	}
	return out
}

func parseStringList(raw string) []string {
	out := []string{}
	if raw == "" {
		return out
	}
	parsed := []string{}
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return out
	}
	for _, item := range parsed {
		if name := strings.TrimSpace(item); name != "" {
			out = append(out, name)
		}
	}
	return out
}

// SetPlatformSpeakers stores participant names harvested from the meeting
// app at session start. Empty clears the suggestions.
func (s *Store) SetPlatformSpeakers(id string, names []string) error {
	encoded, err := json.Marshal(names)
	if err != nil {
		return err
	}
	_, err = s.db.Exec("UPDATE meetings SET platform_speakers = ? WHERE id = ?", string(encoded), id)
	return err
}

// declaredDataBytes reads the data chunk size a WAV header claims. Zero
// means the writer died before patching the header on finish.
func declaredDataBytes(path string) (uint64, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	header := make([]byte, 44)
	if _, err := f.ReadAt(header, 0); err != nil {
		return 0, err
	}
	return uint64(binary.LittleEndian.Uint32(header[40:44])), nil
}

func audioPresent(dir string) bool {
	mixedFlac := filepath.Join(dir, "mixed.flac")
	if info, err := os.Stat(mixedFlac); err == nil && info.Size() > 0 {
		return true
	}
	mixedWav := filepath.Join(dir, "mixed.wav")
	if fileExists(mixedWav) {
		if declared, err := declaredDataBytes(mixedWav); err == nil && declared > 0 {
			return true
		}
	}
	return false
}

func canRecover(dir, status string) bool {
	if status != StatusFailed && status != StatusRecording {
		return false
	}
	if audioPresent(dir) {
		return false
	}
	return fileExists(filepath.Join(dir, "mixed.flac")) ||
		fileExists(filepath.Join(dir, "mixed.wav")) ||
		fileExists(filepath.Join(dir, "mic.flac")) ||
		fileExists(filepath.Join(dir, "system.flac")) ||
		fileExists(filepath.Join(dir, "mic.wav")) ||
		fileExists(filepath.Join(dir, "system.wav"))
}

func (s *Store) Detail(id string) (MeetingDetail, error) {
	var d MeetingDetail
	var endedAt, model, summary, enhanced, errText, app sql.NullString
	var dir, speakersRaw, platformRaw string
	err := s.db.QueryRow(`
		SELECT id, title, started_at, ended_at, duration_ms, language, model, status,
		       summary, enhanced_summary, error, dir, app, user_notes, speakers, diarization_status, platform_speakers
		FROM meetings WHERE id = ?`, id).Scan(
		&d.ID, &d.Title, &d.StartedAt, &endedAt, &d.DurationMs, &d.Language, &model,
		&d.Status, &summary, &enhanced, &errText, &dir, &app, &d.UserNotes, &speakersRaw, &d.DiarizationStatus, &platformRaw)
	if err == sql.ErrNoRows {
		return d, fmt.Errorf("meeting %s does not exist", id)
	}
	if err != nil {
		return d, err
	}
	d.EndedAt = sqlNullStr(endedAt)
	d.Model = sqlNullStr(model)
	d.Summary = cleanOptional(sqlNullStr(summary), agentnoise.Summary)
	d.EnhancedSummary = cleanOptional(sqlNullStr(enhanced), agentnoise.Enhanced)
	d.Error = sqlNullStr(errText)
	d.App = sqlNullStr(app)
	d.Speakers = parseSpeakers(speakersRaw)
	d.PlatformSpeakers = parseStringList(platformRaw)
	d.AudioPresent = audioPresent(dir)
	d.CanRecover = canRecover(dir, d.Status)

	var folderID sql.NullString
	_ = s.db.QueryRow("SELECT folder_id FROM meetings WHERE id = ?", id).Scan(&folderID)
	d.FolderID = sqlNullStr(folderID)
	var templateID sql.NullString
	_ = s.db.QueryRow("SELECT template_id FROM meetings WHERE id = ?", id).Scan(&templateID)
	d.TemplateID = sqlNullStr(templateID)

	rows, err := s.db.Query(
		"SELECT idx, start_ms, end_ms, speaker, text FROM segments WHERE meeting_id = ? ORDER BY idx", id)
	if err != nil {
		return d, err
	}
	d.Segments = []TranscriptSegment{}
	for rows.Next() {
		var seg TranscriptSegment
		if err := rows.Scan(&seg.Index, &seg.StartMs, &seg.EndMs, &seg.Speaker, &seg.Text); err != nil {
			rows.Close()
			return d, err
		}
		d.Segments = append(d.Segments, seg)
	}
	rows.Close()
	d.Chapters = buildChapters(d.Segments)

	rows2, err := s.db.Query(
		"SELECT kind, text, owner, quote, id, done FROM items WHERE meeting_id = ? ORDER BY id", id)
	if err != nil {
		return d, err
	}
	defer rows2.Close()
	d.Items = []MeetingItem{}
	for rows2.Next() {
		var it MeetingItem
		var owner, quote sql.NullString
		var done int64
		if err := rows2.Scan(&it.Kind, &it.Text, &owner, &quote, &it.ID, &done); err != nil {
			return d, err
		}
		it.Owner = sqlNullStr(owner)
		it.Quote = sqlNullStr(quote)
		it.Done = done != 0
		d.Items = append(d.Items, it)
	}
	return d, rows2.Err()
}

// buildChapters splits a transcript into short chapters at long pauses or
// five-minute boundaries. Titles come from the first words of each chapter.
func buildChapters(segments []TranscriptSegment) []Chapter {
	const (
		maxChapterMs = int64(5 * 60 * 1000)
		pauseGapMs   = int64(20 * 1000)
	)
	chapters := []Chapter{}
	var current Chapter
	active := false
	flush := func() {
		if !active {
			return
		}
		if current.EndMs < current.StartMs {
			current.EndMs = current.StartMs
		}
		chapters = append(chapters, current)
		active = false
	}
	for _, segment := range segments {
		if !active {
			current = Chapter{
				Index:   len(chapters),
				StartMs: segment.StartMs,
				EndMs:   segment.EndMs,
				Title:   chapterTitle(segment.Text),
			}
			active = true
			continue
		}
		if segment.StartMs-current.StartMs > maxChapterMs ||
			(segment.StartMs > current.EndMs && segment.StartMs-current.EndMs > pauseGapMs) {
			flush()
			current = Chapter{
				Index:   len(chapters),
				StartMs: segment.StartMs,
				EndMs:   segment.EndMs,
				Title:   chapterTitle(segment.Text),
			}
			active = true
			continue
		}
		if segment.EndMs > current.EndMs {
			current.EndMs = segment.EndMs
		}
	}
	flush()
	return chapters
}

func chapterTitle(text string) string {
	words := strings.Fields(strings.TrimSpace(text))
	if len(words) == 0 {
		return "Chapter"
	}
	if len(words) > 8 {
		words = words[:8]
	}
	title := strings.TrimRight(strings.Join(words, " "), ".,;:!?")
	runes := []rune(title)
	if len(runes) > 60 {
		title = string(runes[:60]) + "…"
	}
	return title
}

// SetDiarizationStatus records the speaker separation outcome for one meeting.
// Values: "ok" when turns ran, "unavailable" when models could not load.
func (s *Store) SetDiarizationStatus(id, status string) error {
	_, err := s.db.Exec("UPDATE meetings SET diarization_status = ? WHERE id = ?", status, id)
	return err
}

func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// cleanOptional cleans stored agent text on read so older rows lose CLI noise.
func cleanOptional(value *string, clean func(string) string) *string {
	if value == nil {
		return nil
	}
	cleaned := clean(*value)
	return &cleaned
}

// StoreService exposes the spike commands to the webview.
func NewStoreService(st *Store) *StoreService { return &StoreService{store: st} }

type StoreService struct {
	store *Store
}

func (svc *StoreService) ListMeetings(query string, folder *string) ([]MeetingListItem, error) {
	return svc.store.ListMeetings(query, folder)
}

func (svc *StoreService) GetMeeting(id string) (MeetingDetail, error) {
	return svc.store.Detail(id)
}

func (svc *StoreService) ListFolders() ([]Folder, error) {
	return svc.store.ListFolders()
}

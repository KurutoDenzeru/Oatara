package app

// Granola migration: read Granola CSV or ZIP exports and turn each document
// into a meeting with its transcript, summary, and notes. Rows already
// imported are skipped through a small marker file in the data folder.

import (
	"archive/zip"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	granolaMaxBytes      = 50 * 1024 * 1024
	granolaMaxMeetings   = 10_000
	granolaMaxZipEntries = 1_000
)

var granolaColumns = []string{
	"document_id", "user_email", "document_title", "workspace_name",
	"document_created", "summary", "notes", "transcript",
}

// GranolaImportResult reports one Granola import run.
type GranolaImportResult struct {
	Imported int    `json:"imported"`
	Skipped  int    `json:"skipped"`
	LastID   string `json:"lastId"`
}

type granolaRecord struct {
	ID         string
	Title      string
	CreatedAt  time.Time
	Summary    string
	Notes      string
	Transcript string
}

func (s *AppState) granolaMarkerPath() string {
	return filepath.Join(s.DataDir, "granola-imports.json")
}

func (s *AppState) readGranolaMarkers() map[string]string {
	out := map[string]string{}
	data, err := os.ReadFile(s.granolaMarkerPath())
	if err != nil {
		return out
	}
	_ = json.Unmarshal(data, &out)
	return out
}

func (s *AppState) writeGranolaMarkers(markers map[string]string) error {
	if err := os.MkdirAll(filepath.Dir(s.granolaMarkerPath()), 0o700); err != nil {
		return err
	}
	data, err := json.Marshal(markers)
	if err != nil {
		return err
	}
	return os.WriteFile(s.granolaMarkerPath(), data, 0o600)
}

// ImportGranolaCmd reads Granola ZIP or CSV exports into meetings.
func (s *AppState) ImportGranolaCmd(paths []string) (GranolaImportResult, error) {
	result := GranolaImportResult{}
	records, err := readGranolaFiles(paths)
	if err != nil {
		return result, err
	}
	markers := s.readGranolaMarkers()
	settings := s.currentSettings()
	for _, record := range records {
		if _, seen := markers[record.ID]; seen {
			result.Skipped++
			continue
		}
		if result.Imported >= granolaMaxMeetings {
			result.Skipped++
			continue
		}
		id, err := s.importGranolaRecord(settings, record)
		if err != nil {
			result.Skipped++
			continue
		}
		markers[record.ID] = id
		result.Imported++
		result.LastID = id
	}
	if err := s.writeGranolaMarkers(markers); err != nil {
		return result, fmt.Errorf("could not save import markers: %w", err)
	}
	if result.Imported == 0 && result.Skipped == 0 {
		return result, fmt.Errorf("This export contains no meetings.")
	}
	return result, nil
}

func (s *AppState) importGranolaRecord(settings Settings, record granolaRecord) (string, error) {
	id := newUUIDv4()
	started := nowRFC3339()
	if !record.CreatedAt.IsZero() {
		started = record.CreatedAt.UTC().Format(time.RFC3339)
	}
	title := strings.TrimSpace(record.Title)
	if title == "" {
		title = "Granola meeting"
	}
	appName := "Granola"
	meeting := NewMeeting{
		ID: id, Title: title, StartedAt: started,
		Language: settings.MeetingLanguage,
		Dir:      filepath.Join(s.MeetingsRoot, id),
		App:      &appName,
	}
	segments := granolaSegments(record.Transcript)
	summary := strings.TrimSpace(record.Summary)
	if summary == "" {
		summary = strings.TrimSpace(record.Notes)
	}
	err := s.withStore(func(st *Store) error {
		if err := st.InsertMeeting(meeting); err != nil {
			return err
		}
		if len(segments) > 0 {
			if err := st.ReplaceSegments(id, segments); err != nil {
				return err
			}
		}
		return st.SetSummary(id, summary)
	})
	if err != nil {
		return "", err
	}
	return id, nil
}

func granolaSegments(transcript string) []TranscriptSegment {
	segments := []TranscriptSegment{}
	start := int64(0)
	for _, raw := range strings.Split(transcript, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		segments = append(segments, TranscriptSegment{
			Index: int64(len(segments)), StartMs: start, EndMs: start + 5000,
			Speaker: "Speaker", Text: line,
		})
		start += 5000
	}
	return segments
}

func readGranolaFiles(paths []string) ([]granolaRecord, error) {
	if len(paths) == 0 {
		return nil, fmt.Errorf("Choose a Granola ZIP or CSV export.")
	}
	records := []granolaRecord{}
	seen := map[string]bool{}
	total := 0
	for _, path := range paths {
		ext := strings.ToLower(filepath.Ext(path))
		info, err := os.Stat(path)
		if err != nil {
			return nil, fmt.Errorf("Could not read %s: %w", filepath.Base(path), err)
		}
		total += int(info.Size())
		if total > granolaMaxBytes {
			return nil, fmt.Errorf("The export exceeds 50 MB.")
		}
		switch ext {
		case ".csv":
			data, err := os.ReadFile(path)
			if err != nil {
				return nil, err
			}
			records, err = appendGranolaRecords(records, seen, data)
			if err != nil {
				return nil, err
			}
		case ".zip":
			entries, err := readGranolaZip(path)
			if err != nil {
				return nil, err
			}
			for _, entry := range entries {
				records, err = appendGranolaRecords(records, seen, entry)
				if err != nil {
					return nil, err
				}
			}
		default:
			return nil, fmt.Errorf("Choose a Granola ZIP or CSV export.")
		}
	}
	if len(records) == 0 {
		return nil, fmt.Errorf("This export contains no meetings.")
	}
	return records, nil
}

func appendGranolaRecords(records []granolaRecord, seen map[string]bool, data []byte) ([]granolaRecord, error) {
	parsed, err := parseGranolaCSV(data)
	if err != nil {
		return nil, err
	}
	for _, record := range parsed {
		if seen[record.ID] {
			continue
		}
		seen[record.ID] = true
		records = append(records, record)
		if len(records) > granolaMaxMeetings {
			return nil, fmt.Errorf("Import up to 10,000 meetings at a time.")
		}
	}
	return records, nil
}

func readGranolaZip(path string) ([][]byte, error) {
	reader, err := zip.OpenReader(path)
	if err != nil {
		return nil, fmt.Errorf("Could not read this ZIP. Download a new Granola export or choose its CSV files.")
	}
	defer reader.Close()
	entries := [][]byte{}
	count := 0
	total := 0
	for _, file := range reader.File {
		name := file.Name
		if strings.HasPrefix(name, "__MACOSX") || strings.HasPrefix(filepath.Base(name), ".") {
			continue
		}
		if !strings.EqualFold(filepath.Ext(name), ".csv") {
			continue
		}
		count++
		if count > granolaMaxZipEntries {
			return nil, fmt.Errorf("Choose a ZIP with no more than 1,000 entries.")
		}
		rc, err := file.Open()
		if err != nil {
			return nil, fmt.Errorf("A CSV in the ZIP is damaged.")
		}
		data, err := io.ReadAll(io.LimitReader(rc, granolaMaxBytes+1))
		rc.Close()
		if err != nil {
			return nil, fmt.Errorf("A CSV in the ZIP is damaged.")
		}
		if len(data) > granolaMaxBytes {
			return nil, fmt.Errorf("The export exceeds 50 MB of uncompressed CSV data.")
		}
		total += len(data)
		if total > granolaMaxBytes {
			return nil, fmt.Errorf("The export exceeds 50 MB of uncompressed CSV data.")
		}
		entries = append(entries, data)
	}
	if count == 0 {
		return nil, fmt.Errorf("This ZIP contains no CSV files.")
	}
	return entries, nil
}

func parseGranolaCSV(data []byte) ([]granolaRecord, error) {
	text := strings.TrimPrefix(string(data), "\ufeff")
	reader := csv.NewReader(strings.NewReader(text))
	reader.FieldsPerRecord = -1
	rows, err := reader.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("This file does not have the expected Granola export columns.")
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("This file does not have the expected Granola export columns.")
	}
	header := rows[0]
	indexes := map[string]int{}
	for _, column := range granolaColumns {
		found := false
		for i, cell := range header {
			if strings.EqualFold(strings.TrimSpace(cell), column) {
				indexes[column] = i
				found = true
				break
			}
		}
		if !found {
			return nil, fmt.Errorf("This file does not have the expected Granola export columns. Export from Settings → Profile → Export historical data.")
		}
	}
	value := func(row []string, column string) string {
		i := indexes[column]
		if i >= len(row) {
			return ""
		}
		return strings.TrimSpace(row[i])
	}
	records := []granolaRecord{}
	for _, row := range rows[1:] {
		id := value(row, "document_id")
		if id == "" {
			continue
		}
		createdAt, _ := time.Parse(time.RFC3339, value(row, "document_created"))
		summary := value(row, "summary")
		notes := value(row, "notes")
		transcript := value(row, "transcript")
		if summary == "" && notes == "" && transcript == "" {
			continue
		}
		records = append(records, granolaRecord{
			ID: id, Title: value(row, "document_title"), CreatedAt: createdAt,
			Summary: summary, Notes: notes, Transcript: transcript,
		})
	}
	return records, nil
}

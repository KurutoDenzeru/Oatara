package app

// Dictation persistence: active audio, failed-dictation recovery, retained
// recordings, and history entries. Audio stays under the app data folder.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"com.oatara.app/internal/audio"
	"com.oatara.app/internal/osintegrate"
)

// DictationHistoryItem is one retained transcript.
type DictationHistoryItem struct {
	ID         string `json:"id"`
	Text       string `json:"text"`
	Mode       string `json:"mode"`
	CreatedAt  string `json:"createdAt"`
	DurationMs int64  `json:"durationMs,omitempty"`
	HasAudio   bool   `json:"hasAudio,omitempty"`
}

// DictationRecovery is one failed dictation with recoverable audio.
type DictationRecovery struct {
	ID          string `json:"id"`
	PartialText string `json:"partialText"`
	Mode        string `json:"mode"`
	Error       string `json:"error"`
	CreatedAt   string `json:"createdAt"`
	DurationMs  int64  `json:"durationMs,omitempty"`
}

type dictationPendingMeta struct {
	ID          string `json:"id"`
	Mode        string `json:"mode"`
	Language    string `json:"language,omitempty"`
	CreatedAt   string `json:"createdAt"`
	FocusApp    string `json:"focusApp,omitempty"`
	FocusWindow string `json:"focusWindow,omitempty"`
}

type dictationRecoveryMeta struct {
	ID          string `json:"id"`
	PartialText string `json:"partialText,omitempty"`
	Mode        string `json:"mode"`
	Language    string `json:"language,omitempty"`
	Error       string `json:"error"`
	CreatedAt   string `json:"createdAt"`
	DurationMs  int64  `json:"durationMs,omitempty"`
	FocusApp    string `json:"focusApp,omitempty"`
	FocusWindow string `json:"focusWindow,omitempty"`
}

// openDictationDecoder is a test seam for recovery and re-transcription.
var openDictationDecoder = func(s *AppState, settings Settings) (liveDecoder, error) {
	resolved, err := s.resolveDictationEngine(settings)
	if err != nil {
		return nil, err
	}
	return openLiveDecoder(resolved, s.dictationLanguage(settings), VocabularyTerms(settings.Jargon)...)
}

func validDictationID(id string) bool {
	if len(id) != 36 {
		return false
	}
	for i := range len(id) {
		c := id[i]
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if c != '-' {
				return false
			}
			continue
		}
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') && (c < 'A' || c > 'F') {
			return false
		}
	}
	return true
}

func (s *AppState) dictationRoot() string {
	return filepath.Join(s.DataDir, "dictation")
}

func (s *AppState) dictationDir(sub string) string {
	return filepath.Join(s.dictationRoot(), sub)
}

func (s *AppState) dictationPendingWAV(id string) string {
	return filepath.Join(s.dictationDir("pending"), id+".wav")
}

func (s *AppState) dictationPendingMetaPath(id string) string {
	return filepath.Join(s.dictationDir("pending"), id+".json")
}

func (s *AppState) dictationRecoveryWAV(id string) string {
	return filepath.Join(s.dictationDir("recovery"), id+".wav")
}

func (s *AppState) dictationKeptWAV(id string) string {
	return filepath.Join(s.dictationDir("kept"), id+".wav")
}

func (s *AppState) dictationRecoveryMetaPath() string {
	return filepath.Join(s.dictationRoot(), "recovery.json")
}

func (s *AppState) dictationHistoryPath() string {
	return filepath.Join(s.DataDir, "dictation-history.json")
}

func dictationKeepMinutes(settings Settings) int {
	minutes := settings.DictationKeepAudioMinutes
	if minutes <= 0 {
		minutes = 5
	}
	if minutes > 120 {
		minutes = 120
	}
	return minutes
}

func dictationKeepThresholdMs(settings Settings) int64 {
	return int64(dictationKeepMinutes(settings)) * 60 * 1000
}

func (s *AppState) startPendingDictationAudio(id, mode, language, createdAt string, focus osintegrate.FocusContext) (*audio.WAVWriter, error) {
	if !validDictationID(id) {
		return nil, fmt.Errorf("invalid dictation session id")
	}
	if err := os.MkdirAll(s.dictationDir("pending"), 0o700); err != nil {
		return nil, err
	}
	meta := dictationPendingMeta{
		ID: id, Mode: mode, Language: language, CreatedAt: createdAt,
		FocusApp: focus.App, FocusWindow: focus.Window,
	}
	data, err := json.Marshal(meta)
	if err != nil {
		return nil, err
	}
	metaPath := s.dictationPendingMetaPath(id)
	if err := os.WriteFile(metaPath, data, 0o600); err != nil {
		return nil, err
	}
	writer, err := audio.NewWAVWriter(s.dictationPendingWAV(id), TargetRate)
	if err != nil {
		_ = os.Remove(metaPath)
		return nil, err
	}
	return writer, nil
}

func (s *AppState) removeDictationPending(id string) {
	if !validDictationID(id) {
		return
	}
	_ = os.Remove(s.dictationPendingWAV(id))
	_ = os.Remove(s.dictationPendingMetaPath(id))
}

func (s *AppState) readDictationPendingMeta(id string) dictationPendingMeta {
	meta := dictationPendingMeta{ID: id, Mode: "system", CreatedAt: nowRFC3339()}
	data, err := os.ReadFile(s.dictationPendingMetaPath(id))
	if err != nil {
		return meta
	}
	if err := json.Unmarshal(data, &meta); err != nil {
		return dictationPendingMeta{ID: id, Mode: "system", CreatedAt: nowRFC3339()}
	}
	if meta.ID == "" {
		meta.ID = id
	}
	if meta.Mode == "" {
		meta.Mode = "system"
	}
	if meta.CreatedAt == "" {
		meta.CreatedAt = nowRFC3339()
	}
	return meta
}

func (s *AppState) saveDictationRecovery(session *dictationSession, errText string) error {
	if session == nil || !validDictationID(session.id) {
		return fmt.Errorf("invalid dictation recovery")
	}
	pendingPath := s.dictationPendingWAV(session.id)
	dataBytes, err := audio.RepairHeader(pendingPath)
	if err != nil {
		return err
	}
	if dataBytes < 2 {
		s.removeDictationPending(session.id)
		return fmt.Errorf("no audio was captured")
	}
	if err := os.MkdirAll(s.dictationDir("recovery"), 0o700); err != nil {
		return err
	}
	dest := s.dictationRecoveryWAV(session.id)
	if err := os.Rename(pendingPath, dest); err != nil {
		return err
	}
	durationMs := session.durationMs()
	if durationMs <= 0 {
		durationMs = int64(dataBytes/2) * 1000 / int64(TargetRate)
	}
	createdAt := session.createdAt
	if createdAt == "" {
		createdAt = nowRFC3339()
	}
	meta := dictationRecoveryMeta{
		ID:          session.id,
		PartialText: session.partialText(),
		Mode:        session.mode,
		Language:    session.language,
		Error:       errText,
		CreatedAt:   createdAt,
		DurationMs:  durationMs,
		FocusApp:    session.focus.App,
		FocusWindow: session.focus.Window,
	}
	_ = os.Remove(s.dictationPendingMetaPath(session.id))
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	metas := s.loadDictationRecoveryMetas()
	metas = append([]dictationRecoveryMeta(nil), metas...)
	replaced := false
	for i := range metas {
		if metas[i].ID == meta.ID {
			metas[i] = meta
			replaced = true
			break
		}
	}
	if !replaced {
		metas = append(metas, meta)
	}
	return s.saveDictationRecoveryMetas(metas)
}

func (s *AppState) loadDictationRecoveryMetas() []dictationRecoveryMeta {
	data, err := os.ReadFile(s.dictationRecoveryMetaPath())
	if err != nil {
		return []dictationRecoveryMeta{}
	}
	var raw []dictationRecoveryMeta
	if err := json.Unmarshal(data, &raw); err != nil {
		return []dictationRecoveryMeta{}
	}
	out := make([]dictationRecoveryMeta, 0, len(raw))
	seen := map[string]bool{}
	for _, item := range raw {
		if !validDictationID(item.ID) || seen[item.ID] {
			continue
		}
		if _, err := os.Stat(s.dictationRecoveryWAV(item.ID)); err != nil {
			continue
		}
		seen[item.ID] = true
		if item.CreatedAt == "" {
			item.CreatedAt = nowRFC3339()
		}
		out = append(out, item)
	}
	return out
}

func (s *AppState) saveDictationRecoveryMetas(items []dictationRecoveryMeta) error {
	if err := os.MkdirAll(s.dictationRoot(), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return err
	}
	path := s.dictationRecoveryMetaPath()
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	s.cleanupRecoveryAudio(items)
	return nil
}

func (s *AppState) cleanupRecoveryAudio(items []dictationRecoveryMeta) {
	keep := make(map[string]bool, len(items))
	for _, item := range items {
		keep[item.ID] = true
	}
	dir := s.dictationDir("recovery")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".wav") {
			continue
		}
		id := strings.TrimSuffix(name, ".wav")
		if !keep[id] {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
}

// ListDictationRecoveriesCmd returns failed dictations newest first.
func (s *AppState) ListDictationRecoveriesCmd() []DictationRecovery {
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	metas := s.loadDictationRecoveryMetas()
	out := make([]DictationRecovery, 0, len(metas))
	for i := len(metas) - 1; i >= 0; i-- {
		meta := metas[i]
		out = append(out, DictationRecovery{
			ID: meta.ID, PartialText: meta.PartialText, Mode: meta.Mode,
			Error: meta.Error, CreatedAt: meta.CreatedAt, DurationMs: meta.DurationMs,
		})
	}
	return out
}

// DiscardDictationRecoveryCmd deletes one failed dictation and its audio.
func (s *AppState) DiscardDictationRecoveryCmd(id string) error {
	if !validDictationID(id) {
		return fmt.Errorf("Dictation recovery not found")
	}
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	metas := s.loadDictationRecoveryMetas()
	out := make([]dictationRecoveryMeta, 0, len(metas))
	found := false
	for _, meta := range metas {
		if meta.ID == id {
			found = true
			continue
		}
		out = append(out, meta)
	}
	if !found {
		return fmt.Errorf("Dictation recovery not found")
	}
	return s.saveDictationRecoveryMetas(out)
}

// RetryDictationRecoveryCmd transcribes saved audio and saves its text.
func (s *AppState) RetryDictationRecoveryCmd(id string) (DictationHistoryItem, error) {
	if !validDictationID(id) {
		return DictationHistoryItem{}, fmt.Errorf("Dictation recovery not found")
	}
	s.historyMu.Lock()
	metas := s.loadDictationRecoveryMetas()
	var recovery *dictationRecoveryMeta
	for i := range metas {
		if metas[i].ID == id {
			copy := metas[i]
			recovery = &copy
			break
		}
	}
	s.historyMu.Unlock()
	if recovery == nil {
		return DictationHistoryItem{}, fmt.Errorf("Dictation recovery not found")
	}
	path := s.dictationRecoveryWAV(id)
	text, settings, err := s.transcribeDictationAudioFile(path, recovery.Language)
	if err != nil {
		return DictationHistoryItem{}, err
	}
	focus := osintegrate.FocusContext{App: recovery.FocusApp, Window: recovery.FocusWindow}
	text, err = finalizeRetriedDictation(settings, text, focus)
	if err != nil {
		return DictationHistoryItem{}, err
	}
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	metas = s.loadDictationRecoveryMetas()
	idx := -1
	for i := range metas {
		if metas[i].ID == id {
			idx = i
			break
		}
	}
	if idx < 0 {
		return DictationHistoryItem{}, fmt.Errorf("Dictation recovery not found")
	}
	meta := metas[idx]
	historySettings := s.currentSettings()
	item := DictationHistoryItem{
		ID: newUUIDv4(), Text: text, Mode: meta.Mode, CreatedAt: nowRFC3339(),
		DurationMs: meta.DurationMs,
	}
	items := s.loadDictationHistory(historySettings)
	items = append(items, item)
	items = s.pruneDictationHistory(items, historySettings)
	if err := s.saveDictationHistory(items); err != nil {
		return DictationHistoryItem{}, err
	}
	keepAudio := historySettings.DictationKeepAudio && meta.DurationMs >= dictationKeepThresholdMs(historySettings)
	if keepAudio {
		if err := os.MkdirAll(s.dictationDir("kept"), 0o700); err == nil {
			if err := os.Rename(path, s.dictationKeptWAV(item.ID)); err == nil {
				item.HasAudio = true
			}
		}
	}
	if !item.HasAudio {
		_ = os.Remove(path)
	}
	next := append(append([]dictationRecoveryMeta(nil), metas[:idx]...), metas[idx+1:]...)
	_ = s.saveDictationRecoveryMetas(next)
	return item, nil
}

// RetranscribeDictationCmd re-runs retained audio with the current model.
func (s *AppState) RetranscribeDictationCmd(id string) (DictationHistoryItem, error) {
	if !validDictationID(id) {
		return DictationHistoryItem{}, fmt.Errorf("Dictation not found")
	}
	s.historyMu.Lock()
	items := s.loadDictationHistory(s.currentSettings())
	var found *DictationHistoryItem
	for i := range items {
		if items[i].ID == id {
			copy := items[i]
			found = &copy
			break
		}
	}
	s.historyMu.Unlock()
	if found == nil {
		return DictationHistoryItem{}, fmt.Errorf("Dictation not found")
	}
	path := s.dictationKeptWAV(id)
	if _, err := os.Stat(path); err != nil {
		return DictationHistoryItem{}, fmt.Errorf("This dictation has no saved audio")
	}
	text, settings, err := s.transcribeDictationAudioFile(path, "")
	if err != nil {
		return DictationHistoryItem{}, err
	}
	text, err = finalizeRetriedDictation(settings, text, osintegrate.FocusContext{})
	if err != nil {
		return DictationHistoryItem{}, err
	}
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	historySettings := s.currentSettings()
	items = s.loadDictationHistory(historySettings)
	idx := -1
	for i := range items {
		if items[i].ID == id {
			idx = i
			break
		}
	}
	if idx < 0 {
		return DictationHistoryItem{}, fmt.Errorf("Dictation not found")
	}
	items[idx].Text = text
	items[idx].HasAudio = true
	if err := s.saveDictationHistory(items); err != nil {
		return DictationHistoryItem{}, err
	}
	return items[idx], nil
}

func (s *AppState) transcribeDictationAudioFile(path, language string) (string, Settings, error) {
	settings := s.currentSettings()
	if lang := strings.TrimSpace(language); lang != "" && lang != "auto" {
		settings.DictationLanguage = lang
	}
	decoder, err := openDictationDecoder(s, settings)
	if err != nil {
		return "", settings, err
	}
	defer decoder.Close()
	rate, samples, err := readMonoAudio(path)
	if err != nil {
		return "", settings, err
	}
	if len(samples) == 0 {
		return "", settings, fmt.Errorf("Recording is empty")
	}
	if rate != TargetRate {
		samples = resampleAudio(samples, rate, TargetRate)
	}
	text, err := decodeDictationSamples(samples, decoder, settings)
	return text, settings, err
}

func decodeDictationSamples(samples []float32, decoder liveDecoder, settings Settings) (string, error) {
	session := newDictationSession("retry", "system", "", settings, decoder, nil, nil)
	for start := 0; start < len(samples); start += dictationFrameRate {
		end := start + dictationFrameRate
		if end > len(samples) {
			end = len(samples)
		}
		session.push16k(samples[start:end])
	}
	return session.finish()
}

func (s *AppState) saveDictationNote(text string) (Note, error) {
	title := strings.TrimSpace(text)
	if cut := strings.IndexAny(title, "\r\n"); cut >= 0 {
		title = strings.TrimSpace(title[:cut])
	}
	if runeCount(title) > 60 {
		title = takeRunes(title, 60) + "…"
	}
	if title == "" {
		title = "Voice note"
	}
	now := nowRFC3339()
	note := Note{
		ID: newUUIDv4(), Title: title, Body: text,
		CreatedAt: now, UpdatedAt: now,
	}
	return s.SaveNoteCmd(note)
}

func finalizeRetriedDictation(settings Settings, text string, focus osintegrate.FocusContext) (string, error) {
	text = FinalizeDictationText(text, settings)
	if strings.TrimSpace(text) == "" {
		return "", fmt.Errorf("No speech was recognized")
	}
	if refined, err := refineDictationText(settings, text, focus); err == nil && strings.TrimSpace(refined) != "" {
		text = refined
	}
	text = ApplyDictationOutput(text, focus, settings)
	return text, nil
}

const dictationHistoryMaxBytes = 16 << 20

func (s *AppState) pruneDictationHistory(items []DictationHistoryItem, settings Settings) []DictationHistoryItem {
	days := settings.DictationHistoryDays
	if days <= 0 {
		days = 7
	}
	cutoff := time.Now().Add(-time.Duration(days) * 24 * time.Hour)
	out := items[:0]
	for _, item := range items {
		at, err := time.Parse(time.RFC3339, item.CreatedAt)
		if err == nil && at.Before(cutoff) {
			continue
		}
		out = append(out, item)
	}
	if len(out) > 500 {
		out = out[len(out)-500:]
	}
	total := 0
	for _, item := range out {
		total += len(item.Text)
	}
	for len(out) > 1 && total > dictationHistoryMaxBytes {
		total -= len(out[0].Text)
		out = out[1:]
	}
	return out
}

func (s *AppState) loadDictationHistory(settings Settings) []DictationHistoryItem {
	data, err := os.ReadFile(s.dictationHistoryPath())
	if err != nil {
		return []DictationHistoryItem{}
	}
	var items []DictationHistoryItem
	if err := json.Unmarshal(data, &items); err != nil {
		return []DictationHistoryItem{}
	}
	items = s.pruneDictationHistory(items, settings)
	s.hydrateDictationAudio(items)
	return items
}

func (s *AppState) hydrateDictationAudio(items []DictationHistoryItem) {
	for i := range items {
		_, err := os.Stat(s.dictationKeptWAV(items[i].ID))
		items[i].HasAudio = err == nil
	}
}

func (s *AppState) saveDictationHistory(items []DictationHistoryItem) error {
	if err := os.MkdirAll(s.DataDir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return err
	}
	path := s.dictationHistoryPath()
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	s.cleanupKeptDictationAudio(items)
	return nil
}

func (s *AppState) cleanupKeptDictationAudio(items []DictationHistoryItem) {
	keep := make(map[string]bool, len(items))
	for _, item := range items {
		keep[item.ID] = true
	}
	dir := s.dictationDir("kept")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".wav") {
			continue
		}
		id := strings.TrimSuffix(name, ".wav")
		if !keep[id] {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
}

func (s *AppState) addDictationHistory(text, mode string, durationMs int64, keepAudio bool, pendingID string) (DictationHistoryItem, error) {
	if strings.TrimSpace(text) == "" {
		return DictationHistoryItem{}, nil
	}
	item := DictationHistoryItem{
		ID: newUUIDv4(), Text: text, Mode: mode, CreatedAt: nowRFC3339(),
		DurationMs: durationMs,
	}
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	moved := false
	if keepAudio && pendingID != "" {
		src := s.dictationPendingWAV(pendingID)
		if _, err := os.Stat(src); err == nil {
			if err := os.MkdirAll(s.dictationDir("kept"), 0o700); err == nil {
				if err := os.Rename(src, s.dictationKeptWAV(item.ID)); err == nil {
					moved = true
					item.HasAudio = true
				}
			}
		}
	}
	settings := s.currentSettings()
	items := s.loadDictationHistory(settings)
	items = append(items, item)
	items = s.pruneDictationHistory(items, settings)
	if err := s.saveDictationHistory(items); err != nil {
		if moved {
			_ = os.Rename(s.dictationKeptWAV(item.ID), s.dictationPendingWAV(pendingID))
		}
		return DictationHistoryItem{}, err
	}
	if pendingID != "" {
		_ = os.Remove(s.dictationPendingMetaPath(pendingID))
		if !moved {
			_ = os.Remove(s.dictationPendingWAV(pendingID))
		}
	}
	return item, nil
}

// ListDictationHistoryCmd returns retained transcripts, newest first.
func (s *AppState) ListDictationHistoryCmd() []DictationHistoryItem {
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	settings := s.currentSettings()
	items := s.loadDictationHistory(settings)
	s.cleanupKeptDictationAudio(items)
	for i, j := 0, len(items)-1; i < j; i, j = i+1, j-1 {
		items[i], items[j] = items[j], items[i]
	}
	return items
}

// DeleteDictationHistoryCmd removes one retained transcript and its audio.
func (s *AppState) DeleteDictationHistoryCmd(id string) error {
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	settings := s.currentSettings()
	items := s.loadDictationHistory(settings)
	out := items[:0]
	for _, item := range items {
		if item.ID != id {
			out = append(out, item)
		}
	}
	return s.saveDictationHistory(out)
}

// ClearDictationHistoryCmd removes every retained transcript and its audio.
func (s *AppState) ClearDictationHistoryCmd() error {
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	return s.saveDictationHistory([]DictationHistoryItem{})
}

// RecoverDictation repairs interrupted captures and expires old history.
func (s *AppState) RecoverDictation() {
	pendingDir := s.dictationDir("pending")
	recovered := []dictationRecoveryMeta{}
	pendingIDs := map[string]bool{}
	if entries, err := os.ReadDir(pendingDir); err == nil {
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || !strings.HasSuffix(name, ".wav") {
				continue
			}
			id := strings.TrimSuffix(name, ".wav")
			wavPath := s.dictationPendingWAV(id)
			if !validDictationID(id) {
				_ = os.Remove(wavPath)
				continue
			}
			pendingIDs[id] = true
			dataBytes, err := audio.RepairHeader(wavPath)
			if err != nil || dataBytes < 2 {
				_ = os.Remove(wavPath)
				_ = os.Remove(s.dictationPendingMetaPath(id))
				continue
			}
			if err := os.MkdirAll(s.dictationDir("recovery"), 0o700); err != nil {
				continue
			}
			dest := s.dictationRecoveryWAV(id)
			_ = os.Remove(dest)
			if err := os.Rename(wavPath, dest); err != nil {
				continue
			}
			meta := s.readDictationPendingMeta(id)
			_ = os.Remove(s.dictationPendingMetaPath(id))
			recovered = append(recovered, dictationRecoveryMeta{
				ID:          id,
				Mode:        meta.Mode,
				Language:    meta.Language,
				Error:       "Oatara closed before dictation finished",
				CreatedAt:   meta.CreatedAt,
				DurationMs:  int64(dataBytes/2) * 1000 / int64(TargetRate),
				FocusApp:    meta.FocusApp,
				FocusWindow: meta.FocusWindow,
			})
		}
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || !strings.HasSuffix(name, ".json") {
				continue
			}
			id := strings.TrimSuffix(name, ".json")
			if !pendingIDs[id] {
				_ = os.Remove(filepath.Join(pendingDir, name))
			}
		}
	}
	s.historyMu.Lock()
	defer s.historyMu.Unlock()
	if len(recovered) > 0 {
		metas := s.loadDictationRecoveryMetas()
		index := make(map[string]int, len(metas))
		for i := range metas {
			index[metas[i].ID] = i
		}
		metas = append([]dictationRecoveryMeta(nil), metas...)
		for _, rec := range recovered {
			if i, ok := index[rec.ID]; ok {
				metas[i] = rec
			} else {
				index[rec.ID] = len(metas)
				metas = append(metas, rec)
			}
		}
		_ = s.saveDictationRecoveryMetas(metas)
	}
	settings := s.currentSettings()
	items := s.loadDictationHistory(settings)
	_ = s.saveDictationHistory(items)
}

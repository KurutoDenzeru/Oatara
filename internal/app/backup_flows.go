package app

// Backup archive commands: scheduled runs, manual backup, restore,
// and full app export/import.

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// --- Backup commands ---

func (s *AppState) BackupFoldersCmd() []StorageFolder {
	home, _ := os.UserHomeDir()
	return storageFolders(home)
}

// BackupNowCmd archives the library and uploads it manually.
func (s *AppState) BackupNowCmd(settings Settings) (BackupResult, error) {
	return s.runBackup(settings)
}

func (s *AppState) runBackup(settings Settings) (BackupResult, error) {
	if !s.backupRunning.CompareAndSwap(false, true) {
		return BackupResult{}, fmt.Errorf("A backup is already running")
	}
	defer s.backupRunning.Store(false)
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return BackupResult{}, fmt.Errorf("Stop the recording before you back up")
	}
	var data BackupData
	err := s.withStore(func(st *Store) error {
		exported, err := st.ExportBackup()
		data = exported
		return err
	})
	if err != nil {
		return BackupResult{}, err
	}
	var passphrase *string
	if strings.TrimSpace(settings.Backup.Passphrase) != "" {
		passphrase = &settings.Backup.Passphrase
	}
	archivePath, createdAt, err := createArchive(data, settings.Backup.IncludeAudio, s.MeetingsRoot, s.DataDir, passphrase)
	if err != nil {
		return BackupResult{}, err
	}
	name := filepath.Base(archivePath)
	result, err := uploadBackup(settings.Backup, archivePath, name, createdAt)
	if err != nil {
		return BackupResult{}, err
	}
	_ = pruneLocalBackups(s.DataDir, 5)
	s.settingsMu.Lock()
	stored := s.settings
	stored.Backup.LastBackupAt = &result.CreatedAt
	stored.Backup.LastBackupDetail = &result.Location
	saveErr := saveSettingsFile(s.SettingsPath, stored)
	if saveErr == nil {
		s.settings = stored
	}
	s.settingsMu.Unlock()
	if saveErr != nil {
		return BackupResult{}, saveErr
	}
	return result, nil
}

// StartScheduledBackup checks the backup schedule hourly and runs
// due backups in the background.
func (s *AppState) StartScheduledBackup() {
	go func() {
		s.runScheduledBackup()
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			s.runScheduledBackup()
		}
	}()
}

func (s *AppState) runScheduledBackup() {
	settings := s.currentSettings()
	var period time.Duration
	switch settings.Backup.Schedule {
	case "daily":
		period = 24 * time.Hour
	case "weekly":
		period = 7 * 24 * time.Hour
	default:
		return
	}
	if settings.Backup.LastBackupAt != nil {
		if last, err := time.Parse(time.RFC3339, *settings.Backup.LastBackupAt); err == nil && time.Since(last) < period {
			return
		}
	}
	result, err := s.runBackup(settings)
	if err != nil {
		s.emit("notify", map[string]any{"title": "Backup failed", "body": err.Error()})
		return
	}
	s.emit("notify", map[string]any{"title": "Backup complete", "body": result.Location})
}

// RestoreBackupCmd restores one archive file. Existing meetings stay put.
func (s *AppState) RestoreBackupCmd(path string, passphrase *string) (ImportOutcome, error) {
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return ImportOutcome{}, fmt.Errorf("Stop the recording before you restore")
	}
	if !fileExists(path) {
		return ImportOutcome{}, fmt.Errorf("That backup file does not exist")
	}
	candidate := ""
	if passphrase != nil {
		candidate = *passphrase
	}
	if strings.TrimSpace(candidate) == "" {
		candidate = s.currentSettings().Backup.Passphrase
	}
	var storedPassphrase *string
	if strings.TrimSpace(candidate) != "" {
		storedPassphrase = &candidate
	}
	var outcome ImportOutcome
	err := s.withStore(func(st *Store) error {
		loaded, err := restoreArchive(st, s.MeetingsRoot, s.DataDir, path, storedPassphrase)
		outcome = loaded
		return err
	})
	return outcome, err
}

// ExportAllCmd writes one zip with the library archive, the settings
// file as stored (secrets stay in the keychain), chat recipes, and
// note asset files. Audio follows the backup audio toggle setting.
func (s *AppState) ExportAllCmd() (*string, error) {
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return nil, fmt.Errorf("Stop the recording before you export")
	}
	settings := s.currentSettings()
	var data BackupData
	err := s.withStore(func(st *Store) error {
		exported, err := st.ExportBackup()
		data = exported
		return err
	})
	if err != nil {
		return nil, err
	}
	var passphrase *string
	if strings.TrimSpace(settings.Backup.Passphrase) != "" {
		passphrase = &settings.Backup.Passphrase
	}
	archivePath, _, err := createArchive(data, settings.Backup.IncludeAudio, s.MeetingsRoot, s.DataDir, passphrase)
	if err != nil {
		return nil, err
	}
	defer os.Remove(archivePath)
	name := "oatara-export-" + time.Now().UTC().Format("20060102-150405") + ".zip"
	target, err := s.saveDialog(name, "ZIP", "*.zip")
	if err != nil {
		return nil, err
	}
	if target == "" {
		return nil, nil
	}
	out, err := os.Create(target)
	if err != nil {
		return nil, err
	}
	defer out.Close()
	zw := zip.NewWriter(out)
	copyEntry := func(entry, source string) error {
		file, err := os.Open(source)
		if err != nil {
			return err
		}
		defer file.Close()
		header := &zip.FileHeader{Name: entry, Method: zip.Store}
		writer, err := zw.CreateHeader(header)
		if err != nil {
			return err
		}
		_, err = io.Copy(writer, file)
		return err
	}
	if err := copyEntry("library.zip", archivePath); err != nil {
		return nil, err
	}
	if fileExists(s.SettingsPath) {
		if err := copyEntry("settings.json", s.SettingsPath); err != nil {
			return nil, err
		}
	}
	var chatRecipes []ChatRecipe
	err = s.withStore(func(st *Store) error {
		recipes, err := st.ListChatRecipes()
		chatRecipes = recipes
		return err
	})
	if err != nil {
		return nil, err
	}
	if chatRecipes == nil {
		chatRecipes = []ChatRecipe{}
	}
	recipesJSON, err := json.Marshal(chatRecipes)
	if err != nil {
		return nil, err
	}
	header := &zip.FileHeader{Name: "chat-recipes.json", Method: zip.Deflate}
	writer, err := zw.CreateHeader(header)
	if err != nil {
		return nil, err
	}
	if _, err := writer.Write(recipesJSON); err != nil {
		return nil, err
	}
	assetsDir := filepath.Join(s.DataDir, "note-assets")
	if entries, err := os.ReadDir(assetsDir); err == nil {
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			if err := copyEntry("note-assets/"+entry.Name(), filepath.Join(assetsDir, entry.Name())); err != nil {
				return nil, err
			}
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return &target, nil
}

// ImportAllCmd restores a full export: library meetings additively,
// chat recipes, note assets, and settings as stored on disk.
func (s *AppState) ImportAllCmd(path string, passphrase *string) (ImportOutcome, error) {
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return ImportOutcome{}, fmt.Errorf("Stop the recording before you import")
	}
	if !fileExists(path) {
		return ImportOutcome{}, fmt.Errorf("That export file does not exist")
	}
	zr, err := zip.OpenReader(path)
	if err != nil {
		return ImportOutcome{}, err
	}
	defer zr.Close()
	readEntry := func(name string) ([]byte, bool) {
		for _, file := range zr.File {
			if file.Name != name {
				continue
			}
			rc, err := file.Open()
			if err != nil {
				return nil, false
			}
			defer rc.Close()
			data, err := io.ReadAll(rc)
			if err != nil {
				return nil, false
			}
			return data, true
		}
		return nil, false
	}
	var settingsBytes []byte
	if data, ok := readEntry("settings.json"); ok {
		settingsBytes = data
	}
	var chatRecipes []ChatRecipe
	if data, ok := readEntry("chat-recipes.json"); ok {
		_ = json.Unmarshal(data, &chatRecipes)
	}
	type assetFile struct {
		name string
		data []byte
	}
	assets := []assetFile{}
	for _, file := range zr.File {
		if !strings.HasPrefix(file.Name, "note-assets/") {
			continue
		}
		name := strings.TrimPrefix(file.Name, "note-assets/")
		if strings.ContainsAny(name, "/\\") || name == "." || name == ".." {
			continue
		}
		if data, ok := readEntry(file.Name); ok {
			assets = append(assets, assetFile{name: name, data: data})
		}
	}
	var outcome ImportOutcome
	if library, ok := func() ([]byte, bool) {
		for _, file := range zr.File {
			if file.Name != "library.zip" {
				continue
			}
			rc, err := file.Open()
			if err != nil {
				return nil, false
			}
			defer rc.Close()
			data, err := io.ReadAll(rc)
			return data, err == nil
		}
		return nil, false
	}(); ok {
		tmp, err := os.CreateTemp(filepath.Join(s.DataDir, "backups"), "library-*.zip")
		if err != nil {
			return ImportOutcome{}, err
		}
		tmpPath := tmp.Name()
		defer os.Remove(tmpPath)
		if _, err := tmp.Write(library); err != nil {
			tmp.Close()
			return ImportOutcome{}, err
		}
		tmp.Close()
		pass := passphrase
		err = s.withStore(func(st *Store) error {
			loaded, err := restoreArchive(st, s.MeetingsRoot, s.DataDir, tmpPath, pass)
			outcome = loaded
			return err
		})
		if err != nil {
			return ImportOutcome{}, err
		}
	}
	if len(assets) > 0 {
		assetsDir := filepath.Join(s.DataDir, "note-assets")
		if err := os.MkdirAll(assetsDir, 0o755); err != nil {
			return ImportOutcome{}, err
		}
		for _, asset := range assets {
			if err := os.WriteFile(filepath.Join(assetsDir, asset.name), asset.data, 0o644); err != nil {
				return ImportOutcome{}, err
			}
		}
	}
	if len(chatRecipes) > 0 {
		err := s.withStore(func(st *Store) error {
			for _, recipe := range chatRecipes {
				if err := st.UpsertChatRecipe(recipe); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return ImportOutcome{}, err
		}
	}
	if len(settingsBytes) > 0 {
		merged := LoadSettings(s.SettingsPath)
		if err := json.Unmarshal(settingsBytes, &merged); err == nil {
			HydrateSecrets(&merged)
			s.settingsMu.Lock()
			if err := saveSettingsFile(s.SettingsPath, merged); err == nil {
				s.settings = merged
			}
			s.settingsMu.Unlock()
		}
	}
	return outcome, nil
}

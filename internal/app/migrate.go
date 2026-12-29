package app

// Startup data migration and crash recovery.

import (
	"com.oatara.app/internal/audio"
	"os"
	"path/filepath"
	"strings"
)

// oldSupportDir is the folder the app used before the rename.
const oldSupportDir = "com.meetscribe.app"

// migrateDataDir moves the old support folder once so recordings and
// settings survive the rename. It runs on every launch and does nothing
// after the first move.
func MigrateDataDir(current string) {
	parent := filepath.Dir(current)
	old := filepath.Join(parent, oldSupportDir)
	if info, err := os.Stat(old); err == nil && info.IsDir() {
		for _, name := range []string{"meetscribe.db", "meetscribe.db-wal", "meetscribe.db-shm"} {
			from := filepath.Join(old, name)
			if fileExists(from) {
				target := filepath.Join(current, strings.Replace(name, "meetscribe", "oatara", 1))
				_ = os.Rename(from, target)
			}
		}
		settings := filepath.Join(old, "settings.json")
		if fileExists(settings) {
			_ = os.Rename(settings, filepath.Join(current, "settings.json"))
		}
		meetings := filepath.Join(old, "meetings")
		if info, err := os.Stat(meetings); err == nil && info.IsDir() {
			target := filepath.Join(current, "meetings")
			_ = os.MkdirAll(target, 0o755)
			entries, err := os.ReadDir(meetings)
			if err == nil {
				for _, entry := range entries {
					_ = os.Rename(filepath.Join(meetings, entry.Name()), filepath.Join(target, entry.Name()))
				}
			}
			_ = os.Remove(meetings)
		}
		_ = os.Remove(old)
	}
}

// MigrateAppData groups model assets under models and removes old runtime folders.
func MigrateAppData(current string) {
	modelsDir := filepath.Join(current, "models")
	_ = os.MkdirAll(modelsDir, 0o755)
	for _, name := range []string{"onnxruntime", "embedding-gemma"} {
		source := filepath.Join(current, name)
		target := filepath.Join(modelsDir, name)
		if !fileExists(source) {
			continue
		}
		if !fileExists(target) {
			_ = os.Rename(source, target)
			continue
		}
		_ = os.RemoveAll(source)
	}
	_ = os.RemoveAll(filepath.Join(current, "embedding-model"))
	_ = os.RemoveAll(filepath.Join(current, "semantic"))
	_ = os.Remove(filepath.Join(current, "semantic.usearch"))
	_ = os.Remove(filepath.Join(current, "muesli.lock"))
	moveDirContents(filepath.Join(current, "crash-reports"), filepath.Join(current, "logs", "crashes"))
	moveDirContents(filepath.Join(current, "agent-workdir"), filepath.Join(current, "agent", "workdir"))
	entries, err := os.ReadDir(modelsDir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() && strings.HasPrefix(name, ".staging-") {
			_ = os.RemoveAll(filepath.Join(modelsDir, name))
			continue
		}
		if !entry.IsDir() && strings.HasSuffix(name, ".tar.bz2") {
			_ = os.Remove(filepath.Join(modelsDir, name))
		}
	}
}

func moveDirContents(source, target string) {
	if !fileExists(source) {
		return
	}
	if !fileExists(target) {
		if os.MkdirAll(filepath.Dir(target), 0o700) == nil && os.Rename(source, target) == nil {
			return
		}
	}
	_ = filepath.Walk(source, func(path string, info os.FileInfo, err error) error {
		if err != nil || info == nil || info.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(source, path)
		if err != nil {
			return nil
		}
		dest := filepath.Join(target, rel)
		if os.MkdirAll(filepath.Dir(dest), 0o700) != nil {
			return nil
		}
		if !fileExists(dest) {
			_ = os.Rename(path, dest)
		}
		return nil
	})
	_ = os.RemoveAll(source)
}

// recoverUnfinished mixes recordings a crash left behind, off the setup
// path. Recovered meetings then run the normal finish pipeline.
func RecoverUnfinished(state *AppState) {
	var unfinished []string
	_ = state.withStore(func(st *Store) error {
		ids, err := st.Unfinished()
		unfinished = ids
		return err
	})
	var finished []string
	for _, id := range unfinished {
		var dir string
		_ = state.withStore(func(st *Store) error {
			found, err := st.MeetingDir(id)
			if err == nil && found != nil {
				dir = *found
			}
			return err
		})
		var samples uint64
		var recoverErr error
		if dir != "" {
			samples, recoverErr = audio.RecoverRecording(dir)
		}
		_ = state.withStore(func(st *Store) error {
			if recoverErr == nil && samples > 0 {
				duration := int64(samples * 1000 / TargetRate)
				if err := st.FinishRecovered(id, duration); err == nil {
					finished = append(finished, id)
				}
				return nil
			}
			return st.SetError(id, "The app closed before this step finished")
		})
	}
	if len(finished) > 0 {
		state.emit("meetings:changed", nil)
		for _, id := range finished {
			state.autoFinish(id)
		}
	}
}

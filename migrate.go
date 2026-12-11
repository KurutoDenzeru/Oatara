package main

// Startup data migration and crash recovery. Port of migrate_data_dir and
// the unfinished-meeting recovery thread in src-tauri/src/lib.rs.

import (
	"com.muesli.app/internal/audio"
	"os"
	"path/filepath"
	"strings"
)

// oldSupportDir is the folder the app used before the rename.
const oldSupportDir = "com.meetscribe.app"

// migrateDataDir moves the old support folder once so recordings and
// settings survive the rename. It runs on every launch and does nothing
// after the first move.
func migrateDataDir(current string) {
	parent := filepath.Dir(current)
	old := filepath.Join(parent, oldSupportDir)
	info, err := os.Stat(old)
	if err != nil || !info.IsDir() {
		return
	}
	for _, name := range []string{"meetscribe.db", "meetscribe.db-wal", "meetscribe.db-shm"} {
		from := filepath.Join(old, name)
		if fileExists(from) {
			target := filepath.Join(current, strings.Replace(name, "meetscribe", "muesli", 1))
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

// recoverUnfinished mixes recordings a crash left behind, off the setup
// path. Recovered meetings then run the normal finish pipeline.
func recoverUnfinished(state *AppState) {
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

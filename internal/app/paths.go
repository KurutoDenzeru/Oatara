package app

import (
	"os"
	"path/filepath"
	"runtime"
)

// DataDir resolves the writable application data folder. The
// MUESLI_DATA_DIR override exists for tests and portable installs.
func DataDir() string {
	if override := os.Getenv("MUESLI_DATA_DIR"); override != "" {
		return override
	}
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "darwin":
		return filepath.Join(home, "Library", "Application Support", "com.muesli.app")
	case "windows":
		if appData := os.Getenv("APPDATA"); appData != "" {
			return filepath.Join(appData, "com.muesli.app")
		}
		return filepath.Join(home, "AppData", "Roaming", "com.muesli.app")
	default:
		if xdg := os.Getenv("XDG_DATA_HOME"); xdg != "" {
			return filepath.Join(xdg, "com.muesli.app")
		}
		return filepath.Join(home, ".local", "share", "com.muesli.app")
	}
}

func appDataDir() string {
	return DataDir()
}

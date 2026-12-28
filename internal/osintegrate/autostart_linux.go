//go:build linux

package osintegrate

import (
	"fmt"
	"os"
	"path/filepath"
)

func autostartDesktopPath() string {
	dir := os.Getenv("XDG_CONFIG_HOME")
	if dir == "" {
		home, _ := os.UserHomeDir()
		dir = filepath.Join(home, ".config")
	}
	return filepath.Join(dir, "autostart", "oatara.desktop")
}

func launchAtLoginEnabled() bool {
	_, err := os.Stat(autostartDesktopPath())
	return err == nil
}

// SetLaunchAtLogin installs or removes an XDG autostart entry.
func SetLaunchAtLogin(enabled bool) error {
	path := autostartDesktopPath()
	if !enabled {
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	entry := fmt.Sprintf("[Desktop Entry]\nType=Application\nName=Oatara\nExec=\"%s\" --hidden\nX-GNOME-Autostart-enabled=true\n", exe)
	return os.WriteFile(path, []byte(entry), 0o644)
}

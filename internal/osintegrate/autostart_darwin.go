//go:build darwin

package osintegrate

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

const autostartLabel = "com.oatara.app"

func autostartPlistPath() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Library", "LaunchAgents", autostartLabel+".plist")
}

func launchAtLoginEnabled() bool {
	_, err := os.Stat(autostartPlistPath())
	return err == nil
}

// SetLaunchAtLogin installs or removes a per-user LaunchAgent that starts
// Oatara hidden at login.
func SetLaunchAtLogin(enabled bool) error {
	path := autostartPlistPath()
	if !enabled {
		_ = exec.Command("launchctl", "bootout", fmt.Sprintf("gui/%d", os.Getuid()), path).Run()
		_ = exec.Command("launchctl", "unload", "-w", path).Run()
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
	plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>%s</string>
<key>ProgramArguments</key><array><string>%s</string><string>--hidden</string></array>
<key>RunAtLoad</key><true/>
<key>ProcessType</key><string>Interactive</string>
</dict></plist>
`, autostartLabel, exe)
	if err := os.WriteFile(path, []byte(plist), 0o644); err != nil {
		return err
	}
	if err := exec.Command("launchctl", "bootstrap", fmt.Sprintf("gui/%d", os.Getuid()), path).Run(); err != nil {
		_ = exec.Command("launchctl", "load", "-w", path).Run()
	}
	return nil
}

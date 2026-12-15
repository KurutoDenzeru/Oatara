//go:build linux

package osintegrate

import (
	"fmt"
	"os/exec"
)

func accessibilitySupported() bool { return true }
func accessibilityGranted() bool   { return true }
func requestAccessibility() bool   { return true }
func openAccessibilitySettings()   {}
func secureInputEnabled() bool     { return false }

func pasteFocusedApp() error {
	if _, err := exec.LookPath("xdotool"); err != nil {
		return fmt.Errorf("Install xdotool to paste into other apps. Text copied to the clipboard instead.")
	}
	if err := exec.Command("xdotool", "key", "--clearmodifiers", "ctrl+v").Run(); err != nil {
		return fmt.Errorf("Could not paste into the focused app. Text copied to the clipboard instead.")
	}
	return nil
}

//go:build windows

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
	cmd := exec.Command("powershell", "-NoProfile", "-Command",
		"$wshell = New-Object -ComObject wscript.shell; $wshell.SendKeys('^v')")
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("Could not paste into the focused app. Text copied to the clipboard instead.")
	}
	return nil
}

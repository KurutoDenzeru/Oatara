//go:build !darwin && !windows && !linux

package osintegrate

import "fmt"

func accessibilitySupported() bool { return false }
func accessibilityGranted() bool   { return false }
func requestAccessibility() bool   { return false }
func openAccessibilitySettings()   {}
func secureInputEnabled() bool     { return false }

func pasteFocusedApp() error {
	return fmt.Errorf("Pasting into other apps is not supported on this system. Text copied to the clipboard instead.")
}

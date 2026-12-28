//go:build !darwin && !windows && !linux

package osintegrate

import "fmt"

func launchAtLoginEnabled() bool { return false }

// SetLaunchAtLogin is not supported on this platform.
func SetLaunchAtLogin(bool) error {
	return fmt.Errorf("Launch at login is not supported on this system")
}

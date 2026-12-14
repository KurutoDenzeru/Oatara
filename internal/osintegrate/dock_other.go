//go:build !darwin

package osintegrate

// SetDockProgress is a no-op off macOS. Windows and Linux keep tray
// progress through the tray tooltip and menu state instead.
func SetDockProgress(fraction float64) {}

// SetDockBadge is a no-op off macOS.
func SetDockBadge(label string) {}

// SetDockBadgeCount is a no-op off macOS.
func SetDockBadgeCount(count int) {}

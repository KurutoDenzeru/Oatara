//go:build !darwin

package osintegrate

// ShortcutDown is unavailable on platforms without the native key-state reader.
func ShortcutDown(shortcut string) (bool, bool) {
	return false, false
}

package osintegrate

// Accessibility permission and secure-input state for system-wide dictation.
// Platforms without an accessibility gate report granted and not supported.

// AccessibilitySupported reports whether the OS can paste into another app.
func AccessibilitySupported() bool {
	return accessibilitySupported()
}

// AccessibilityGranted reports whether the app may post keyboard events.
func AccessibilityGranted() bool {
	return accessibilityGranted()
}

// RequestAccessibility asks the OS for accessibility access and reports it.
func RequestAccessibility() bool {
	return requestAccessibility()
}

// OpenAccessibilitySettings opens the matching OS privacy pane.
func OpenAccessibilitySettings() {
	openAccessibilitySettings()
}

// SecureInputEnabled reports whether the OS currently blocks synthetic input.
func SecureInputEnabled() bool {
	return secureInputEnabled()
}

// PasteFocusedApp sends the paste keystroke to the focused application.
func PasteFocusedApp() error {
	return pasteFocusedApp()
}

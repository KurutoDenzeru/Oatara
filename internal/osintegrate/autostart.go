package osintegrate

// LaunchAtLoginEnabled reports whether the per-user autostart entry exists.
func LaunchAtLoginEnabled() bool {
	return launchAtLoginEnabled()
}

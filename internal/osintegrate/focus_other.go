//go:build !darwin

package osintegrate

// ActiveFocusContext returns an empty context on platforms without a native reader.
func ActiveFocusContext() FocusContext {
	return FocusContext{}
}

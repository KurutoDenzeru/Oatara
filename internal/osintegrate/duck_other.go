//go:build !darwin

package osintegrate

// DuckOutput is a no-op on platforms without the native CoreAudio bridge.
func DuckOutput() func() {
	return func() {}
}
